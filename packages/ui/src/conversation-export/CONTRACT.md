# 对话本地导出

`ConversationExportMenuItems` 只发出带作用域的用户意图。`useConversationExport` 仅在匹配的活动时间线消费，投影和历史加载归原 projection store，文件与打印归 `IPlatformService`。不创建会话、不调用发布服务，不存储对话副本。窗口一次只处理一个导出，作用域或日志代际失效时不能读取新会话。

菜单 → 活动时间线 → 补齐历史 → 提交展示投影 → Markdown 文本或 PDF 打印版 → 本地保存。规则及验收见 [对话导出](../../../../docs/fork/11-conversation-export.md)。
