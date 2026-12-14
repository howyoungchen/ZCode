# ChatGPT 套餐登录

ZCode 通用版的桌面用户可在 **设置 → 模型供应商 → 添加供应商 → ChatGPT 套餐** 连接账号。它和 OpenAI API Key、GLM 等选项共用供应商列表。首次启动也可通过欢迎页打开模型设置。有本机授权能力的平台才显示这一选项。

打开选项后，在设置详情区连接或管理账号。返回可回到添加列表，重新打开时从 Desktop Main 读取当前连接。连接前显示简短的隐私说明、条款入口和授权按钮。连接后显示账号、模型目录、刷新、用量和断开操作。

## 授权与隐私

- 采用 OpenAI 为免费本地开源应用提供的 Sign in with ChatGPT 动态注册。使用 ZCode 的应用名和本机生成的稳定 host ID。系统浏览器完成用户授权，回调绑定 `127.0.0.1`，每次使用独立 `state`、`nonce` 和 S256 PKCE。
- 浏览器授权完成并回到 ZCode 后，Desktop Main 的换证、公钥、模型目录、续期和撤销请求统一使用「设置 → 网络」的代理、例外和 CA 策略。代理留空时直连。这些请求跳过应用的自定义协议处理，不附带会话 Cookie，不跟随 HTTP 重定向。
- 本机保存 OpenAI 签发的 client ID，验证 ID token 签名、签发方、受众、有效期、nonce 和返登账号。以 token 响应返回的 `chatgpt.tokens.use.direct` 为模型调用准入。身份验证和使用套餐是两项权限。
- 授权按钮前展示本功能的隐私通知，说明账号信息与凭据的本机用途，以及选用套餐模型后发送至 OpenAI 的对话、附件与工具结果。只在桌面进程使用本机受保护存储保存注册和 token。退出在本机立即停止发放凭据，尝试撤销续期授权并清除本机 token。撤销结果未知时，提供 ChatGPT 连接管理入口。
- 登录按钮使用 OpenAI 发布的 ChatGPT 标志。首次获得套餐权限时，在模型供应商设置显示一次紧凑的确认弹窗，说明符合条件的 ZCode 请求将使用其套餐，提供用量管理与关闭入口。桌面宽度上限为 `28rem`，窄窗口保留两侧留白。确认记录由 Desktop Main 本机保存，退出和返登时保留。
- 首版每次连接一个账号和工作区。已注册连接可重新授权，退出后可主动更换账号。保留已退出连接的注册以便返登。换账号须重新授权，旧模型引用与新账号分开。
- 桌面本机对话中，用户主动提交的本轮输入与其直接发起的子任务、上下文压缩和标题请求可以使用套餐。授权只来自本机受信 Renderer 的命令及其当前执行链。未确认归属的冷恢复输入需在桌面手动发送。当模型设置中为 ChatGPT 套餐开启「远程会话经本机发送请求」（通用版默认开启）时，经桌面 `/ws/host` 连接的远程工作区也可使用套餐：远端仅在内存中投影模型目录，所有推理请求通过既有桌面反向通道转发回本机 Desktop 注入短期 token 并发往 OpenAI，OAuth 凭据始终不离开本机。Web、手机远控、定时任务、Bot 和扩展代发仍没有套餐调用权限。普通 API 继续使用各自配置和计费路径。详见 [SSH 本地推送与 LLM 本机转发](10-ssh-local-push-and-local-llm-relay.md)。

