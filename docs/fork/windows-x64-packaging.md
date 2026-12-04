# ZCode 通用版 Windows x64 打包

在原生 Windows 上从 `feat/generic-fork` 的指定提交构建本地 NSIS 安装器。这里使用 `ZCode Preview` 安装身份，可与正式版并存。`ZCODE_ENV=production` 选择生产环境配置，通用版的功能仍由源码中的发行策略决定。身份开关的语义见 [Preview 打包规格](../desktop/zcode-preview-packaging.md)。

## 准备源码和工具链

- 使用 Windows x64 的 Node.js 和 pnpm，版本以 [mise.toml](../../mise.toml) 为准。2026-12-03 实测用的是 Node.js `24.14.0` 和 pnpm `10.33.2`。
- 安装 Git、Visual Studio 2022 Build Tools 的 C++ 桌面开发工具和 Windows SDK，并让 PowerShell 能找到 CMake。Windows runtime host 和预装工具入口需要编译原生可执行文件。
- 使用 Windows 本地磁盘上的独立检出和依赖目录，例如 `D:\zcode-build`。从 WSL 操作时，可以把已提交的分支克隆到对应的挂载目录，再切到 Windows PowerShell 构建。

```bash
node scripts/check-workspace-freshness.mjs
git clone --no-local --branch feat/generic-fork . /mnt/d/zcode-build
```

在 Windows PowerShell 中核对要打包的提交、工具版本和原生架构。架构命令应输出 `win32/x64`。

```powershell
Set-Location D:\zcode-build
git rev-parse --short HEAD
node.exe --version
pnpm.cmd --version
node.exe -p "process.platform + '/' + process.arch"
cmake --version
```

## 构建安装器

在同一个 PowerShell 中安装锁定依赖并打包。`repository` 让构建从当前检出中的归档准备原生搜索工具，解包前会校验摘要。签名设置仅作用于本次构建环境，生成本地未签名包。

```powershell
$env:COREPACK_ENABLE_PROJECT_SPEC = '0'
$env:ZCODE_ENV = 'production'
$env:ZCODE_PREVIEW_IDENTITY = '1'
$env:ZCODE_ENABLE_WINDOWS_SIGN = '0'
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
Remove-Item Env:CSC_LINK, Env:WIN_CSC_LINK -ErrorAction SilentlyContinue
$env:NATIVE_SEARCH_TOOLS_ARTIFACT_SOURCE = 'repository'

$env:ELECTRON_MIRROR = 'https://github.com/electron/electron/releases/download/'
$env:npm_config_electron_mirror = $env:ELECTRON_MIRROR
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://github.com/electron-userland/electron-builder-binaries/releases/download/'
$env:npm_config_electron_builder_binaries_mirror = $env:ELECTRON_BUILDER_BINARIES_MIRROR

pnpm.cmd install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw '依赖安装失败' }
pnpm.cmd bundle:desktop -- --os win --arch x64 --skip-prepare
if ($LASTEXITCODE -ne 0) { throw 'Windows 打包失败' }
```

上面的 `--skip-prepare` 省去 bundle 入口的一次重复准备。后续 `pnpm build` 仍会运行 `prepare:runtime-assets`，构建 Agent 和 Windows 原生工具，再编译桌面应用。若故障发生在 electron-builder 阶段，且运行时资产和桌面编译产物均已为同一提交、架构和身份准备完成，可追加 `--skip-build` 从该阶段重试。更新源码后先重建受影响的产物。打包参数见 [Desktop 打包参数](../electron/desktop-bundle.md)。

## 下载停滞时恢复构建

依赖安装时的 Electron ZIP 和打包时的 NSIS 工具使用不同缓存。下载停滞时先结束本次命令，再从可用网络下载对应归档。本次使用 WSL 下载，校验 SHA-256 后写入 Windows 缓存。以下路径采用默认缓存根目录和上面的 GitHub 镜像。

