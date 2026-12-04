// Agent bundle 的暂存动作：把 apps/zcode-cli/packages/cli/dist/zcode.cjs 放进
// bundled-agents/<平台>/glm，并写 meta。
//
// dev 与打包**必须**用同一份暂存实现。
// 只有打包链（prepare-agent-node-bundle.mjs）会暂存是不够的，dev 链
// （scripts/build-desktop-agent-cli.mjs）不会；而 dev 未打包时的 agent 二进制由
// desktopRuntimeEnv.ts 的 resolveBundledZCodeAgentBinaryPath() 解析，候选**只有**
// bundled-agents/，没有 cli/dist/。于是 dev 一直跑着上一次打包时留下的那份 ——
// 实测陈旧 3 天，任何 agent CLI 侧改动在 dev 里静默不生效，排查时会把「改动没生效」
// 误判成「代码没起作用」。两边共用这一份，dev 与打包不可能再各自漂移。
import { stageCredentialKeyring } from "../../../scripts/stage-credential-keyring.mjs";
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { access, cp } from "node:fs/promises";
import { resolve } from "node:path";
import { collectRuntimeModuleClosureEntries } from "./runtime-dependency-closure.mjs";
import { stageKoffiIntoBundledAgents } from "./koffi-package-assets.mjs";
import { forkFeatures } from "../../shared/src/fork-edition/contract.ts";

export const AGENT_BUNDLE_SOURCE_RELATIVE = "apps/zcode-cli/packages/cli/dist/zcode.cjs";

/**
 * 修复原因（2026-10-24 真机）：node_repl MCP server（含内联的 CUA agent runtime）
 * 不在 zcode.cjs 里 —— agent 从 ~/.zcode plugin cache 启动它。dev 的 zcode.cjs 是
 * 纯 esbuild bundle（无 SEA 资产），bootstrap 的 filesystem seed rootCandidates 又
 * 解析不到 apps/zcode-cli/packages/node-repl-host（cwd 是工作区不是仓库布局），
 * 于是 dev agent 只能消费 cache 现有内容；cache 的唯一写入者是生产版 agent 的
 * SEA seed（内嵌旧副本），agent 侧改动在 dev 里永远跑不上。
 * 与生产包布局对齐：把源码包 stage 到 glm/packages/node-repl-host，dev agent 的
 * entrypointDir + rootCandidates[0] 即可命中，每次 dev 启动 seed 都从这份最新
 * 构建刷新 cache（生产版翻写只影响它自己后续起的会话——node_repl server 进程
 * 加载代码后不受 cache 变化影响）。
 * 打包链（prepare-agent-node-bundle.mjs）随后会用更完整的 officialPluginPackages
 * 逻辑重 stage 同一目录，这里重复暂存同源内容无害。
 */
const STAGED_NODE_REPL_HOST_ENTRIES = [
  "dist",
  ".zcode-plugin",
  "package.json",
  "README.md",
  "scripts",
];

const WINDOWS_COMPUTER_USE_PLATFORM = "win32-x64";
const NODE_REPL_HOST_PLUGIN_PATH = "packages/node-repl-host";
const WINDOWS_COMPUTER_USE_MODULES = {
  "@trycua/cua-driver": ["dist/index.js"],
  "@trycua/cua-driver-win32-x64-msvc": ["cua_driver_sdk.dll", "cua_driver_node_runtime.node"],
  "@ubjs/core": ["package.json"],
  "@ubjs/node": ["package.json"],
  "@ubjs/node-win32-x64-msvc": ["uniffi-runtime-napi.win32-x64-msvc.node"],
};

export function bundlesWindowsComputerUse(platformKey) {
  return forkFeatures.windowsComputerUse && platformKey === WINDOWS_COMPUTER_USE_PLATFORM;
}

export async function assertBundledWindowsComputerUse({ glmDir, platformKey }) {
  if (!bundlesWindowsComputerUse(platformKey)) return;
  const nodeModules = resolve(glmDir, NODE_REPL_HOST_PLUGIN_PATH, "node_modules");
  const files = [
    ...Object.entries(WINDOWS_COMPUTER_USE_MODULES).flatMap(([name, paths]) =>
      paths.map((path) => resolve(nodeModules, name, path)),
    ),
    resolve(nodeModules, "koffi", "index.js"),
    resolve(nodeModules, "koffi", "build", "koffi", "win32_x64", "koffi.node"),
  ];
  await Promise.all(
    files.map(async (file) => {
      try {
        await access(file);
      } catch (error) {
        throw new Error(
          `[stage:agent-bundle] Missing Windows Computer Use runtime asset: ${file}`,
          { cause: error },
        );
      }
    }),
  );
}

