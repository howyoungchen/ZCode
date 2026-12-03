/** 控件只发送一条用户意图，Host 在设置锁内更新当前清单。 */
export type BuiltinToolPreference = { name: string; enabled: boolean } | { reset: true };