[OpenAI 本地接入文档](https://developers.openai.com/siwc/token-sharing-open-source) · [Sign in with ChatGPT 条款](https://openai.com/policies/sign-in-with-chatgpt-terms/)

## 模型发现与调用

- adapter 在业务错误探测前补齐 SSE 媒体类型。首个有效内容帧到达即记录首字时间，小响应也按帧交付。终态校验在业务错误分类后运行。需要 JSON 结果的内部调用也消费这条流，取消时停止消费。
- 模型目录返回 401 后按同一连接强制续期一次，再读取目录。仅在明确的终止性续期错误、续期丢失权限或新 token 仍被拒绝时结束本机授权。临时失败保留现有注册与授权。启动读取已授权但目录为空的连接时，再尝试一次发现。
- 推理在输出前收到 HTTP 401，当前逻辑请求从本机凭据所有者重新取一次 token。通过短期 token 指纹区分被拒绝的一代和已轮换的一代。Main 仅在被拒绝的一代仍为当前 token 时强制续期。第二次 401 正常失败，已开始交付内容的流不重发。
- SSH、WSL 与 Docker 的受信桌面输入使用当前 `/ws/host` 连接的内存许可。远端 CLI 获得非秘密鉴权占位值并经过回环桥接。Desktop Host 在本机调用 Main 完成鉴权和单次 401 处理，远端 CLI 收到第二次 401 时直接报告失败。开关关闭时撤下远端目录，仍可在桌面本地选用套餐。
- Main 使用凭据文件锁及恢复代次与后台凭据重置协调。重置后的空记录视为首次加载，失败读取可重试且禁止用新身份覆盖旧记录。回调先把结果页交给浏览器，再结算授权。目录状态逐 Host 和窗口投递，生命周期结束时解除订阅。

- 用获授权的 token 在 `GET https://api.openai.com/v1/models` 获取当前账号目录。保留 `visibility: list` 的条目及服务端排序，以 `display_name` 展示，`slug` 用于调用。连接完成后发布模型，设置页可主动刷新。显示目录与通过某次推理请求的权限是两个事实。
- 账号投影进入现有 Provider Registry 和本地 Agent，模型身份绑定本机连接。模型展示、切换时读取的目录均采用同一本机可见范围，选中和推理以 `slug` 关联。以既有模型规则估计会话预算，未知模型使用保守预算并遵循服务端推理默认值。模型列表随退出或确定失效撤下。账号令牌不写入 Provider Config、设置导出、Task 记录和 Remote Provisioning。
- 订阅请求直达 `POST https://api.openai.com/v1/responses`。每个物理请求使用当下有效的短期 access token、`store: false`、`stream: true` 和完整所需历史，禁止端点重写和重定向。ZCode 在 developer 的 `additional_tools` 中提交本地函数工具，将原生 `web_search` 放在顶层 `tools`，消费到终止事件后确认响应状态。
- CLI 从当前受信本机输入把执行上下文传给直接派生的 Agent 以及网页提取和搜索请求。每次物理请求由 CLI 按这次调用的上下文向 Host 申请鉴权。缺少本机输入授权与账号失效分别报告。授权标记随当前执行链传递，保持内存作用域。远程附件和自动输入继续走各自的准入。
- 套餐模型的 WebSearch 能力表示 ZCode 可以构造并解析搜索请求。模型及账号的搜索权限由上游裁决，拒绝时返回对应错误。
- 同一个 Responses 流处理器兼容缺少 `Content-Type` 的事件流，仍须解析 SSE 帧并在流结束前收到有效的 `response.completed`。显式返回其它媒体类型时视为协议错误。
- 套餐调用前在模型选择器旁提供「管理用量」入口。宽度充足时显示套餐和入口文字。空间不足时入口随工具栏收为图标，保留提示和无障碍名称。入口通过平台能力打开 ChatGPT 用量页面，键盘可操作。额度限制提示用户前往 ChatGPT 管理用量，遇到撤销或续期终止错误提示重新连接。OpenAI 依据用户在 ChatGPT 中的设置和套餐规则决定配额与积分使用。登录、退出或服务错误均不得将请求转到 API Key 路径。
- 「可用模型」同时提供默认模型与默认思考强度设置。候选模型、展示名和可选档位只读取本机 Host `ModelSelectionView`，不从账号目录另造一份元数据；档位保留 Registry 原始顺序与 `default` 选项。模型与档位作为一条完整 `ModelSelection` 写入既有 `provider_config.json` 的 `defaultModelSelection`，不新增 ChatGPT 专属偏好或第二写入路径。设置后新的空草稿（无 Recent）与 Composer 切换到该 ChatGPT 套餐连接时采用该模型与档位；已有 Session、队列中的提交和正在执行的 turn 不被改写。模型被撤下或连接断开时该默认不可执行，按现有规则回落到其他可用 Provider；原注册返登后恢复。换用另一 ChatGPT 账号会得到新的连接 Provider ID，旧默认不会串到新账号。

[模型调用与列表](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) · [Responses 预览限制](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) · [界面指引](https://developers.openai.com/siwc/ui-ux-guidelines) · [官方登录按钮标志](https://developers.openai.com/assets/siwc/chatgpt-logo-white.svg)

## 状态所有者和接口

CLI 先核对内存会话或已落盘会话的模型，再交给 `CommandInbox` 准入。当前会话 record 按活跃队列项跟踪本机授权。自动出队继承该项仍有效的授权。消费、删除及关闭会话终止授权，冷恢复不重建授权。本机手动发送和恢复 Goal 使用当次可信命令的授权。手机沿用同一接受顺序生成可重放投影，套餐输入在 admission 与队列写入前被拒绝。

准入按命令实际执行的模型判定。显式使用 API Key 模型可离开既有套餐会话。新会话按首条输入、会话配置和工作区默认模型的实际选择检查。队列提升按该条目保存的选择检查。本机受信的 `/goal` 标题请求继承当次提交授权。旧模型引用与已退出连接的请求分别失败，账号页只显示连接自身的故障。凭据文件变更归为可恢复的存储错误。

桌面本机手动启动或恢复已保存工作流时，授权从当前受信命令传给该次运行的 actor。运行结束后释放该执行链。工作流日志、继续运行记录和自动恢复使用原有持久数据，恢复时只有新到的本机手动命令可以附带套餐授权。

```mermaid
sequenceDiagram
    participant Host as 本机 Window Host
    participant CLI as CLI 准入与工作流运行
    participant Main as Desktop Main
    Host->>CLI: 手动启动或恢复并附本机授权
    CLI->>CLI: 只向本次 actor 的执行上下文传递授权
    CLI->>Host: 请求当前模型的短期凭据
    Host->>Main: 校验连接和模型并取 token
    Main-->>CLI: 经本机 Host 返回短期 token
    CLI->>Main: 输出前的 401 经 Host 上报拒绝的 token 指纹
    Main-->>CLI: 经本机 Host 返回新一代 token
```

| 用户入口                  | 状态与校验                                                           | 命令                   | 所有者                                                                      |
| ------------------------- | -------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------- |
| 添加供应商 → ChatGPT 套餐 | 设置页持有页面选择。详情订阅登录阶段、授权结果、账号、模型目录和错误 | 登录、取消、刷新、退出 | Desktop Main 管理浏览器回调、本机保护记录和单次刷新。在途操作与退出串行协调 |
| 本机对话模型选择器        | 复用 Provider Registry 的模型候选和当前选择                          | 现有模型选择与对话提交 | Host 只投影目录。CLI 只对当前受信输入发起请求级鉴权，并复用现有模型 Adapter |
| 手机及远端                | 通过现有附件与执行目标校验，订阅凭据仅有本机私有传输路径             | 现有附加、读取与提交   | SSH/WSL/Docker 与 Web Server 继续从各自环境读取模型事实                     |

```mermaid
sequenceDiagram
    participant U as 桌面设置或对话
    participant M as Desktop Main
    participant O as OpenAI
    participant H as 本机 Window Host
    participant C as 本机 CLI
    U->>M: 从添加供应商打开详情，查看说明后连接
    M->>O: 系统浏览器授权、loopback 回调、验证并交换
    M->>O: 读取当前账号模型目录
    M->>H: 发布模型目录与连接身份
    H->>C: 同步 Registry 账号投影
    U->>H: 本机主动提交
    H->>C: 标记本次受信命令
    C->>H: 仅为当前模型请求读取鉴权
    H->>M: 验证连接、模型及当前本机调用
    M-->>C: 经 Host 内部回传短期 access token
    C->>O: 流式 Responses
    U->>M: 退出并撤销
    M->>H: 清除连接目录并停止发放 token
```

## 影响与验收边界

- **必须检查** `ModelProviderSection` 的本机设置入口、`ProviderRegistryService` 的账号投影、`createWorkspaceZCodeApp` 的反向鉴权以及 `AiSdkModelAdapter` 的 Responses 执行。设置页展示和对话执行只投影单一连接。现有 Provider Registry 仍负责模型选择及运行时验证。
- **条件检查** Web 与桌面远控使用各自附件；Bot、定时任务和扩展可以使用普通 API。Task 继续保存模型引用，缺失的套餐连接由鉴权和选择校验处理。首次设置、模型目录、授权失败和常规 OpenAI API Key 各有独立验收。
- **代码证据** 语义图以 `ModelProviderSection`、`ProviderRegistryService` 和 `createProviderRuntimeHeadersPort` 为起点。本工作区没有 codegraph CLI 或索引，调用方依据当前源码逐级核对。

| 用例    | 设置与操作                                                                                                              | 预期                                                                                                                             | 证据                                                              |
| ------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| SIWC-01 | 进入模型供应商，从添加列表选择 ChatGPT 套餐并连接合成账号，回调带错误 state，随后带正确 state。配置测试 HTTPS 代理与 CA | 连接控件只在选中该项后出现。打开详情不启动浏览器。正确回调完成 PKCE 与签名检查，模型目录经设置页代理加载，仅公开条目进入模型选择 | 桌面 E2E，合成授权与 HTTPS 代理回放                               |
| SIWC-02 | 授权中取消、拒绝授权、连接完成后确认用量说明、离开设置后从添加列表重新进入并退出和返登                                  | 中止后仍可重试。无套餐 scope 时无模型。首次授权只提示一次。重新打开可读取连接，退出撤销续期授权并撤下模型，返登复用注册          | 桌面 E2E，合成授权                                                |
| SIWC-03 | 在对话选择账号目录模型并发送，校验函数工具续轮的请求体                                                                  | 请求仅发公开 Responses，使用本次授权，遵守流式协议；已有 API Provider 的请求格式不变                                             | Desktop E2E 通过已有 HTTPS 回放代理模拟上游，CLI 回归验证工具历史 |
| SIWC-04 | 从手机、远端、Bot、扩展和定时任务尝试调用同一模型，或读取已退出连接                                                     | 缺少本机输入授权时停止，未发出套餐推理。旧连接身份不能借用新登录                                                                 | CLI/Host 边界与桌面验收                                           |
| SIWC-05 | 模拟短期 token 过期、额度耗尽、撤销、缺少 Content-Type 的完整流和中断流                                                 | 续期按连接串行，替换旋转后的 refresh token。额度耗尽停止重试并显示管理入口。只把带有效完成事件的流视为成功                       | 合成协议验收，真实账号单独验收                                    |
| SIWC-06 | 受信本机输入发起 Agent、WebFetch 摘要和 WebSearch                                                                       | 子请求逐次取得授权，搜索结果返回可引用链接。缺少受信授权时在发出请求前停止                                                       | CLI 合成协议与工具回归                                            |
| SIWC-07 | 本机队列自动提升、本机恢复 Goal、远端向冷套餐会话提交                                                                   | 本机执行获得当前授权，冷恢复项需本机手动发送，远端请求无准入或队列写入                                                           | CLI 协议回归                                                      |
| SIWC-08 | 合成回调拒绝、目录 401 后旋转凭据、首次目录失败并重启                                                                   | 浏览器收到完整结果页，目录以新 token 重试，空目录重启后恢复                                                                      | 桌面合成回放                                                      |
| SIWC-09 | 连接后在「可用模型」选择另一模型与档位，重开设置并从 Composer 切到该 ChatGPT 套餐连接；随后断开并返登同账号             | 完整默认模型与档位持久化并在重开时保留；切到该连接时 Composer 采用该模型与档位；断开时回落，返登同连接恢复，换账号不沿用旧默认   | 桌面 E2E，合成授权与模型目录                                      |
| SIWC-10 | 普通 API 与套餐共存，桌面将套餐设为默认。Bot 未指定模型，新建定时任务或旧任务跟随 Host 默认                             | Bot 与定时任务选中可用的非套餐模型和档位。只有套餐时无候选，显式失效选择不改投其他模型。桌面切回套餐仍使用保存的模型和档位       | Bot 真实 Worker 回放、桌面表单与 Host 派发验收                    |
| SIWC-11 | 保存新默认时等待 Personal 文件锁，期间目录撤下目标模型或档位                                                            | 持锁校验拒绝保存，磁盘和设置页仍保留上一个有效默认                                                                               | 隔离 Personal 仓库与可切换的合成目录                              |

```mermaid
sequenceDiagram
    participant R as 本机 Renderer
    participant H as Window Host
    participant C as CLI 执行轮
    participant T as 子代理或工具
    R->>H: 本机提交消息
    H->>C: 标记受信命令
    C->>T: 传递本轮执行上下文
    T->>H: 申请本次模型请求鉴权
    H-->>T: 本机鉴权结果
    T-->>C: 工具结果或错误
```

## 供应商设置交互

有本机连接且授权的 ChatGPT 套餐显示在已配置供应商列表，可直接进入管理。未连接时从添加列表进入。首次状态读取显示加载态，连接、刷新与退出各自只接受一个在途操作，浏览器授权期间可取消。首次获准使用套餐的确认弹窗随供应商设置挂载，在该设置内切换详情不影响确认。

仅配置套餐时设置页默认选中套餐。由已配置列表进入管理时使用同一导航选中项，从添加列表打开时可返回模板。主动断开后可在详情重新连接。登录错误用状态提示展示，专用登录按钮使用随主题生效的品牌颜色。会话工具栏的计划管理操作随其他工具栏动作一起折叠。

验收用合成登录回放验证拒绝结果页、401 续期、从列表直接管理、切换视图时确认以及退出和返登。

模型供应商设置层挂载一个连接状态读者。订阅建立后发出 read，订阅事件优先于并行 read 或操作回执。切换平台端口时释放订阅并丢弃旧回执。连接详情与首次确认弹窗共享同一投影，弹窗独立于详情视图的挂载周期。

SIWC 回放先使用仅含损坏 JSON 的隔离 ChatGPT 套餐凭据文件，确认设置读取返回本地存储错误。原子替换为自动重置产生的空对象后，同一 Main 进程可以再次读取并开始授权。

### 默认模型与默认思考强度

默认选择的唯一所有者仍是 Local Host 的 Personal Provider Config（`defaultModelSelection`），
读取投影为 `ModelSelectionView.configuredDefaultSelection`，写入命令为
`IModelSelectionService.setDefault(selection)`。`ChatGptPlanConnection` 只渲染传入的本机 Host
`ModelSelectionView` 与保存回调，不持有第二份已提交默认值。保存中禁用模型与档位控件；
失败保留原值并显示错误，成功后以写入返回的权威 View 收敛，不等待广播事件。

```text
设置页点击默认模型/档位
  → ModelSelectionService.setDefault(完整 ModelSelection)
  → NodeModelSelectionConfigRepository.saveConfiguredDefault
  → Personal 仓库取得文件锁并读取最新配置
  → 同步校验当前 Host Registry（模型可见、档位受支持，失败时中止更新）
  → provider_config.json（唯一持久化 owner）
  → Provider Registry / ModelSelectionView 刷新
      ├─ 设置页：configuredDefaultSelection → 默认标记与档位选择
      ├─ 桌面新任务（无 Recent）：preferredSelection → 草稿模型与档位
      ├─ Composer 切到 ChatGPT 套餐：采用该显式默认模型与档位
      └─ Bot / 定时任务：先排除 ChatGPT 套餐，再解析候选、首选和显式选择
```

主动更换默认模型时由 `completeNewModelSelection` 补齐初始档位。用户另选档位后按原值保存。
Bot 和定时任务通过 `getView({ selection, excludeChatGptPlan: true })` 读取目标 Host 的同一份
Registry 投影。此参数只缩小选择范围，不授予推理权限。无显式选择时按该范围内的有效默认或
Registry 顺序推荐，若无候选则阻止提交。显式失效的选择保留原意图，已固定的派发重试沿用原选择。
所有入口共享持久化的默认值，读取受限视图不写回配置。

写入前按当前 Host Registry 校验，拒绝不存在的模型或不支持的档位；失效或并发旧目录不会写入
无效默认。若模型从目录撤下、套餐断开或账号切换，`configuredDefaultSelection` 缺席，
`preferredSelection` 按既有 Registry 顺序回落，不自动改写持久化的旧默认；同一连接返登且模型
恢复时默认重新生效。

## v4.2 队列提升与数据目录

可信桌面提交在 Host 确认本机 attachment 后附带授权。CLI 在活动 record 上记录队列项的授权，前台提升租约与队列事务先确定执行身份，再按提升项的真实模型校验。重新提交、编辑、重试和恢复 Goal 使用当前可信命令。持久化 intent、历史快照、远端 replay 和冷恢复均不产生套餐权限。

固定系统正文随应用数据目录移动。套餐账户、续期凭据与本机保护记录继续保存在 Electron `userData`。

### SIWC-08 子代理设置

本机桌面允许内置覆盖和自定义子代理选择已连接的 ChatGPT 套餐模型。按设置菜单选中的设备判断，远程设备要求该套餐已启用本地模型转发，Web 远控不可选。目录只展示可见模型和支持的推理强度。重开设置保留选择，退出后不能借旧配置获得授权。

```text
平台授权与设备转发设置 → 目标设备模型目录 → 两类子代理模型菜单
选择模型和强度 → 原有子代理配置持久化 → CLI 执行前核验本次授权
```
