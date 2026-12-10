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
- 「设置 → 模型供应商 → 添加供应商」使用同一列表展示自定义供应商、第三方 API 模板和本机可用的 [ChatGPT 套餐](chatgpt-plan.md)。通用版关闭账号家族入口时，API Key 模板仍可用。
- 「添加供应商」右侧的「从配置导入供应商」支持 [单供应商 YAML](09-import-provider-yaml.md)。同名个人供应商在保留身份和排序的情况下整份替换。
- `Root` 的启动状态只在 Registry 完成读取时决定引导。用户直接打开模型设置时，暂停首次工作区恢复，避免启动时的工作区激活覆盖设置。退出设置后按当前模型可用性进入工作区或回到引导。已有家庭设置和协议字段继续可读。
- 职业问卷按需从设置打开，首次添加模型和进入设置使用各自的页面入口。
- 通用版关闭官方 OAuth 恢复、过期重登、账号家族迁移、独立 CLI `zcode login` 和自动账号装配。独立 Web 直连已有 Host 连接与 Provider 配置方式继续使用原服务。
- 模型供应商设置的刷新始终更新 Provider Registry。官方账号或套餐关闭时，刷新不读取其资料、购买状态或权益。目录加载完成且没有可选供应商时，详情显示空态，顶部可添加供应商。删除最后一个供应商后回到同一空态。已连接的 ChatGPT 套餐属于同一份导航，只有套餐时直接打开管理。

## 远程工作区的模型来源

通用版连接 SSH、WSL、Docker 或 Server 工作区时，以本机保存的供应商、模型及默认选择作为远程执行镜像的配置来源。手工 API Key 创建的供应商包含用户显式配置的 GLM 模板实例。ChatGPT 套餐继续限于本机。

通用版的官方账号和套餐能力均关闭。首次同步和后续整份下发只读取本机 Personal 配置，发送空的官方账号设置与凭据组。目标服务按既有同步协议替换此前同步的官方账号状态，并用自己的 Registry 校验模型与档位。个人配置可用时，按钮、菜单和首发沿用 Registry 中可用的本机配置。个人配置为空时，远程工作区仍可打开，输入框等待配置模型。历史选择的有效性由目标 Registry 按既有规则解析。

```text
本机 Personal 配置 ── Window Host 同步空账号组与 Personal 层
                     ── Source Server 替换执行镜像并刷新 Registry
                     ── 首次连接就绪 ── Composer 默认值、候选与执行校验
```

验收覆盖本机与目标仍有旧 BigModel 登录态、仅有一个手工模型的首连，以及旧账号密文损坏和 Personal 配置真正读取失败的区别。同步协议和事务边界见 [远程 Provider Provisioning](../remote/provider-provisioning.md)。

## GLM 的 API Key 接入

「添加供应商」提供 BigModel（国内）和 Z.ai（国际）的 Coding Plan 与普通 API 模板。选择模板后填入对应平台和产品的 API Key 并保存。模板沿用目录中的模型与获取 Key 的入口。

| 选项                 | 模板 ID                 | 默认 Base URL                            |
| -------------------- | ----------------------- | ---------------------------------------- |
| BigModel Coding Plan | `bigmodel-api`          | `https://open.bigmodel.cn/api/anthropic` |
| Z.ai Coding Plan     | `zai-api`               | `https://api.z.ai/api/anthropic`         |
| BigModel API         | `bigmodel-standard-api` | `https://open.bigmodel.cn/api/paas/v4`   |
| Z.ai API             | `zai-standard-api`      | `https://api.z.ai/api/paas/v4`           |

