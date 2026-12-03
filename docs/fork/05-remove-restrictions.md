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

- `desktop/src/main/index.ts` 在 `forceUpdateGuard.ts` 调用前读取 `forceUpdate`。`singleFeatureRollout.ts`、Desktop Context Prompt、Renderer Action Trace 与客户端特性读取使用本地快照。常规更新继续由已有构建配置管理。
- `dynamic-workflow-feature.ts` 提供通用版 `onDemand` 缺省值。已有动态工作流本地覆盖、`ISettingService` 的 `dynamicWorkflowMode` 和 Host 同步保持各自优先级。UI 与 Host 可独立于套餐服务工作。
- `bash.ts`、`bash-command-parser.ts`、`node-execution-adapter.ts`、`bash-prompt.ts` 移除专门的工作区 `adb` 检查、解析与路径替换。Shell 通过既有 cwd、环境、解析及执行规则处理命令。检查 Android 插件对应的路径规则与技能提示，区分显式 shell 命令与插件自动启动工具的路径选择。
- `guarded` 的危险命令确认、`bash-semantics.ts` 对前台 `sleep >= 25s` 的现有规则和 `webfetch-egress-guard.ts` 的 SSRF 校验保留。

## 验证

- GF-02 在桌面进程和 Host 层跟踪客户端配置请求，核对启动、灰度、工作流模式及无账号运行。
- GF-05 使用临时测试脚本模拟 `adb`，覆盖 PATH、显式相对／绝对路径、带引号的复合命令、前后台与失败返回。执行 CLI Bash、执行 adapter、Android 插件和相邻权限回归。
- 运行 `pnpm architecture:check --changed`、`pnpm typecheck`、`pnpm lint` 并复核 React Hooks 诊断。
