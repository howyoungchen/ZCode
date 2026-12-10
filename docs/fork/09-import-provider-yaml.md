# 从配置导入供应商

## 入口和反馈

「设置 → 模型供应商」顶部的「从配置导入供应商」位于「添加供应商」右侧。两者间距为 `gap-2`，导入使用带文件上传图标的次级按钮。手机窄屏将描述与操作组分行。空间不足时刷新另起一行，添加和导入并排显示完整文案。

文件选择器接受 `.yaml` 或 `.yml`，每次选择一个文件。客户端检查扩展名与文件体积，通过 `File.text()` 读取并在处理结束时清空文件输入。取消选择保留当前页面。读取和提交期间按钮显示进行中并防止重复提交。

成功时提交服务返回的最新设置视图，关闭模板选择页并选中目标供应商。新建显示「供应商导入成功」，覆盖显示「已覆盖同名供应商」。失败时保留导航、模板页和已保存配置，显示对应的错误提示。RPC 错误和 UI 日志只允许固定错误分类，禁止包含文件内容、凭据、原始解析器错误和 Schema 错误。

## 文件格式

文件上限为 1 MiB（1,048,576 字节）。内容须为一个 YAML 文档，根节点须为供应商映射。空内容、多个文档、根数组、`providers` 集合、重复 YAML 键、别名引用和不受支持的标签均拒绝。首行可以使用单文档起始标记 `---`。

```yaml
name: OpenAI Custom
enabled: true
api:
  type: openai-chat-completions
  baseUrl: https://api.openai.com/v1
  headers:
    X-Custom-Header: example-value
apiKeyManagementUrl: https://platform.openai.com/api-keys
models:
  - gpt-4o
  - id: gpt-4.1
    useRecommendedConfig: false
    properties:
      contextWindow: 128000
      inputFormat:
        supportsImage: true
    optionSpecs:
      maxOutputTokens:
        max: 16384
```

| 字段                  | 校验与含义                                                                                                                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                | 必填字符串，去除首尾空白后须非空。保存为 `providerName`。                                                                                                                                                |
| `enabled`             | 可选布尔值，默认 `true`。                                                                                                                                                                                |
| `api`                 | 必填对象。`type` 为 `openai-chat-completions`、`openai-responses` 或 `anthropic-messages`。`baseUrl` 只接受无内嵌用户名和密码的 HTTP(S) URL。可选的 `headers` 必须使用有效的 HTTP 字段名和字符串字段值。 |
| `apiKey`              | 可选字符串，去除首尾空白后保存到 `api-key` 类型的 access。省略时不保留原 Key。                                                                                                                           |
| `apiKeyManagementUrl` | 可选合法 URL，保存于同一个 access。                                                                                                                                                                      |
| `models`              | 可选数组，省略等同空数组。顺序即模型顺序。                                                                                                                                                               |

对象使用严格校验。模型可写为字符串 ID 或带 `id`、`enabled`、`useRecommendedConfig`、`properties`、`optionSpecs` 的对象。模型 ID 去除首尾空白后须非空，按去除空白后的原大小写去重。模型 `enabled` 默认为 `true`。

- 字符串简写和未提供 `properties`、`optionSpecs` 的对象默认跟随推荐。对象提供这些字段且省略 `useRecommendedConfig` 时，按 `modelConfigDataSchema` 保存稀疏覆盖，未指定项继续跟随推荐。显式 `true` 也使用此规则。
- 显式 `false` 固定 `manualModelConfigSchema` 定义的可编辑字段。Provider 用导入的 API 类型和端点解析 Built-in 推荐规则，将文件提供的可编辑值叠加到推荐值，再保存完整的手动配置。系统字段继续由推荐规则提供。显式手动配置包含系统字段或合成结果缺少手动必填项时拒绝整份导入。

Google 原生 `google-generative-ai` 与 `google-interactions` 通过常规模型设置及模板配置。导入读取固定的三协议白名单，拒绝 Google 类型后保持现有配置。

## 所有权和事务

UI 只有文件选择、进行中状态和导航选择。Desktop、Web 和手机 Web 使用当前设置 Environment 的 `IProviderSettingsService.importPersonalProviderFromYaml`。Services 中的 `provider-config-import` 模块负责纯解析和内容校验，复用 `@zcode/provider` 与 `@zcode/shared/model-config` 的 Schema。Provider 通过现有 Personal Repository 管理身份、顺序、访问配置和模型规则。

