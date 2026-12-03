# 提示词设置界面

「Agent 能力」第一项「提示词」打开系统提示词、用户消息前缀和后缀的编辑器。系统正文回显本机 CLI 的默认固定提示词或已保存的内容。行为、存储和会话边界见[提示词设置规格](../fork/03-prompts-editor.md)。

- 设置页提供标题和作用域说明。三个编辑框使用 `SettingsFormTextarea`，按顺序铺在内容区。使用 `SettingsFormActions` 提供保存、取消与恢复默认。
- 读取期间禁用编辑，读取失败提供重试。草稿有变化且通过字节限制后启用保存，`Ctrl/Cmd+S` 与按钮等价。保存成功提示新会话生效。
- 切换设置分区保留未保存草稿。外部文件修改优先，同一服务内的旧读取和旧连接的回包通过不同的标记失效。
- 手机和 Web 显示桌面指引。当前工作区的选择不参与本机偏好的读写。

界面 E2E 使用 `packages/desktop/test/e2e/settings/agent/settings-personalization.test.ts`。
