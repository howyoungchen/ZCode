# Web 平台适配

`createWebPlatform` 是普通 Web 和手机远控共用的 IPlatformService 实现。平台代理路由获准的业务操作，文件保存发生在当前浏览器。遥测调用在浏览器内结束处理。

- `saveFile` 接收原始 ArrayBuffer 或 URL 读取结果，最多 50 MiB，允许空文件。
- URL 内容按流读取并检查实际字节数；异常停止读取。只接受 HTTP、HTTPS、data、blob 来源。
- 下载文件名清理路径和非法字符；触发后移除临时链接并回收 Blob URL。
- success 只表示交付给浏览器下载，不能视为用户已确认或文件已落盘。取消下载无法被页面可靠观察。
- `showPrintDialog(signal)` 使用本机浏览器的打印对话框，允许把准备好的打印版另存为 PDF；等待 `afterprint` 或调用方取消后释放打印版，不询问远端桌面，也不返回保存成功回执。
- 此模块不持有工作区、任务、session 或 stream 状态；现有远控连接、事件和 owner 语义保持不变。
- 官方社区与云端反馈在 Web 平台读取帮助配置或打开页面前按发行能力校验。
