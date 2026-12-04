# 桌面 ChatGPT 套餐

Desktop Main 串行处理本机连接与凭据交换。只向可信应用窗口发送展示状态。Host 使用 Main 转交的专用 MessagePort 接收目录并请求短期 access token。系统浏览器及 OpenAI 端点由适配器固定。

授权回调仍由 Main 的本机 listener 接收。后续 OpenAI 请求使用 Desktop 默认 Session 已应用的网络策略，禁用会话 Cookie、自定义协议处理和 HTTP 重定向。

[产品规格](../../../../docs/fork/chatgpt-plan.md)

凭据文件读写与后台重置共用文件锁。Main 串行续期和刷新目录，读到已授权的空目录时安排一次启动重试。浏览器回调先交付结果页，再结算授权。Host attachment 持有可幂等释放的订阅，单次投递失败不影响其他消费端。

推理认证失败时，Main 只轮换仍匹配拒绝指纹的短期 token。连接或模型引用过期属于单次请求的拒绝，存储代次变化进入可恢复错误。
