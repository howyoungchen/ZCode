# 本地功能配置与 Bash 命令解析

## 背景与目标

通用版以本地默认值启动。官方强更与客户端灰度由发行策略关闭。`adb` 通过普通 Bash 路径执行，由用户选择可执行文件与 shell 环境。

## 状态与事件

```mermaid
flowchart LR
    Config[Shared 发行策略] --> Main[Desktop main]
    Main --> Local[本地特性值与窗口启动]
    Settings[工作流用户设置] --> Host[Host 工作流策略]
    Config --> Host
    Host --> CLI[CLI 会话]
    Shell[Bash 原始命令] --> Approval[现有语义与权限检查]
    Approval --> Adapter[Shell 执行 adapter]
```

## 挂钩与配置

- `desktop/src/main/index.ts` 在 `forceUpdateGuard.ts` 调用前读取 `forceUpdate`。`singleFeatureRollout.ts`、Desktop Context Prompt、客户端特性读取使用本地快照。官方自动更新及待安装包恢复由 `officialAutoUpdate` 关闭。用户可主动安装同发行包。
- `dynamic-workflow-feature.ts` 提供通用版 `onDemand` 缺省值。已有动态工作流本地覆盖、`ISettingService` 的 `dynamicWorkflowMode` 和 Host 同步保持各自优先级。UI 与 Host 可独立于套餐服务工作。
- `bash.ts`、`bash-command-parser.ts`、`node-execution-adapter.ts`、`bash-prompt.ts` 移除专门的工作区 `adb` 检查、解析与路径替换。Shell 通过既有 cwd、环境、解析及执行规则处理命令。Android 插件接受用户通过 `ANDROID_PLUGIN_SDK_PATH` 显式配置的工作区 SDK 中的 `adb`，自动查找仍校验项目外路径。插件的 JDK 与其他工具沿用各自规则。
- `guarded` 的危险命令确认、`bash-semantics.ts` 对前台 `sleep >= 25s` 的现有规则和 `webfetch-egress-guard.ts` 的 SSRF 校验保留。

## 验证

- GF-02 在桌面进程和 Host 层跟踪客户端配置请求，核对启动、灰度、工作流模式及无账号运行。
- 本地帮助链接使用应用内置配置，确认打开帮助菜单时无需取回远端客户端配置。
- GF-05 使用临时测试脚本模拟 `adb`，覆盖 PATH、显式相对／绝对路径、带引号的复合命令、前后台与失败返回。执行 CLI Bash、执行 adapter、Android 插件和相邻权限回归。
- 运行 `pnpm architecture:check --changed`、`pnpm typecheck`、`pnpm lint` 并复核 React Hooks 诊断。

Android 插件统一去除 SDK 配置前后的空白。只有插件中显式选择的 SDK 可位于工作区，并将其已验证的 platform-tools 暴露给 ADB。自动发现、其他工具路径与 JDK 继续校验工作区边界。Agent 的安装检查复用启动 cwd 选择，Windows 脚本覆写由命令解释器启动。

## 官方运行能力

历史高速卡模型和专有字段仍可解码。Host 和 CLI 在实际选模、命令提升及重放阶段拒绝已关闭的专有执行。自定义模型依照 Provider 身份判断。普通自动化继续注册 `Cron*` 工具，云端闲时模型、工具和推荐隔离。

`officialSitePlugin` 同时关闭官方 Sites 随包目录、命令和认证端点。旧安装与会话恢复沿用同一边界。通用插件、用户配置及 MCP 保留。
