# 桌面 ChatGPT 套餐

Desktop Main 串行处理本机连接与凭据交换。只向可信应用窗口发送展示状态。Host 使用 Main 转交的专用 MessagePort 接收目录并请求短期 access token。系统浏览器及 OpenAI 端点由适配器固定。

授权回调仍由 Main 的本机 listener 接收。后续 OpenAI 请求使用 Desktop 默认 Session 已应用的网络策略，禁用会话 Cookie、自定义协议处理和 HTTP 重定向。

[产品规格](../../../../docs/fork/chatgpt-plan.md)
