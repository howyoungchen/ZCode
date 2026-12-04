# 内置工具目录与开关

## 背景与目标

设置的「Agent 能力」新增「内置工具」。目录覆盖 CLI 内置工具，按分类折叠并支持搜索 canonical 名称与简介。每项显示当前配置对新会话的效果以及工具的条件加载规则。

## 状态与事件

```mermaid
sequenceDiagram
    participant UI as 内置工具设置
    participant Settings as ISettingService
    participant Host as Agent 服务
    participant CLI as CLI 工具注册模块
    UI->>Host: 读取目录
    Host->>CLI: 读取内置定义与加载元数据
    CLI-->>UI: 目录及当前配置状态
    UI->>Settings: 保存用户禁用名称
    Settings-->>UI: 提交后的禁用清单
    UI->>UI: 通知同应用窗口重读设置与目录
    Host->>Settings: 创建会话时读取禁用清单
    Host->>CLI: session/create toolDenylist
    CLI->>CLI: 过滤 provider 工具面与执行 registry
```

- CLI 负责 canonical 名称、分类、简介、内部工具和延迟标记。优先从真实注册定义生成目录，专用运行时角色共用同一目录契约。内置工具范围包括文件、Bash、搜索、Web、规划、用户交互、子代理、后台任务、技能、会话控制、自动化、动态工作流、`js` 和插件发现。
- `ToolSearch`、`DeferredToolCall`、`WaitForMcpServers`、`RespondToCoordinator`、`submit_result`、`escalate` 等内部工具只读，UI 保存路径不接受这些名称。CLI 已有独立权限与作用域规则继续裁决。
- `Glob`、`Grep` 的注册条件由既有 `nativeSearchEnhancementsEnabled` 和 Bash 可用性裁决。主会话与 Explore 派生运行时共享这一条件。增强搜索关闭或 Bash 被禁用时，仍可使用各自未被禁用的 `Glob`、`Grep`，Explore 使用对应搜索提示词。切换单项只写内置工具禁用清单。
- `ISettingService` 中的用户禁用清单是唯一持久化状态。保存以 canonical tool name 为单位。恢复默认清空该清单。会话配置合并原有调用者的 `toolDenylist`，拒绝优先；子运行时继承会话约束。
- 设置页的启用状态描述新会话配置。工具仍须满足既有模式、环境和动态注册条件。CLI 在首次持久化会话时记录用户的禁用选择，冷恢复继续用原选择。旧会话缺少该记录时使用旧默认值。Fork 继承父会话的选择。
- `WebSearch` 标明依赖当前模型的原生网页搜索能力和供应商授权。开关只保存全局偏好，CLI 根据当前执行模型决定是否向 Agent 暴露工具。`WebFetch` 用于读取指定网页。

## 挂钩与存储

- 单项改动与恢复默认各有严格的命令形状。通用设置更新同样禁止写入内部名称，更新经过现有设置串行写入和投影。目录读取与提示词文件独立。工作流 actor 的附加禁用项只会收紧父会话禁用项，包含远端约束。

- `settingsPageConfig.ts`、`SettingsPage.tsx`、设置导航和 UI hooks 接入目录分区。目录说明覆盖五种界面语言。禁用错峰能力的发行版从目录隐藏相应条目。错误提示使用柔和的错误背景与可键盘触达的重试按钮。依赖文件读取或计划退出流程的工具关闭前，目录说明其影响。
- `packages/shared/src/validationAppSettings.ts` 声明并校验设置字段。`packages/shared/src/zcode-protocol/index.ts` 使用既有 `toolDenylist` 会话字段并声明目录接口。
- `packages/services/src/zcode-agent` 通过同一 CLI 入口的 `app-server --inspect built-in-tools` 读取静态目录。查询以单次命令运行，跳过 Provider 初始化，并在标准输入关闭时照常输出 JSON。创建会话或冷恢复沿用 CLI 到 Host 的 `session/requestRuntimePreferences`，用户选择以 `toolDenylist` 回传，CLI 合并已有调用方与结构性限制。
- 会话首次保存写 `runtime/builtin_tool_denylist` entry，复用既有会话存储。设置更改和恢复默认不改写已有会话记录。
- 混合版本连接通过 `runtime/capabilities` 的 `sessionAppRuntimePreferences` 判断 Agent 能否接收 `toolDenylist`。Host 只给声明能力的连接附带禁用名单，原有 Agent 使用其内置工具配置。见[提示词设置的兼容约定](03-prompts-editor.md#状态与事件)。

## 验证

- GF-03 验证 40 个以上 canonical 工具含角色私有和延迟工具，分类与过滤后仍可操作。禁用工具后检查新会话请求及本地执行 registry，恢复默认后重现。
- GF-03 核对 WebSearch 的模型条件说明。Linux Electron 回放通过，产物 `packages/desktop/.e2e-artifacts/desktop-e2e-20261204-115027-369`。
- 切换原生搜索开关与单独禁用 `Glob`／`Grep`，覆盖总开关关闭、仅禁一项和恢复默认。检查 ToolSearch 不能重新暴露禁用工具。
- CLI 使用工具注册、可见性和 ToolSearch 回归。设置页 E2E 验证搜索、加载说明、只读内部项、保存与重启回读。

保存使用设置服务的既有写入。提交后由平台通知各窗口，使在途旧快照失效，随后重读事实。目录读取只接受当前设置和当前连接的回执，刷新完成前保留上一次显示并禁用开关。范围变化、并发保存及断开的独立 Web 都按此路径处理。服务未提供目录时显示错误和重试。
