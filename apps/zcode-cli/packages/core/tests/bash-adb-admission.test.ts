import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { expect, it, vi } from "vitest";
import { createSessionId, createToolCallId, createTraceId } from "@zcode/contracts";
import type { BashOutput, ExecutionPort, ExecutionShellSelection } from "@zcode/contracts";
import { NodeExecutionAdapter } from "../../adapters/src/exec/node-execution-adapter.js";
import { resolveWindowsGitBashShell } from "../../adapters/src/exec/bash-shell-provider.js";
import { bashHandler } from "../src/tool/handlers/bash.js";
import type { ToolExecutionContext } from "../src/tool/types.js";

type Dialect = ExecutionShellSelection["dialect"];

function selection(dialect: Dialect, shellPath?: string): ExecutionShellSelection {
  return { dialect, path: shellPath, source: "user-config", display: { name: dialect } };
}

function context(executionPort: ExecutionPort, cwd: string, shell: ExecutionShellSelection) {
  return {
    toolCallId: createToolCallId("adb-shell"),
    traceId: createTraceId(),
    abortSignal: new AbortController().signal,
    executionPort,
    workingDirectory: cwd,
    workspaceRoot: cwd,
    sessionId: createSessionId("adb-shell"),
    bashShellSelection: shell,
    emitEvent: async () => {},
  } satisfies ToolExecutionContext;
}

const commands: ReadonlyArray<[Dialect, string]> = [
  ["posix", "PATH=./tools:$PATH adb devices"],
  ["posix", "echo before && './tools with spaces/adb' devices"],
  ["posix", "cat <<'EOF'\nadb devices\nEOF"],
  ["legacy-shell", "./adb devices"],
  ["git-bash", '"C:/project/ADB.EXE" devices'],
  ["cmd", "@call .\\tools\\adb.cmd devices & echo ok"],
];

it.each(commands)(
  "passes the original %s command to the execution adapter",
  async (dialect, command) => {
    const reached = new Error("execution reached");
    const run = vi.fn<ExecutionPort["run"]>(async () => {
      throw reached;
    });
    await expect(
      bashHandler({ command }, context({ run }, process.cwd(), selection(dialect))),
    ).rejects.toBe(reached);
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0]?.[0].command).toMatchObject({ mode: "shell", command });
  },
);

const windows = process.platform === "win32";
const gitBash = windows ? await resolveWindowsGitBashShell(process.env) : undefined;
const shells = windows
  ? [selection("cmd", process.env.ComSpec), ...(gitBash ? [selection("git-bash", gitBash)] : [])]
  : [selection("posix", "/bin/bash"), selection("legacy-shell", "/bin/sh")];

it.each(shells)(
  "runs a user-selected adb in foreground and background through $dialect",
  async (shell) => {
    const root = await mkdtemp(join(tmpdir(), "zcode-adb-"));
    const workspace = join(root, "project with spaces");
    const filename = windows ? "adb.exe" : "adb";
    const adb = join(workspace, filename);
    const preload = join(root, "adb-fixture.cjs");
    let adapter: NodeExecutionAdapter | undefined;
    try {
      await mkdir(workspace);
      if (windows) {
        await copyFile(process.execPath, adb);
        await writeFile(preload, "console.log('workspace-adb-ok'); process.exit(0);");
      } else {
        await writeFile(adb, "#!/bin/sh\nprintf workspace-adb-ok\\\\n\n", { mode: 0o755 });
      }
      adapter = new NodeExecutionAdapter({
        outputRootDir: join(root, "output"),
        processEnv: {
          ...process.env,
          PATH: [workspace, process.env.PATH ?? ""].join(delimiter),
          ...(windows ? { NODE_OPTIONS: `--require "${preload}"` } : {}),
        },
      });
      const ctx = context(adapter, workspace, shell);
      const relative = shell.dialect === "cmd" ? ".\\" + filename : "./" + filename;
      const absolute = shell.dialect === "cmd" ? `"${adb}"` : `'${adb.replaceAll("\\", "/")}'`;
      for (const command of [relative, absolute, "adb"]) {
        const result = (await bashHandler({ command: `${command} devices` }, ctx)) as BashOutput;
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("workspace-adb-ok");
      }
      const background = (await bashHandler(
        { command: `echo before && ${absolute} devices`, run_in_background: true },
        ctx,
      )) as BashOutput;
      expect(background.backgroundTaskId).toBeDefined();
      const completed = await adapter.waitForBackgroundTask(background.backgroundTaskId!);
      expect(completed?.result?.exitCode).toBe(0);
      expect(completed?.result?.stdout.text).toContain("workspace-adb-ok");
    } finally {
      // 先等待执行器关闭后台流，再清理临时工作区，避免 Windows 仍占用输出文件。
      try {
        await adapter?.close();
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  },
);
