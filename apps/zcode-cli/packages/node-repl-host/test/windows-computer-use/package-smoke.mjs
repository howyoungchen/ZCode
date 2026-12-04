import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const [executableArgument, stagedRoot] = process.argv.slice(2);
assert.equal(process.platform, "win32");
assert.equal(process.arch, "x64");
assert.ok(executableArgument, "Pass the installed Windows app executable to package-smoke.mjs");
const executable = resolve(executableArgument);
const glm = stagedRoot ? resolve(stagedRoot) : join(dirname(executable), "resources", "glm");
const agent = join(glm, "zcode.cjs");
await access(agent);

const fixtureRoot = await mkdtemp(join(tmpdir(), "zcode-windows-cua-"));
const isolatedEnvironment = {
  ...process.env,
  ELECTRON_RUN_AS_NODE: "1",
  ZCODE_DATA_BASE_DIR: fixtureRoot,
  ZCODE_STORAGE_DIR: join(fixtureRoot, "storage"),
};
const fixture = spawn(
  "powershell.exe",
  [
    "-NoProfile",
    "-NonInteractive",
    "-STA",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    fileURLToPath(new URL("./desktop-fixture.ps1", import.meta.url)),
    fixtureRoot,
  ],
  { windowsHide: true, stdio: ["ignore", "ignore", "inherit"] },
);
const fixtureExited = once(fixture, "close");

let stderr = "";
const launch = async (enabled, nodeRepl, pluginRoot) => {
  const environment = {
    ...isolatedEnvironment,
    ZCODE_CUA_PLUGIN_ROOT: pluginRoot,
  };
  const authority = {
    ZCODE_CUA_PERMISSION_BROKER_SOCKET: "windows-driver",
    ZCODE_CUA_PLUGIN_AUTHORITY: randomUUID(),
    ZCODE_CUA_NODE_REPL_HOST: "1",
    ZCODE_PLUGIN_ID: "computer-use@zcode-plugins-official",
  };
  for (const key of Object.keys(authority)) delete environment[key];
  const transport = new StdioClientTransport({
    command: executable,
    args: [agent, "__zcode-plugin-host", nodeRepl],
    cwd: fixtureRoot,
    env: { ...environment, ...(enabled ? authority : {}) },
    stderr: "pipe",
  });
  transport.stderr?.on("data", (chunk) => {
    stderr += String(chunk);
  });
  const client = new Client(
    { name: "windows-cua-package-smoke", version: "1" },
    {
      versionNegotiation: { mode: { pin: "2026-07-28" } },
    },
  );
  await client.connect(transport);
  return client;
};

async function seedBundledPlugins() {
  const { stdout } = await promisify(execFile)(executable, [agent, "plugins", "list", "--json"], {
    cwd: fixtureRoot,
    env: isolatedEnvironment,
    windowsHide: true,
    timeout: 60_000,
  });
  const plugins = JSON.parse(stdout);
  const host = plugins.find((plugin) => plugin.id === "node-repl-host@zcode-plugins-official");
  const cua = plugins.find((plugin) => plugin.id === "computer-use@zcode-plugins-official");
  assert.ok(
    host?.rootPath && cua?.rootPath,
    "Packaged Agent did not seed the Computer Use plugins",
  );
  assert.equal(cua.enabled, false, "Fresh Computer Use plugin should be disabled");
  assert.ok(
    resolve(host.rootPath)
      .toLowerCase()
      .startsWith(fixtureRoot.toLowerCase() + sep),
    "Agent did not use the isolated plugin cache",
  );
  const nodeRepl = join(host.rootPath, "dist", "mcp", "server.js");
  await access(
    join(
      host.rootPath,
      "node_modules",
      "@trycua",
      "cua-driver-win32-x64-msvc",
      "cua_driver_sdk.dll",
    ),
  );
  return { nodeRepl, pluginRoot: cua.rootPath };
}

const bootstrap = `
const { join } = await import("node:path");
const { pathToFileURL } = await import("node:url");
const { setupComputerUseRuntime } = await import(pathToFileURL(join(process.env.ZCODE_CUA_PLUGIN_ROOT, "scripts", "computer-use-client.mjs")).href);
await setupComputerUseRuntime({ globals: globalThis });
`;
const cell = (client, body, metadata = {}) =>
  client.callTool({
    name: "js",
    arguments: { code: bootstrap + body, title: "E2E_WINDOWS_COMPUTER_USE" },
    _meta: {
      "com.zcode/request-context": {
        runtime_scope: "main",
        session_id: "windows-cua-smoke",
        workspace_path: fixtureRoot,
        client_mode: "desktop-continuous",
        delivery_kind: "desktop-continuous",
        ...metadata,
      },
    },
  });