Coding Plan 模板使用 Anthropic Messages。适配器补齐 `/v1/messages`，用套餐 Key 做 Bearer 鉴权并直连配置的供应商。两家还提供 `/api/coding/paas/v4` 的套餐专用 Chat Completions 接口。[BigModel 套餐接入](https://docs.bigmodel.cn/cn/coding-plan/tool/claude) · [Z.ai 套餐接入](https://docs.z.ai/devpack/tool/claude) · [BigModel 套餐端点](https://docs.bigmodel.cn/cn/coding-plan/latest-model) · [Z.ai 套餐端点](https://docs.z.ai/devpack/latest-model)

四个手动 Key 模板均优先提供并启用 `GLM-5.4`。推荐上下文为 500000 token，输出上限为 128000 token，思考档位为 `low`、`high`、`max`。协议适配器组装相应字段。推荐规则绑定模板身份，手填同名模型及其他聚合供应商沿用自身配置。模板实例从内置目录继承推荐，个人显式配置优先。官方个人、团队和 Start Plan 账号目录隔离。

普通 API 模板使用标准 Key 做 Bearer 鉴权，发送到各自的 `/api/paas/v4/chat/completions`。[BigModel 对话补全](https://docs.bigmodel.cn/api-reference/模型-api/对话补全) · [Z.ai Chat Completion](https://docs.z.ai/api-reference/llm/chat-completion)

设置页只持有当前页面和编辑草稿。选择模板调用现有 `createPersonalProvider`，Host 从 Built-in 目录解析模板并创建独立 Personal Provider，保存密钥继续使用现有配置写入。桌面、Web 和手机宽度复用同一个选择器。手动 Key 接入与 GLM 账号授权、套餐权益查询各自独立。

```text
模板选项 → Host 创建 Personal Provider → Registry 发布新供应商 → 进入详情
Key 草稿 → 保存供应商 → Host 写入 Personal 配置 → Registry 更新可用模型
```

## 腾讯 TokenHub 与 Google

广州和新加坡 TokenHub 模板沿用各自站点的 API Key。`hy3-preview` 维持启用，上游下架的 `hy4-preview` 从模板移除。其他新增聚合成员及 GLM 别名默认关闭。用户可按所在站点和订阅权限开启。

Google Gemini 与 OpenCode Google 模板通过普通供应商设置配置 `google-generative-ai` 或 `google-interactions`。YAML 使用单独的三协议白名单。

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
- GF-01 在 Linux Electron 中验证无账号状态下的四种 GLM 模板可见性、协议和 Key 保存。浏览器用例 GLM-API-01 在 390px 中文浅色和 1200px 英文深色分别选择四个模板，核对各自的创建请求和详情端点。
- 检查正式与测试目录的四个手动模板、GLM-5.4 三档、自定义同名模型的规则隔离，以及 TokenHub 两站新增成员的默认状态。
- CLI 离线回归核对 BigModel 与 Z.ai 手动套餐的最终 URL 和请求鉴权，以实际适配器的请求结果为准。
- GF-02 重启含自定义配置但无账号和家族域的实例。检查欢迎页跳过，以及侧栏、设置搜索与导航、会话头部、对话配额和任务菜单。
- 使用无云服务的用户数据启动，检查工作流模式切换、`/workflow` 入口，以及定时自动化保留。

## 首次配置与发行入口补充

- 引导打开设置时以 tab 状态控制工作区恢复。返回、快捷键关闭或其他 tab 关闭路径收口于同一启动守卫，模型仍不可用时回到引导。无效 URL 由应用表单显示本地化错误。
- 禁用云反馈时 QuickPick 不注册反馈，桌面命令与 Web 平台也拒绝打开反馈。社区随官方账号策略门控。独立 Web 的帮助按钮随可用菜单项显示，桌面仍有本地诊断和关于。关闭手机远控时，设置搜索同时隐藏手机推送，桌面命令不拉取手机日志。
- 欢迎页的 API Key 表单通过按钮和回车执行同一校验。供应商名、Base URL、Key 和模型 ID 缺失时阻止保存。移动端输入沿用表单的安全字号，URL、Key 和模型 ID 用等宽字体。
- 未开启官方套餐时，旧用量页面意图打开应用用量，支付回调不处理。未开启自动职业引导时，启动不请求职业状态或历史作答。用户从设置打开问卷后读取历史作答，预填不得覆盖用户已做出的选择。
- 独立 CLI 与桌面 Host 在关闭远端灰度时使用随包的内置 Provider 配置。
- 通用版侧栏底部的更多与设置使用方形图标按钮。会话用量弹出层支持键盘和触屏切换，单位随界面语言显示。简体中文的计数和输出速率分别使用 `个 token` 和 `token/秒`，例如 `1,234 个 token` 和 `56 token/秒`。只有已知的非负耗时才参与速率计算，完全缺失时使用空值。
- 通用版的手动 API Key 型 Provider（含普通 GLM Key）直接使用 Registry 中配置的端点。路由适配器不改写这些请求。
- 推荐卡片使用随包图片或本地 Lucide 图标。实际候选池来自 `featureSuggestedPrompts.ts` 与 Client Scenes，旧办公推荐表已退出运行时。闲时任务关闭时，在生成推荐候选池前丢弃依赖闲时任务的本地条目和带 `NAVIGATE:AUTOMATIONS:OFFPEAK` 的远端条目。普通定时任务与其他推荐沿用同一目录与轮换规则。

## UI 模块边界

- `fork-edition` 导出只读 `ForkFeatures` 发行契约。启动层根据能力选择账号及远控入口，侧栏一次计算账号动作与显示模型，设置在用量页入口选择可用标签，会话的高速、套餐和分享能力在各自请求与挂载入口收口。
- `fork-ui` 提供新手配置表单、ChatGPT 套餐设置和会话统计入口。共享的 Registry、ChatGPT Main 服务和 CLI SQLite 仍持有各自持久状态。抽离组件只移动展示、调用和局部交互状态。
