# 提示词设置

## 背景与目标

「Agent 能力」第一项改为「提示词」。沿用个性化分区入口和现有保存交互，提供 CLI 默认系统提示词预览、自定义系统段落、全局用户指令和当前本地项目指令。

## 状态与事件

```mermaid
sequenceDiagram
    participant UI as 提示词分区
    participant Draft as Zustand 草稿
    participant Settings as ISettingService
    participant CLI as CLI ContextBuilder
    UI->>CLI: app-server --inspect system-prompt
    CLI-->>UI: 默认系统提示词原文
    UI->>Draft: 编辑
    UI->>Settings: 保存当前编辑器
    Settings-->>Draft: 持久化成功后确认基线
    Settings->>CLI: 新会话读取设置与对应 AGENTS.md
    CLI->>CLI: 组装系统段落并使用首轮快照
```

- 模块级 Zustand store 管理编辑草稿和已读基线。服务身份和工作区 key 形成目标边界；每次读取及成功保存形成请求边界。旧请求完成后只可更新原目标的有效状态。
- 每份提示词由明确点击保存或 `Ctrl/Cmd+S` 提交。取消恢复基线。切换设置分区后可回到草稿，重新读取时文件的外部改动优先。读取失败时提供重试。
- 系统提示词默认追加单独的 system 段落，保留 CLI 默认身份、Harness 和动态系统段落。完全替换以用户原文为 system，界面说明跳过默认动态系统段落。恢复默认将编辑值设为追加和空内容，保存后提交。运行时环境公告与用户指令按已有独立通道加载。
- 默认预览由 CLI 调用实际的系统组装路径。单次查询跳过 Provider 初始化，标准输入关闭时仍会完成异步组装。预览使用选定本地上下文可读取的输入，发请求时还会根据运行态组装对应动态段落。
- 新会话通过 `session/requestRuntimePreferences` 取当前配置，在首次持久化时写入 `runtime/app_system_prompt`。已有会话冷恢复沿用创建时的配置。Fork 继承父会话的系统提示词配置与首轮快照。已发送的 system 块继续遵循 [Prompt Snapshot](../../apps/zcode-cli/docs/design/v2/loop/prompt-snapshot.md) 的模型匹配、恢复与压缩边界。

## 挂钩与文件

| 内容                   | 权威位置                                                    | 挂钩                                                         |
| ---------------------- | ----------------------------------------------------------- | ------------------------------------------------------------ |
| 自定义系统提示词及模式 | `ISettingService` 管理的 `{home}/.zcode/system-prompt.json` | 会话协议字段、CLI `ContextBuilder`，内容上限 100 KiB         |
| 全局用户指令           | `{home}/.zcode/AGENTS.md`                                   | 既有设置服务、`NodeContextSourceAdapter`，UTF-8 上限 100 KiB |
| 项目级指令             | 当前激活本地工作区根目录 `AGENTS.md`                        | 设置服务与现有原子写盘机制，缺失时显示空内容                 |

`PersonalizationSection.tsx` 复用 `SettingsFormTextarea` 和 `SettingsFormActions`。文件保存使用原子锁与 `0600`。三个编辑器各有草稿，切换项目后由新项目的文件建立基线。项目编辑器显示实际路径；当远程、无项目对话或未选择工作区时，页面提示选择本地项目。身份匹配使用工作区身份，文件操作使用实际路径。

## 验证

- GF-04 验证真实 CLI 字节前缀、追加、替换和恢复默认。冷恢复已有会话，检查记录的系统段落仍生效。
- 扩展 `settings-personalization.test.ts` 覆盖缺失文件、显式保存、取消、快捷键、100 KiB 字节限制、切换工作区和在途失败恢复。检查路径、文件内容与权限。
- 在远程和无工作区状态打开提示词设置，检查项目编辑与保存入口的作用域。