function assertSuccess(result, string) {
  const text = resultText(result);
  assert.notEqual(result.isError, true, text);
  if (string) assert.ok(text.includes(string), text);
  return text;
}

function resultText(result) {
  return result.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

async function readFixture(name, expected) {
  const limit = Date.now() + 15_000;
  while (Date.now() < limit) {
    const value = await readFile(join(fixtureRoot, name), "utf8").catch((error) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (value !== undefined && (expected === undefined || value === expected)) return value;
    await delay(50);
  }
  assert.fail(`Fixture did not publish ${name} with the expected content`);
}

async function checkNoninteractiveDesktop(nodeRepl) {
  // 子进程切到临时 desktop，其退出后才能删除 Windows 持有的已加载 DLL。
  const source = `
    import assert from "node:assert/strict";
    import { randomUUID } from "node:crypto";
    import { createRequire } from "node:module";
    const koffi = createRequire(${JSON.stringify(nodeRepl)})("koffi");
    const user32 = koffi.load("user32.dll");
    const kernel32 = koffi.load("kernel32.dll");
    const getThread = kernel32.func("uint32_t GetCurrentThreadId()");
    const threadDesktop = user32.func("void *GetThreadDesktop(uint32_t thread)");
    const makeDesktop = user32.func("void *CreateDesktopW(str16 name, void *device, void *mode, uint32_t flags, uint32_t access, void *security)");
    const setDesktop = user32.func("int SetThreadDesktop(void *desktop)");
    const closeDesktop = user32.func("int CloseDesktop(void *desktop)");
    const original = threadDesktop(getThread());
    const temporary = makeDesktop("ZCode-CUA-test-" + randomUUID(), null, null, 0, 0x10000000, null);
    assert.ok(temporary, "The Windows test process could not create a desktop");
    let runtime;
    try {
      assert.ok(setDesktop(temporary), "The Windows test thread could not change its desktop");
      const { captureComputerUseRuntimeFromEnvironment } = await import(${JSON.stringify(pathToFileURL(nodeRepl).href)});
      runtime = captureComputerUseRuntimeFromEnvironment({
        ZCODE_CUA_PERMISSION_BROKER_SOCKET: "windows-driver", ZCODE_CUA_NODE_REPL_HOST: "1",
      });
      const denied = await runtime.execute({
        toolName: "request_access", arguments: {}, context: {
          callId: "isolated-desktop", sessionId: "isolated-desktop", workspaceKey: "fixture",
          runtimeScope: "main", clientMode: "desktop-continuous", deliveryKind: "desktop-continuous",
        },
      });
      assert.equal(denied.structuredContent?.code, "SCREEN_LOCKED");
    } finally {
      await runtime?.dispose();
      setDesktop(original);
      closeDesktop(temporary);
    }
  `;
  await promisify(execFile)(executable, ["--input-type=module", "-e", source], {
    cwd: fixtureRoot,
    env: isolatedEnvironment,
    windowsHide: true,
    timeout: 30_000,
  });
}

let enabled;
let disabled;
let rival;
try {
  const { nodeRepl, pluginRoot } = await seedBundledPlugins();
  const { pid, window_id, title } = JSON.parse(await readFixture("ready.json"));
  const target = JSON.stringify({ pid, window_id });
  disabled = await launch(false, nodeRepl, pluginRoot);
  const unavailable = await cell(disabled, "await agent.computerUse.listApps();");
  assert.equal(unavailable.isError, true);
  await disabled.close();
  disabled = undefined;

  enabled = await launch(true, nodeRepl, pluginRoot);
  assert.deepEqual(
    (await enabled.listTools()).tools.map(({ name }) => name),
    ["js"],
  );
  const view = await cell(
    enabled,
    `
    const app = await agent.computerUse.getApp(${target});
    const result = await app.getAXStateAndScreenshot();
    if (!result.screenshot || result.screenshot.length < 100) throw new Error("Window raster missing");
    if (!result.state.includes(${JSON.stringify(title)})) throw new Error("Unexpected window identity");
    const button = (await app.elements()).find((row) => row.name === "Calculate 6 x 7");
    if (!button) throw new Error("Calculator fixture element missing");
    await app.click(button.index);
    await app.getAXState();
  `,
  );
  assertSuccess(view, title);
  assert.ok(
    view.content.some((block) => block.type === "image" && block.data.length > 100),
    "Window raster did not reach node_repl's tool result",
  );
  await readFixture("answer", "42");

  await writeFile(join(fixtureRoot, "focus-target"), "");
  await readFixture("focused", "target");
  assertSuccess(
    await cell(
      enabled,
      `
    const app = await agent.computerUse.getApp(${target});
    await app.typeText(" keyboard");
  `,
    ),
  );
  await readFixture("answer", "42 keyboard");
  assertSuccess(
    await cell(
      enabled,
      `
    const app = await agent.computerUse.getApp(${target});
    await app.pressKey("Backspace");
  `,
    ),
  );
  await readFixture("answer", "42 keyboar");

  const stopped = await cell(
    enabled,
    `
    const app = await agent.computerUse.getApp(${target});
    await agent.computerUse.stop();
    try { await app.typeText("unexpected"); throw new Error("Stop failed"); }
    catch (error) { if (error.code !== "CONTROL_STOPPED") throw error; }
    nodeRepl.write("Stopped");
  `,
  );
  assert.equal(stopped.isError, true);
  assert.match(resultText(stopped), /CONTROL_STOPPED/);
  await readFixture("answer", "42 keyboar");

  await writeFile(join(fixtureRoot, "switch-focus"), "");
  await readFixture("observer", "observer unchanged");
  const focusRejected = await cell(
    enabled,
    `
    const app = await agent.computerUse.getApp(${target});
    try { await app.typeText("unexpected"); throw new Error("Focus gate failed"); }
    catch (error) { if (error.code !== "FOREGROUND_REQUIRED") throw error; }
    nodeRepl.write("Focus rejected");
  `,
  );
  assert.equal(focusRejected.isError, true);
  assert.match(resultText(focusRejected), /FOREGROUND_REQUIRED/);
  await readFixture("answer", "42 keyboar");
  assert.equal(await readFile(join(fixtureRoot, "observer"), "utf8"), "observer unchanged");

  for (const restriction of [
    { runtime_scope: "subagent" },
    { remote_session_id: "remote" },
    { client_mode: "web-remote-replayable", delivery_kind: "web-remote-replayable" },
  ]) {
    const result = await cell(enabled, "await agent.computerUse.listApps();", restriction);
    assert.equal(result.isError, true, JSON.stringify(restriction));
  }

  rival = await launch(true, nodeRepl, pluginRoot);
  const holding = cell(
    enabled,
    `
    const app = await agent.computerUse.getApp(${target});
    const fs = await import("node:fs/promises");
    await fs.writeFile(${JSON.stringify(join(fixtureRoot, "lease-held"))}, "ready");
    const { setTimeout } = await import("node:timers/promises");
    const until = Date.now() + 15000;
    while (Date.now() < until) {
      if (await fs.access(${JSON.stringify(join(fixtureRoot, "release-lease"))}).then(() => true, () => false)) break;
      await setTimeout(50);
    }
    await app.getAXState();
  `,
  );
  try {
    await readFixture("lease-held", "ready");
    const busy = await cell(rival, "await agent.computerUse.listApps();");
    assert.equal(busy.isError, true);
    assert.match(resultText(busy), /CONTROLLER_BUSY/);
  } finally {
    await writeFile(join(fixtureRoot, "release-lease"), "");
    assertSuccess(await holding);
  }
  assertSuccess(await cell(rival, "await agent.computerUse.requestAccess();"));

  const stale = await cell(
    enabled,
    `
    const app = await agent.computerUse.getApp(${target});
    const button = (await app.elements()).find((row) => row.name === "Calculate 6 x 7");
    const fs = await import("node:fs/promises");
    const { setTimeout } = await import("node:timers/promises");
    await fs.writeFile(${JSON.stringify(join(fixtureRoot, "close-target"))}, "");
    const until = Date.now() + 15000;
    while (Date.now() < until) {
      if (await fs.access(${JSON.stringify(join(fixtureRoot, "target-closed"))}).then(() => true, () => false)) break;
      await setTimeout(50);
    }
    await app.click(button.index);
  `,
  );
  assert.equal(stale.isError, true);
  assert.match(resultText(stale), /STALE_STATE/);
  await checkNoninteractiveDesktop(nodeRepl);
  console.log(
    "Windows Computer Use package smoke passed (plugin seed, capture, click → 42, type, key, stop, focus, stale target, lease, client isolation and non-interactive desktop)",
  );
} catch (error) {
  if (stderr) console.error(stderr);
  throw error;
} finally {
  await Promise.allSettled([enabled?.close(), disabled?.close(), rival?.close()]);
  fixture.kill();
  await fixtureExited.catch(() => undefined);
  await rm(fixtureRoot, { recursive: true, force: true, maxRetries: 5 });
}
