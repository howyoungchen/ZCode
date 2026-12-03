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
    Host->>Settings: 创建会话时读取禁用清单
    Host->>CLI: session/create toolDenylist
    CLI->>CLI: 过滤 provider 工具面与执行 registry
```

- CLI 负责 canonical 名称、分类、简介、内部工具和延迟标记。优先从真实注册定义生成目录，专用运行时角色共用同一目录契约。内置工具范围包括文件、Bash、搜索、Web、规划、用户交互、子代理、后台任务、技能、会话控制、自动化、动态工作流、`js` 和插件发现。
- `ToolSearch`、`DeferredToolCall`、`WaitForMcpServers`、`RespondToCoordinator`、`submit_result`、`escalate` 等内部工具只读，UI 保存路径不接受这些名称。CLI 已有独立权限与作用域规则继续裁决。
- `Glob`、`Grep` 的注册前置条件由已有 `nativeSearchEnhancementsEnabled` 持有。目录展示该条件与本项禁用状态。切换单项仅写入内置工具禁用清单，原生搜索总开关保留。
- `ISettingService` 中的用户禁用清单是唯一持久化状态。保存以 canonical tool name 为单位。恢复默认清空该清单。会话配置合并原有调用者的 `toolDenylist`，拒绝优先；子运行时继承会话约束。
- 设置页的启用状态描述新会话配置。仍需满足工具既有模式、环境和动态注册条件。已经运行的会话保留既有工具配置。

## 挂钩与存储

- `settingsPageConfig.ts`、`SettingsPage.tsx`、设置导航和 UI hooks 接入目录分区。使用语义色和 `text-ui-*`，提供中英文文案。
- `packages/shared/src/validationAppSettings.ts` 声明并校验设置字段。`packages/shared/src/zcode-protocol/index.ts` 使用既有 `toolDenylist` 会话字段并声明目录接口。
- `packages/services/src/zcode-agent` 在 Host 侧取得目录与设置，在新建会话时合并。CLI 保留现有 `runtimeConfig.toolDisallowlist` 及 ToolSearch 过滤链路。

## 验证

- GF-03 验证 40 个以上 canonical 工具含角色私有和延迟工具，分类与过滤后仍可操作。禁用工具后检查新会话请求及本地执行 registry，恢复默认后重现。
- 切换原生搜索开关与单独禁用 `Glob`／`Grep`，覆盖总开关关闭、仅禁一项和恢复默认。检查 ToolSearch 不能重新暴露禁用工具。
- CLI 使用工具注册、可见性和 ToolSearch 回归。设置页 E2E 验证搜索、加载说明、只读内部项、保存与重启回读。
