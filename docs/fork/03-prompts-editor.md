# 提示词设置

「Agent 能力」的「提示词」直接打开系统提示词编辑框，预填 CLI 主会话的固定正文。保存后的设置用于由本机 Host 新建的会话。普通用户消息沿用 ZCode 的原始请求组装规则。

## 编辑与保存

- `system-prompt.json` 无法读取或校验时，设置页显示错误并允许重试。固定正文已成功读取时，用户可直接点击「恢复默认」，通过 `savePromptPreferences({ systemPrompt: null })` 替换无法读取的配置。普通读取和重试不写文件。固定正文也无法读取时，只提供重试。会话运行时记录告警并使用内置默认。工作流子运行时不继承主会话的 `appPromptPreferences`，仍按自身角色或脚本提示词规则组装。

- 系统编辑框的默认值来自 `app-server --inspect fixed-system-prompt`，即 CLI 的身份开头和稳定主体。会话指引、记忆、上下文管理等动态段落由 CLI 按请求组装。
- 保存按钮和 `Ctrl/Cmd+S` 提交系统正文。取消恢复已保存内容。配置可读时，「恢复默认」将内置正文填回草稿，保存后生效。系统正文须包含非空白内容，最多 100 KiB UTF-8。
- 本地桌面沿用导航 ID `personalization`，入口设置归本机 Host，与当前项目无关。手机和 Web 显示桌面操作指引。手机远控发到本机 Host 的新会话使用该 Host 的同一份设置。
- 本机 `ISettingService` 将唯一字段 `systemPrompt` 保存至活动数据目录的 `.zcode/v2/system-prompt.json`。升级兼容原 bootstrap home 的 `.zcode/system-prompt.json`。活动目录已有配置优先，包含显式的 `null`。值为 `null` 时使用内置默认。服务按序获取文件锁，异步原子写入私有文件。项目及用户级 `AGENTS.md` 由 CLI 原有的指令发现、刷新和注入机制负责。
- 读取三字段旧配置或会话条目时保留系统正文并丢弃用户消息前后缀。旧追加正文与前一段用空行分隔，并持有静态系统块末尾的缓存断点。旧完全替换正文直接回显。旧格式的系统正文仍可用于冷恢复。

## 状态与事件

Zustand 持有编辑草稿与已读基线。相同服务的设置分区卸载后保留草稿，重进时重新读取，文件的外部修改优先。服务代次和读取请求编号分别保护服务切换及保存过程中已过期的读取。读取失败可重试，保存失败保留草稿。

```text
已保存配置读取失败 + CLI 固定正文可读 → 显示恢复入口
用户点击恢复 → 表单 store 锁定写入并使旧读取失效 → Settings Service 原子写入 null
写入成功 → 固定正文成为已保存基线；写入失败 → 保留错误状态，允许重试
```

Host 在现有 `runtime/capabilities` 响应中读取本条 Agent 连接是否声明 `sessionAppRuntimePreferences`。收到 `session/requestRuntimePreferences` 后，Host 仍由原有设置权限方读取偏好及目录。仅声明能力的 Agent 接收 `promptPreferences`、`appSystemPrompt` 和 `toolDenylist`。其余字段及请求格式保持向后兼容。能力随连接重建，桌面连续链路与手机回放链路共用同一 Host 和运行实例。

```mermaid
sequenceDiagram
    participant UI as 提示词编辑器
    participant Draft as Zustand 草稿
    participant Host as 本机 Host 设置服务
    participant CLI as CLI 会话 Runtime
    UI->>Host: 读取已保存设置和 CLI 内置固定正文
    UI->>Draft: 编辑系统正文
    UI->>Host: 显式保存
    Host->>Draft: 原子写入成功后更新基线
    CLI->>Host: runtime-materialization 读取偏好
    CLI->>CLI: 持久化会话偏好并组装模型请求
```

CLI 在新会话初始化时固定设置，写入既有 `runtime/app_system_prompt` 条目。冷恢复和 Fork 沿用会话偏好，已发送的系统块遵循 [Prompt Snapshot](../../apps/zcode-cli/docs/design/v2/loop/prompt-snapshot.md)。固定正文随首轮 system 块送达。编辑后的正文保留原文，沿用默认的 Harness 投递说明时按所选模型实际支持的通道渲染该句。

桌面连续投递与手机回放投递共用 CLI 请求组装路径，真实输入、队列消息和中途补充按原始规则与附件、指令公告一起送达。

## 验收

| 用例           | 操作                                                             | 可观察结果                                                                                              |
| -------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| GF-04          | 打开、编辑、保存、切换分区、取消和恢复默认                       | 单个编辑框直接回显 CLI 固定正文，保存后的正文正确回显。快捷键等同按钮，外部变更和失败重试符合草稿规则。 |
| GF-04 字节限制 | 输入多字节超限文本并回到限内                                     | 超限阻止保存。保存创建私有配置，保持指令文件字节。                                                      |
| GF-04 损坏设置 | 写入损坏的系统提示词配置，打开设置，重试后点击恢复               | 重试保留原始文件，恢复立即写入 `null`，固定正文可编辑，重新打开后仍回显默认。                           |
| GF-04 混合版本 | 替换为支持原有会话路由的旧 Agent，同时保留自定义提示词和工具设置 | 旧 Agent 能继续建会话，支持新能力的 Agent 仍接收三项附加设置。                                          |
| GF-04 模型请求 | 新会话发送纯文本、含附件文本和中途补充                           | 模型收到固定编辑正文及动态 system。用户正文、附件、指令公告和辅助输入沿用原始组装。                     |
| GF-04 恢复     | 修改设置后继续旧会话、冷恢复或 Fork                              | 会话使用创建时的系统正文和首轮快照，新会话使用刚保存的设置。旧格式的用户消息前后缀在读取时丢弃。        |

桌面设置交互维护 `settings-personalization.test.ts`。CLI 组装、请求和会话偏好分别用现有 context builder、provider projection、prompt snapshot 和 app-server 回归用例验证。

设置表单重新挂载或重试读取时，正在保存的草稿及提交基线由同一个表单 store 管理。保存期间暂停重读，旧结果不得覆盖提交。读取重试显示正在加载。空正文或超预算时编辑框标记无效。

## CLI 诊断与输出风格

`app-server --inspect fixed-system-prompt`（或 `agent-server`）返回固定正文字符串的 JSON。`--inspect system-prompt` 返回当前工作目录与指定 surface 下生成的 system 段落字符串数组，用于本机诊断。两者都是一次性只读命令，标准输出单独承载 JSON，完成后退出。

默认身份在 `activeOutputStyle` 有值时包含输出风格引导。App 保存固定正文后，以该正文作为首段身份。运行时另行发送已启用的输出风格指令与变更公告，动态会话段也照常生成。显式 CLI 自定义系统提示词和工作流身份分别走自己的分支。

## 数据目录迁移

设置服务在同一串行切换流程中复制固定正文，失败时保留原目录和路径设置。旧格式及会话快照由已有读取合同处理。ChatGPT 套餐授权由 Electron `userData` 持有，见 [ChatGPT 套餐](chatgpt-plan.md)。
