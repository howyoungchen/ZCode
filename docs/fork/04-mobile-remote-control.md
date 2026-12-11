# 手机扫码远控入口

## 背景与目标

桌面扫码手机远控依赖 Relay V2、官方 OAuth 和已有 Host attachment。通用版关闭这些接入入口。自托管由仓库现有的 Web 客户端与 Server 提供直连。

## 状态与事件

```mermaid
flowchart LR
    Policy[relayRemoteControl 发行策略] --> Desktop[桌面扫码入口与设置]
    Browser[独立 Web 客户端] --> Server[自建 Server 或 zcode-server-cli]
    Server --> Host[Server Host 会话]
    Relay[已配对手机] --> Attachment[原有桌面 Host attachment]
    Attachment --> Runtime[桌面会话运行时]
```

Desktop main 拥有 relay 接入状态，UI 读取 `WebRemoteControlFeatureProvider` 的策略。`WorkspaceWebRemoteControlTrigger`、移动推送和扫码相关的设置入口随该策略关闭。用户自建连接使用既有 Host 与配置存储。

## 涉及文件和配置

- Shared 发行策略 `relayRemoteControl` 控制 UI 与 Desktop main 接入。
- `Root.tsx` 和 `WorkspaceSidebarFooter.tsx` 读取能力，保留桌面远程设备（SSH、WSL、Docker）体验。
- `packages/server`、`packages/zcode-server-cli`、`packages/web` 继续提供现有直连。保留 Host owner/lease、desktop-continuous 与 web-remote-replayable 的协议和投影实现。

## 验证

- GF-02 检查桌面侧栏、设置和旧入口跳转。确认扫码和扫码账号提示不可达，SSH、WSL、Docker 的连接入口仍在。
- 用 `pnpm dev:web` 或 Server CLI 启动回环服务。从独立 Web 打开 workspace，选择 Provider，发送一条测试消息。
- 对照上游检查 Server、Server CLI、Web 目录改动与现有连接合同。

本轮通过直接 Server RPC 的 `project.saveProject` 预置本地项目，然后由 Web 在该项目里新建任务。两个兼容模型端点均返回流式回复。独立 Server 和 Server CLI 构建通过。

## 远端 Server 安装与修复

桌面 SSH、WSL、Docker 设备管理保留显式安装、修复和运行任务确认。通用版强制仅由本地推送安装，且仅提供 `linux-x64` 与 `linux-arm64` 两个目标，不再提供官方远端下载选项。打包态优先读取随安装包内置的 `resources/source-server/<源码版本>/`，并兼容开发 staging 与 `remote-assets/source-server/generic/<源码版本>/` 目录中通过摘要校验的清单和归档。缺少可验证资产或目标平台不在支持列表时返回明确错误。详细规则见 [SSH 本地推送与 LLM 本机转发](10-ssh-local-push-and-local-llm-relay.md)。

手机只接收既有附件的 replayable 投影。关闭 relay 时同时省去 `canUpdateServer` 能力和 `updateHost` 动作端口，直接调用同样失败且无出站请求。