async function stageWindowsComputerUse({
  repoRoot,
  nodeReplHostSource,
  nodeReplHostTarget,
  glmDir,
  platformKey,
}) {
  if (!bundlesWindowsComputerUse(platformKey)) return;
  const modules = collectRuntimeModuleClosureEntries(
    ["@trycua/cua-driver"],
    [nodeReplHostSource, repoRoot],
  );
  const sourceByName = new Map(
    modules.map((module) => [module.moduleName, module.sourceModulePath]),
  );
  await Promise.all(
    Object.keys(WINDOWS_COMPUTER_USE_MODULES).map(async (name) => {
      const source = sourceByName.get(name);
      if (!source)
        throw new Error(
          `[stage:agent-bundle] Missing installed Windows Computer Use package: ${name}`,
        );
      await cp(source, resolve(nodeReplHostTarget, "node_modules", name), {
        recursive: true,
        dereference: true,
      });
    }),
  );
  stageKoffiIntoBundledAgents({
    koffiPackageRoot: nodeReplHostSource,
    glmDir: nodeReplHostTarget,
    targetPlatform: { os: "win32", arch: "x64" },
  });
  await assertBundledWindowsComputerUse({ glmDir, platformKey });
}

export function resolveAgentBundlePaths({ repoRoot, platformKey }) {
  const glmDir = resolve(repoRoot, "packages", "desktop", "bundled-agents", platformKey, "glm");
  return {
    cliBundlePath: resolve(repoRoot, AGENT_BUNDLE_SOURCE_RELATIVE),
    glmDir,
    stagedBundlePath: resolve(glmDir, "zcode.cjs"),
    stagedMetaPath: resolve(glmDir, ".node-bundle-meta.json"),
  };
}

/**
 * 干净重建 glm 目录再拷贝。清空是刻意的：electron-builder 整目录拷贝
 * bundled-agents/<平台>/glm → resources/glm，本地工作树里上一次构建残留的原生二进制
 * （zcode-agent / zcode-acp 等）和旧 meta 会被一并打进安装包（CI 干净检出不会有，本地会）。
 */
export async function stageAgentBundle({ repoRoot, platformKey, log = console.log }) {
  const { cliBundlePath, glmDir, stagedBundlePath, stagedMetaPath } = resolveAgentBundlePaths({
    repoRoot,
    platformKey,
  });
  if (!existsSync(cliBundlePath)) {
    throw new Error(`[stage:agent-bundle] agent bundle 源产物不存在：${cliBundlePath}`);
  }
  rmSync(glmDir, { recursive: true, force: true });
  mkdirSync(glmDir, { recursive: true });
  copyFileSync(cliBundlePath, stagedBundlePath);
  const meta = {
    runtime: "electron-node",
    entry: "zcode.cjs",
    platform: platformKey,
    source: AGENT_BUNDLE_SOURCE_RELATIVE,
  };
  writeFileSync(stagedMetaPath, `${JSON.stringify(meta, null, 2)}\n`, "utf8");
  // node-repl-host 暂存（见 STAGED_NODE_REPL_HOST_ENTRIES 注释）：dist 缺失说明调用方
  // 还没构建它（build-desktop-agent-cli 的 defaultBuildFilters 会先建再 stage），跳过
  // 并留给打包链报错，不在共享实现里重复校验。
  const nodeReplHostSource = resolve(repoRoot, "apps", "zcode-cli", "packages", "node-repl-host");
  const nodeReplHostTarget = resolve(glmDir, NODE_REPL_HOST_PLUGIN_PATH);
  if (existsSync(resolve(nodeReplHostSource, "dist", "mcp", "server.js"))) {
    mkdirSync(nodeReplHostTarget, { recursive: true });
    for (const entry of STAGED_NODE_REPL_HOST_ENTRIES) {
      const sourcePath = resolve(nodeReplHostSource, entry);
      if (existsSync(sourcePath)) {
        cpSync(sourcePath, resolve(nodeReplHostTarget, entry), { recursive: true });
      }
    }
    await stageWindowsComputerUse({
      repoRoot,
      nodeReplHostSource,
      nodeReplHostTarget,
      glmDir,
      platformKey,
    });
    log(`[stage:agent-bundle] staged node-repl-host runtime for dev self-seed`);
  }
  await stageCredentialKeyring({
    sourceRoot: resolve(repoRoot, "packages/shared"),
    targetRoot: glmDir,
    platformKey,
  });
  log(`[stage:agent-bundle] staged ${stagedBundlePath}`);
  return { stagedBundlePath, stagedMetaPath };
}
