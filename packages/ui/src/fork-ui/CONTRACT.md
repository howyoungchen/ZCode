# 通用版界面入口

- `GenericApiKeyForm` 持有配置表单草稿，通过 `@zcode/provider` 的公开校验检查 HTTP(S) Base URL。保存交由已有 Model Provider Registry，提交结束后通知调用方刷新可用模型。
- `useChatGptPlanSettings` 在供应商设置层挂载一次。订阅先于读取，最新 Main 广播覆盖并行回执。连接详情和首次确认弹窗读取同一投影。平台端口切换或设置卸载会释放订阅与本地操作状态。
- `ChatGptPlanConnection` 的默认模型与思考强度只投影调用方传入的本机 Host `ModelSelectionView`，不在组件内保留已提交副本。主动换模型时复用 `completeNewModelSelection` 初始化档位，手动换档保留用户选择。保存通过 `onSaveDefaultModelSelection` 提交完整 `ModelSelection`，保存中禁用控件，失败保留权威选择并显示错误，成功后由调用方提交返回的 View。
- `LocalLlmRelayToggle` 在桌面供应商卡片读写本机 base Host 的 `localLlmRelayProviders`。控件由设置服务的已提交快照控制，保存时提交当前供应商的键。
- `ConversationUsageIcons` 持有当前展开的统计卡片，仅在打开时通过既有会话查询读取 SQLite 投影。浮层关闭、触摸和键盘都更新同一个展开值。
- `shouldShowDesktopUpdateEntry` 根据 `fork-edition` 与 Desktop 产品形态决定更新入口可见性。更新状态仍由 Main 提供，界面只投影标签与操作。
