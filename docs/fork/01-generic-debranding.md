# 通用 Provider 与首次引导

## 背景与目标

通用版允许独立使用 OpenAI 兼容或 Anthropic 兼容 API。首次打开且没有可用模型时，引导用户添加供应商或直接进入模型设置。已有可用模型时，应用继续恢复工作区，即使旧设置没有 `providerFamilyDomain`。

## 状态与事件

```mermaid
flowchart LR
    Registry[Model Provider Registry] -->|可用模型视图| Gate[启动守卫]
    Gate -->|已有模型| Workspace[工作区]
    Gate -->|缺少模型| Welcome[首次引导]
    Welcome -->|保存| Registry
    Welcome -->|打开设置| Settings[模型供应商设置]
    Settings -->|配置与启用| Registry
```

- Provider Registry 管理 `providerId`、协议、凭据引用、端点、模型与启用状态。引导表单和设置页通过既有 API 保存自定义供应商。
- 用户可手填名称、HTTP(S) Base URL、密钥和模型 ID。首次引导在一次 Provider Registry 写入中保存供应商和启用的首个模型。凭据继续走 Provider 存储与现有验证规则。
- 模型设置的模板选择保留自定义和第三方 API 入口。官方模板组随账号体系关闭，现有手动配置继续从 Registry 加载。
- `Root` 的启动状态只在 Registry 完成读取时决定引导。用户直接打开模型设置时，暂停首次工作区恢复，避免启动时的工作区激活覆盖设置。退出设置后按当前模型可用性进入工作区或回到引导。已有家庭设置和协议字段继续可读。
- 职业问卷按需从设置打开，首次添加模型和进入设置使用各自的页面入口。
- 通用版关闭 OAuth 恢复、过期重登、账号家族迁移。独立 Web 直连已有 Host 连接与 Provider 配置方式继续使用原服务。

## 挂钩和配置

| 调用点                                                                                                                | 行为                                                                                   |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `Root.tsx`、`useRootOAuthEffects.ts`、`useProviderAvailabilityLoginEntryGuard.ts`、`providerFamilyDomainMigration.ts` | 账号策略与 Registry 工作区准入                                                         |
| `WelcomeScreen.tsx`、`LoginApiKeyForm.tsx`、`ModelProviderSection.tsx`                                                | 通用引导、沿用自定义 Provider 编辑器和 Registry 写入                                   |
| 根商业 Providers、侧栏、设置与对话工具栏                                                                              | 隐藏账号、套餐、邀请、营销、分享、高速卡、错峰任务和云端工单入口                       |
| `dynamic-workflow-feature.ts`、Host、UI availability loader                                                           | 既有动态工作流设置与通用版本地默认值，配置来源见 [本地策略](05-remove-restrictions.md) |

本地用量统计与模型协议保持可用。用户创建的兼容供应商不受官方家族或模型名称匹配的影响。官方账号类连接、套餐 CTA、分享导入深链在各自的入口应用发行策略。

## 验证

- GF-01 用全新数据目录打开欢迎页，分别覆盖 OpenAI 兼容和 Anthropic 兼容配置与进入设置。保存后在工作区选中相应模型，用回环兼容服务验证首个请求。`auth-config/login/manual-review/pending/generic-fork-welcome.test.ts` 验证无账号时的引导与配置落盘。
- GF-02 重启含自定义配置但无账号和家族域的实例。检查欢迎页跳过，以及侧栏、设置搜索与导航、会话头部、对话配额和任务菜单。
- 使用无云服务的用户数据启动，检查工作流模式切换、`/workflow` 入口，以及定时自动化保留。
