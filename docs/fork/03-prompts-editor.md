# 提示词设置

「Agent 能力」的「提示词」直接打开三个编辑框。系统提示词预填 CLI 主会话的固定正文。用户提示词的前缀和后缀各有一个输入框，初始为空。保存后的设置用于由本机 Host 新建的会话。

## 编辑与保存

- 系统编辑框的默认值来自 `app-server --inspect fixed-system-prompt`，即 CLI 的身份开头和稳定主体。会话指引、记忆、上下文管理等动态段落由 CLI 按请求组装。
- 保存按钮和 `Ctrl/Cmd+S` 一次提交三个字段。取消恢复已保存内容。「恢复默认」把三个字段恢复成默认草稿，保存后生效。系统正文须包含非空白内容，每字段最多 100 KiB UTF-8。前缀和后缀按原文拼接，空格和换行有意义。
- 本地桌面沿用导航 ID `personalization`，入口设置归本机 Host，与当前项目无关。手机和 Web 显示桌面操作指引。手机远控发到本机 Host 的新会话使用该 Host 的同一份设置。
- 本机 `ISettingService` 保存 `~/.zcode/system-prompt.json`。其中 `systemPrompt: null` 表示内置默认，`userPrefix` 与 `userSuffix` 保存原文。服务按序获取文件锁，异步原子写入私有文件。项目及用户级 `AGENTS.md` 由 CLI 原有的指令发现、刷新和注入机制负责。
- 旧文件继续以其中保存的配置运行，直到用户从编辑器保存。旧追加正文回显为固定默认正文后接保存的内容，旧完全替换正文直接回显。显式保存统一写入三个字段。旧会话仍可恢复它们已保存的配置。

## 状态与事件

Zustand 持有编辑草稿与已读基线。相同服务的设置分区卸载后保留草稿，重进时重新读取，文件的外部修改优先。服务代次和读取请求编号分别保护服务切换及保存过程中已过期的读取。读取失败可重试，保存失败保留草稿。

```mermaid
sequenceDiagram
    participant UI as 提示词编辑器
    participant Draft as Zustand 草稿
    participant Host as 本机 Host 设置服务
    participant CLI as CLI 会话 Runtime
    UI->>Host: 读取已保存设置和 CLI 内置固定正文
    UI->>Draft: 编辑三个字段
    UI->>Host: 显式保存
    Host->>Draft: 原子写入成功后更新基线
    CLI->>Host: runtime-materialization 读取偏好
    CLI->>CLI: 持久化会话偏好并组装模型请求
```

CLI 在新会话初始化时固定设置，写入既有 `runtime/app_system_prompt` 条目。冷恢复和 Fork 沿用会话偏好，已发送的系统块遵循 [Prompt Snapshot](../../apps/zcode-cli/docs/design/v2/loop/prompt-snapshot.md)。固定正文随首轮 system 块送达。编辑后的正文保留原文，沿用默认的 Harness 投递说明时按所选模型实际支持的通道渲染该句。

CLI 只在模型请求投影时把 `前缀 + 正文 + 后缀` 应用到带正文的真实输入，包括队列消费及中途的人类补充消息。图片等附件保持顺序，聊天记录、输入队列、指令文件公告及自动续跑使用原有内容。桌面连续投递与手机回放投递共用这条 CLI 请求组装路径。

## 验收

| 用例 | 操作 | 可观察结果 |
| --- | --- | --- |
| GF-04 | 打开、编辑、保存、切换分区、取消和恢复默认 | 系统框直接回显 CLI 固定正文，前后缀为空。保存后三字段正确回显。快捷键等同按钮，外部变更和失败重试符合草稿规则。 |
| GF-04 字节限制 | 输入多字节超限文本并回到限内 | 超限阻止保存。保存创建私有配置，保持指令文件字节。 |
| GF-04 模型请求 | 新会话发送纯文本、含附件文本和中途补充 | 模型收到固定编辑正文及动态 system。真实消息正文只拼接一次，指令公告、辅助输入与 UI 记录使用原文。 |
| GF-04 恢复 | 修改设置后继续旧会话、冷恢复或 Fork | 会话使用创建时的三字段和首轮快照，新会话使用刚保存的设置；旧格式会话仍可恢复。 |

桌面设置交互维护 `settings-personalization.test.ts`。CLI 组装、请求和会话偏好分别用现有 context builder、provider projection、prompt snapshot 和 app-server 回归用例验证。