1. **Electron 运行时。** 从对应版本的 Electron Releases 取 `electron-v<版本>-win32-x64.zip`，用 `node_modules/electron/checksums.json` 中该文件的摘要校验。将 ZIP 放入 `%LOCALAPPDATA%\electron\Cache\<缓存键>\`。在缓存根目录放入 `SHASUMS256.txt-<版本>`，版本号去掉 `v`，内容为 `SHA256 *文件名` 加换行，供 Builder 读取已核验的摘要。
2. **Builder 工具。** 根据日志确认缺少的归档。从 electron-builder-binaries 的对应 release 取原始 `.7z`，用 `node_modules/app-builder-lib/out/toolsets/windows.js` 中的摘要校验，再放入 `%LOCALAPPDATA%\electron-builder\Cache\downloads\<缓存键>\`。本次使用 `winCodeSign-2.6.0.7z`、`nsis-3.0.4.1.7z` 和 `nsis-resources-3.4.1.7z`。

两个缓存的键都是下载 URL 去掉文件名和末尾斜杠后的 SHA-256。例如在 WSL 中计算 Electron `44.7.0` 的键。

```bash
printf '%s' 'https://github.com/electron/electron/releases/download/v44.7.0' | sha256sum
```

完成缓存后，依赖阶段可重试 `pnpm.cmd install --frozen-lockfile --prefer-offline`。打包阶段重试上面的 bundle 命令。日志中的 `using cached artifact` 表示 Builder 已命中对应归档。

## 校验安装器和包内 Agent

产物在 `packages/desktop/dist/`。交付文件是 `ZCode Preview-<版本>-win-x64.exe`，同目录的 `latest.yml` 记录大小和 Base64 编码的 SHA-512。bundle 命令完成时会校验包内运行时依赖和安装器体积。

在 Windows 构建目录用下面的检查复核安装器，并用 `win-unpacked` 的 Electron Node 模式运行包内 Agent。内置工具目录和系统提示词预览都应返回 JSON。

```powershell
@'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';

const dist = resolve('packages/desktop/dist');
const manifest = parse(await readFile(join(dist, 'latest.yml'), 'utf8'));
const artifact = manifest.files.find((file) => file.url === manifest.path);
assert.ok(artifact, 'Installer is missing from latest.yml');
const installer = join(dist, artifact.url);
assert.equal((await stat(installer)).size, artifact.size);
const hash = createHash('sha512');
for await (const chunk of createReadStream(installer)) hash.update(chunk);
assert.equal(hash.digest('base64'), artifact.sha512);
assert.equal(artifact.sha512, manifest.sha512);

const unpacked = join(dist, 'win-unpacked');
const binary = join(unpacked, 'ZCode Preview.exe');
const agent = join(unpacked, 'resources/glm/zcode.cjs');
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
delete env.ZCODE_BUILTIN_PROVIDER_CONFIG_FILE;
delete env.ZCODE_BUILTIN_PROVIDER_BUNDLED_CONFIG_FILE;
delete env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE;

function inspect(target) {
  return JSON.parse(execFileSync(binary, [
    agent, 'app-server', '--stdio', '--surface', 'desktop', '--inspect', target,
  ], { env, encoding: 'utf8', windowsHide: true, timeout: 20000 }));
}

const tools = inspect('built-in-tools');
assert.ok(Array.isArray(tools) && tools.length > 0);
assert.match(inspect('system-prompt').join('\n'), /You are ZCode/);
console.log(`Verified ${artifact.url} (${tools.length} built-in tools)`);
'@ | node.exe --input-type=module
if ($LASTEXITCODE -ne 0) { throw '安装器或包内 Agent 校验失败' }
```

交付时可在复制后的 EXE 文件名中加入源码短提交号。用 `Get-FileHash -Algorithm SHA256 -LiteralPath <路径>` 比对复制前后的摘要。

## 2026-12-03 构建记录

- 源码 `1c4fbfa6`，应用 `4.0.0`，Electron `44.7.0`，electron-builder `26.17.0`。
- 交付文件 `ZCode-Generic-4.0.0-win-x64-1c4fbfa6-Setup.exe`，共 203,025,916 字节，约 193.6 MiB。SHA-256 为 `95380e29cc0edbbf9d1d6e05ac6af8351f2c3b73977cbd7ebcaf194cf5ffc63d`。
- `latest.yml` 完整性校验、包内运行时依赖和体积门禁通过。Windows 原生包内 Agent 返回 59 项内置工具及默认系统提示词。签名状态为 `NotSigned`，实测范围为安装器完整性和 `win-unpacked` Agent。
- 本次包内 Agent 检查在 stderr 打印了 Crashpad `CreateFile (0x2)`。两次调用均以状态码 0 退出，stdout 返回有效 JSON。