- Provider 在一次 `#updatePersonal` 中按 `providerName.trim().toLocaleLowerCase()` 查找。Built-in、`account:*`、非 `standard-personal` 供应商以及已发布的固定账号供应商的同名冲突优先拒绝。历史数据存在多个同名个人供应商时报告歧义。
- 唯一同名个人供应商保留 `providerId` 和 `providerOrder` 的原始位置。新规则清除旧 `templateId`、旧配置及该 ID 下全部旧精确模型规则。新供应商使用 `standard-personal` 并追加到 `providerOrder` 末尾。
- 事务沿用 Personal Repository 的锁和原子写入。`defaultModelSelection` 由共享更新边界保留。解析或校验失败时没有导入写入。同一名称的并发导入按锁内读取的最新状态决定新建或覆盖。
- Registry 刷新后，Facade 返回 `{ providerId, overwritten, view }`。读取 Hook 使用现有 Environment 和视图 revision 守卫提交视图，导航等目标出现在最新列表后再完成选择。这是设置命令，沿用已有 RPC 与视图发布路径。
- 设置编辑器保存供应商草稿时提交草稿所用的 Settings View revision。Facade 在现有写入队列中校验该版本，Personal Repository 在锁内复核 Personal 快照版本。导入先提交时，基于旧快照的保存被拒绝。保存先提交时，同名导入整份替换它的结果。未编辑的 Base URL 保留原样，尾部 `/` 不触发保存。
- 新快照更新了草稿所依据的字段时，设置编辑器以新快照为准。当前编辑器自己的保存确认后，继续保留用户在等待期间输入的更新内容。

```mermaid
sequenceDiagram
    actor User as 用户
    participant UI as 设置页和读取 Hook
    participant Service as Provider Settings RPC
    participant Facade as Provider Settings Facade
    participant Config as Provider Config Service
    participant Repo as Personal Repository
    participant Registry as Provider Registry
    User->>UI: 选择一个 YAML 文件
    UI->>Service: importPersonalProviderFromYaml(text)
    Service->>Service: 校验文档、大小和 Schema
    alt 文件合法
        Service->>Facade: importPersonalProvider(input)
        Facade->>Config: 导入供应商
        Config->>Repo: 一次锁内更新
        Repo->>Config: 提供当前 Personal 快照
        Config->>Config: 检查同名和保护边界、合成模型规则
        alt 领域校验通过
            Config->>Repo: 提交完整 Provider、顺序和模型规则
            Repo-->>Config: 提交完成
            Config-->>Facade: providerId 和 overwritten
            Facade->>Registry: 刷新设置视图
            Registry-->>Facade: 最新 Registry 快照
            Facade-->>Service: 导入结果和最新 ProviderSettingsView
            Service-->>UI: 导入结果和视图
            UI-->>User: 选中供应商并显示成功提示
        else 领域校验失败
            Config-->>UI: 固定错误分类
        end
    else 文件校验失败
        Service-->>UI: 固定错误分类
    end
    UI->>UI: 清空文件输入
    opt 旧编辑器提交了导入前的草稿
        UI->>Service: savePersonalProviderOverlay(..., basedOnRevision)
        Service->>Facade: 在供应商写入队列中校验 Registry revision
        alt Registry 已发布导入结果
            Facade-->>UI: 拒绝过期保存
        else 导入已落盘，Registry 尚未发布
            Facade->>Config: 提交 Overlay 与当前快照版本
            Config->>Repo: 锁内复核 Personal 版本
            Repo-->>Config: 锁内版本与旧快照不符
            Config-->>UI: 拒绝过期保存
        end
    end
```

## 验收场景

桌面候选用例见 [provider-import-yaml.test.ts](../../packages/desktop/test/e2e/settings/providers/manual-review/pending/provider-import-yaml.test.ts)。用例使用隔离配置和合成凭据，零模型请求。

2026-12-05 的隔离桌面回放 `desktop-e2e-20261205-090818-894` 通过 PI01–PI04。PI04 在 Chromium 中启用窄屏 Web 样式，并由实际按钮点击触发模拟文件选择。

| 用例 | 准备与操作                                                                                                       | 验收                                                                                                      |
| ---- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| PI01 | 打开模板页，通过工具栏导入合法 YAML，包含简写、覆盖和手动模型。                                                  | 新供应商追加到末尾并自动选中，模板页关闭，端点、协议、模型及顺序与文件一致。                              |
| PI02 | 打开原 Base URL 以 `/` 结尾的同名供应商，导入带大小写和空白变体的 YAML，再尝试用导入前的视图保存。               | 只覆盖一个供应商，保留 ID、顺序和默认模型选择，清除模板与旧模型规则。导入端点与密钥保留，旧草稿保存失败。 |
| PI03 | 分别导入多个文档、多供应商结构、非法 YAML 或字段、不受支持的 URL、无效 HTTP 请求头、重复模型和内置账号重名配置。 | 显示对应错误，原配置与选择保持一致，文件输入复位。                                                        |
| PI04 | 在 390px 视口启用 `compact-web`，点击添加，再通过导入按钮选择 YAML 文件。                                        | 两个按钮的文字完整显示，添加在左、导入在右，工具栏没有横向溢出。文件经所选入口成功导入，文件输入复位。    |
