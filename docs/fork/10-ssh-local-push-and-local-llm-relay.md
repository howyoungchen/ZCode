# SSH 本地推送与供应商 LLM 本机转发

本文档定义 ZCode 通用版的两项远程增强规则：

1. **SSH 远端 Server 仅允许本地推送，且仅提供 Linux `x64`（amd64）与 `arm64` 两个目标**；
2. **模型设置新增供应商级「通过本机发送请求」开关**，开启后远程工作区（SSH / WSL / Docker 经 `/ws/host` 连接的远端）调用该供应商时，LLM HTTP 请求经现有桌面反向通道转发回本机 Desktop 发出，ChatGPT 套餐借此安全支持远程工作区且凭据不离开本机。

---

## 一、SSH 远端 Server 本地推送（仅 Linux x64 / arm64）

### 1.1 产品规则

- 发行策略 `forkFeatures.officialSourceServerDownloads === false` 时：
  - **禁止一切官方 CDN / 远端直下行为**：不请求官方 release descriptor，不在远端执行 `curl` / `wget` 下载，不在 UI 中暴露“远端服务器下载”或“从官方获取”选项。
  - **目标平台限定为两个 Linux 目标**：`linux-x64`（amd64）与 `linux-arm64`（arm64）。探测到非 Linux 或其他架构时，在安装确认或复用已安装服务前，以现有公开错误码 `remote-platform-unsupported` 拒绝连接，并提示仅提供 Linux 的 x64 与 arm64 版本。
  - **历史配置兼容**：Profile 和 IPC schema 继续接受 `assetInstallMode: "remote-download"`。向导提交和编辑保存使用 `local-download-upload`，传输适配器对已有 Profile 同样执行本地推送。
  - **UI 收口**：SSH 新建和编辑表单、设备管理菜单和连接失败恢复页均隐藏下载方式切换。高级选项仅在仍有 SSH config 别名字段可用时显示。

### 1.2 本地推送产物与打包边界

- **目标集合**：通用版 staging 默认生成 `linux-x64`、`linux-arm64` 和 `source-server-release.json`。`pnpm prepare:remote-assets:linux` 保留 Linux 快速构建行为。维护者可用 `pnpm prepare:remote-assets --all` 显式构建四个平台的制品。通用版 Desktop 安装包仅携带两个 Linux 归档及清单。
- **资产查找优先级**（均须通过 `source-server-release.json` 校验版本、大小和 SHA-256）：
  1. 开发态（未打包 Electron）：`packages/desktop/mock-cdn/releases/<ZCODE_VERSION>/`；
  2. 打包态（已打包 Electron）：优先读取随安装包 `extraResources` 携带的 `process.resourcesPath/source-server/<ZCODE_VERSION>/`，其次兜底 `userData/remote-assets-cache/source-server/generic/<ZCODE_VERSION>/`；
  3. 打包态随包清单缺失时才读取用户缓存。发现清单后，目标缺失或校验失败直接报错。通用版解析结果的 `urls` 恒为空数组。
- **桌面打包**：先运行 `pnpm prepare:remote-assets:linux`，再从同一源码版本的 staging 目录打包。未暂存完整三件套时，Desktop 仍可打包，运行时尝试读取用户缓存。
- **打包态同版本修订检测**：通用版的 `pN` 只用于发行版本号。Desktop 和远端 Server 的兼容版本仍是 `ZCODE_VERSION`。Main 为打包态通用版选用 `packaged-content-addressed`，Host 在新建 SSH、WSL 或 Docker 的物理连接时，经共用的 transport probe 读取远端 `current.json` 的 `archiveSha256`。已安装版本与本机源码版本相同时，Host 按随包、已配置开发目录、用户缓存的顺序查找并完整校验目标归档。两侧版本相同且 SHA-256 不同（比较时忽略大小写，旧安装缺少 SHA-256 也视为不同）时，进入既有的 `needs-upgrade`，使用 `source-server-upgrade-required`、`updateAvailability: "required"`、`upgradeTarget: "server"` 和 `upgradeReason: "packaged-archive"`。设备管理和失败恢复页提示需要更新远端修订，等待用户点击「更新远端」。
- **缺少本机制品时的连接边界**：所有候选目录均无清单时，已有兼容远端继续执行握手与兼容性检查。首装和显式更新仍要求可用的本机归档。找到清单后，清单无效、目标缺失、归档缺失或完整性检查失败，都按本机安装制品错误报告。官方打包态沿用版本兼容规则。开发态 SSH 继续只核对当前 staging，同版本归档变更沿用原更新交互，缺少开发制品时提示 `pnpm bootstrap:with-remote`。

### 1.3 所有者与事件顺序

Main 将制品策略和资源根目录随窗口 Host 初始化消息传入。Host 的 Source Server Directory 负责 Profile 和凭据，连接管理器独占连接状态、操作代际和取消。远端安装器持有更新锁并提交 `current.json`，归档版本与 SHA-256 标识 release，旧连接的完成事件不能发布新代际。设备页和恢复向导读取同一连接快照，通过 `updateSource` → `updateServer` 发起更新，继续使用目标身份校验、运行任务守卫、强制更新确认和安装后重连。Desktop 实时流与手机快照恢复复用现有 attachment 的所有权与交付语义。

```mermaid
sequenceDiagram
    participant UI as Desktop UI
    participant Main as Desktop Main
    participant Host as 窗口 Host
    participant Asset as 本机发布归档
    participant Device as 远端安装器和 Core

    Main->>Host: 初始化本机资源目录与制品策略
    UI->>Host: 提交远端连接
    Host->>Device: 探测系统、架构与安装身份
    Device-->>Host: 目标平台、已安装版本和可选 SHA-256
    alt 平台不支持
        Host-->>UI: 返回 remote-platform-unsupported
    else 支持的 Linux 目标
        opt 打包态通用版且已安装同源码版本
            Host->>Asset: 读取当前版本清单并校验归档
            Asset-->>Host: 返回校验后的 SHA-256、无清单或校验错误
            opt 本机归档有效且远端 SHA-256 不同或缺失
                Host-->>UI: 发布需要更新远端修订
                UI->>Host: 用户点击更新远端，提交 updateSource
                Host->>Asset: 重新解析并校验本机归档
                Host->>Device: 上传归档，经既有守卫和更新锁应用
                Device-->>Host: 提交新 current.json 并完成换代
            end
        end
        Host->>Device: 安装已确认的首装目标或与兼容服务握手
    end
```

### 1.4 验收场景

| 用例   | 场景                                                                               | 预期                                                                                                                                                                |
| ------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SLP-01 | 打开 SSH 新建表单、编辑表单和设备菜单，并查看可恢复的连接失败页                    | 新建表单无空的高级选项，编辑表单保留 SSH config 别名，设备菜单和失败页无下载方式切换                                                                                |
| SLP-02 | 使用含 `assetInstallMode: "remote-download"` 的历史 SSH Profile 执行安装或保存编辑 | 安装只上传校验后的本机归档，保存值为 `local-download-upload`，无 CDN 请求和远端下载命令                                                                             |
| SLP-03 | 连接 `linux-x64` / `linux-arm64` 远端（开发态与打包态）                            | 从本地 staging / `resources/source-server/<version>` 校验并推送安装                                                                                                 |
| SLP-04 | 探测到 `darwin-arm64` 或 `linux-riscv64`，包括已安装兼容版本的设备                 | 以 `remote-platform-unsupported` 失败，提示仅提供 Linux 的 x64 与 arm64 版本                                                                                        |
| SLP-05 | 打包时未暂存制品，或运行时发现错误版本、大小或散列                                 | 仅当随包清单缺失时尝试已校验的用户缓存。清单指向损坏的归档时安装失败                                                                                                |
| SLP-06 | 打包态通用版连接已安装同源码版本的 SSH、WSL 或 Docker，远端 SHA-256 不同或缺失     | 设备管理和失败恢复页提供「更新远端」；用户确认前远端归档不变。显式更新通过既有守卫，写入本机归档 SHA-256，完成重连并继续使用原设备身份。远端 SHA-256 相同时直接连接 |
| SLP-07 | 打包态通用版的随包清单缺失，或候选清单存在但不完整                                 | 仅有有效缓存时照常检测修订；完全无清单时已有兼容设备可继续连接，首装或显式更新报缺少制品；清单缺目标或校验失败时连接报本机安装制品错误                              |

SLP-06 的桌面回归使用独立 SSH 容器和包含本地归档的通用版测试包。运行 `conversation-session-r3-server-update.test.ts` 时，通过 `ZCODE_E2E_PACKAGED_APP_PATH` 指定测试包可执行文件，并设置 `R3_SERVER_UPDATE_CASE=packaged`。

---

## 二、供应商级「通过本机发送请求」开关（Local LLM Relay）

### 2.1 产品规则

- **设置位置**：**设置 → 模型供应商** 中每个可配置供应商卡片（含 **ChatGPT 套餐** 卡片、预设供应商、自定义供应商）均提供一个「远程会话经本机发送请求」开关。
- **默认值**：
  - **ChatGPT 套餐（`chatgpt-plan`）**：默认 **开启**（连接账号后即允许在受信桌面远程工作区使用，用户也可手动关闭以仅限本地工作区）；
  - **其他所有供应商（API Key / 预设 / 自定义）**：默认 **关闭**，按 `providerId` 独立开关。
- **作用范围**：
  - 对本地工作区无额外开销（本地本身即由本机直发）；
  - 对所有经桌面 `/ws/host` 连接的远程工作区（SSH / WSL / Docker）统一生效；
  - 对该供应商下由 `AiSdkModelExecution` 发出的所有模型请求（主对话、子代理、上下文压缩、标题生成、WebFetch 摘要、原生 WebSearch）均统一经本机发出；
  - 实时生效：在设置页切换开关后，立即同步到所有已连接的远端 `zcode-server-core` 与在线 `zcode-cli`，无需重连 SSH 或重启会话。
- **失败策略（Fail-Closed）**：
  - 远程工作区调用已开启「走本机」的供应商时，若桌面端已断开、反向通道不可用或由非受信入口（定时任务 / 手机 / Web）触发，**必须立即返回明确中文错误**，**绝不静默降级回远端直连**。

### 2.2 状态所有者与合并友好边界

为避免改动上游高频演进的 `packages/provider` `.strict()` Schema 与 `ProviderProvisioning` 信封版本：

- **开关持久化唯一所有者**：本机 `ISettingService` 持久化独立配置字段（`localLlmRelayProviders?: Record<string, boolean>`），缺失键时按默认值求值（`chatgpt-plan` 为 `true`，其余为 `false`）。
- 开关按供应商键在设置写锁内合并。ChatGPT 套餐使用稳定的 `chatgpt-plan` 设置键，目录和调用继续使用绑定账号的 `chatgpt-plan-*` ID。设置页由 Desktop 提供，手机与普通 Web 不写桌面偏好。
- **ChatGPT 套餐凭据唯一所有者**：Desktop Main（`ChatGptPlanAccount`）始终是 OAuth token 唯一所有者。**token 与刷新指纹永不落远端磁盘、永不经 SSH/RPC 发送到远端**。
- **远端模型目录投影（仅内存）**：当 `chatgpt-plan` 开启本机转发时，Desktop Host 经 `/ws/host` 仅将非敏感模型目录（`ChatGptPlanCatalog`）推送到远端 `zcode-server-core` 内存态，通过既有 `withChatGptPlanCatalog` 投影进远端 `ProviderRegistry`；桌面断连或开关关闭时立刻清除。
- API Key 供应商沿用现有 `ProviderProvisioning` 同步配置和请求的鉴权头。开启本机转发后，Desktop Host 用本机「设置 → 网络」的 HTTP 代理、绕过规则、自定义 CA 与 Keep-Alive 连接池发出模型请求，可直接访问本机代理或 Ollama。套餐请求只允许 `POST https://api.openai.com/v1/responses`，由本机替换鉴权头并禁止重定向。
- Core 为每条已鉴权的物理 Desktop 连接分配进程内许可。V4 命令只从下游桌面 Renderer 的握手取得许可，手机转发和后台代发没有许可。续轮、子任务和已接纳的热队列沿用原输入许可，冷恢复需用户在当前连接手动提交。请求只能发回提交该输入的连接。断开后 Core 记住转发策略，连接换代不接管旧许可。Core 回环密钥与输入许可均不进入任务、工具环境或远端持久配置。
- CLI 每次物理请求在回环读取策略。普通供应商明确关闭时直连，套餐关闭时拒绝。Desktop 也会校验当前开关，处理查询与请求间的状态变化。开关变更适用于之后开始的请求。正在传输的请求由原连接持有，断连或取消结束该请求。Core 存活期间保留最近同步的策略。新 Core 取得桌面快照前仅有默认值。

### 2.3 传输架构与事件顺序

窗口 Host 初始化时构造唯一的 Source Server 连接管理器，为 SSH、WSL 和 Docker 注入同一个 Desktop 物理连接工厂和 release 解析器。首次连接、更新重连及启动恢复均在新一代 `/ws/host` 握手时建立本机 LLM 与主题资源反向频道。直连 URL Server 使用自己的 WebSocket 入口，同样注册这两个频道。频道随物理连接关闭释放；手机仅继续使用现有 attachment，不取得模型转发输入许可。

隧道 WebSocket 在 `open` 前安装接收端以接收 Core 的首帧。反向 RPC 先注册频道，等 socket 开放后发送该代连接的 `Initialize`，Core 随后订阅本机策略并读取套餐目录。握手中关闭的 socket 释放该代频道。

```mermaid
sequenceDiagram
    participant UI as Desktop UI (设置/对话)
    participant Main as Desktop Main (ChatGPT Token Owner)
    participant Host as Desktop Window Host (Reverse Channel)
    participant Core as 远端 zcode-server-core (127.0.0.1 桥接)
    participant CLI as 远端 zcode-cli (AiSdkModelExecution)
    participant LLM as 上游 LLM / 本机模型

    Note over Host,Core: 1. 建连 / 开关变更 / 目录变更（经现有 /ws/host）
    Host->>Core: 同步 localLlmRelayProviders 和可选的 ChatGPT 内存目录
    Core->>CLI: 通过 Account Config 更新 Registry 内存目录

    Note over CLI,LLM: 2. 远程对话触发开启了“走本机”的供应商
    UI->>Host: 受信桌面用户提交输入
    Host->>Core: /ws/host 转发命令及受信下游连接上下文
    Core->>CLI: 交付该输入的连接许可，套餐鉴权只返回非秘密占位值
    CLI->>Core: GET /api/local-llm-relay/policy，开启时 POST /api/local-llm-relay/fetch
    Core->>Host: 反向 RPC (VSBuffer 二进制流，>256KiB 分片上传防队头阻塞)
    opt providerId 属于 ChatGPT 套餐
        Host->>Main: 本机申请短期 access token（首帧前 401 时本机直接强刷重试一次）
        Main-->>Host: 返回短期 token（不离开本机）
    end
    Host->>LLM: 使用本机代理/CA/Keep-Alive 发起真实 HTTP 请求
    loop SSE 流式响应（零缓冲、零 Base64）
        LLM-->>Host: 原始字节块 Uint8Array
        Host-->>Core: 反向 RPC 事件 [1, VSBuffer(chunk)]
        Core-->>CLI: 立即写入回环 HTTP 响应流
    end
    Note over CLI,Host: 停止输入后 CLI AbortSignal 关闭回环请求，Core 取消 RPC 或释放事件订阅，Host 停止上游 fetch
```

### 2.4 模块与层边界

- `packages/shared/src/local-llm-relay/`（`contract` 层）：
  - 反向通道名常量（`LOCAL_LLM_RELAY_CHANNEL`）、设置求值辅助函数、请求/响应帧契约与错误码；
  - 限制单帧上传阈值（`256 KiB`），超过阈值走分片上传通道避免阻塞 `/ws/host` UI/终端消息。
- `packages/services/src/local-llm-relay/`（`adapters` 层）：
  - 远端 `zcode-server-core` 侧维护桌面反向 peer 路由、内存目录与回环桥接。只有 Agent 子进程获得本次 Core 的随机密钥。回环端口校验密钥和连接许可。请求标头和路由字段走 JSON，正文走原始字节。
- `packages/desktop/src/host/local-llm-relay/`（`adapters` 层）：
  - Desktop Window Host 侧实现反向通道服务端：校验请求来源、读取本机网络设置（`httpProxy`/`noProxy`/`caCertFile`）、执行 ChatGPT 套餐本机鉴权与 401 单次刷新重试、流式转发上游响应并响应取消。
- 上游热点文件仅保留薄钩子：
  - `apps/zcode-cli/packages/adapters/src/model/model-execution.ts`：当 `providerId` 命中转发集合且环境变量提供回环桥接地址时，将底层 `fetch` 切换为回环桥接 `fetch`；
  - `packages/zcode-server-cli/src/server-core/http.ts` 与 `core.ts`：挂载 `/ws/host` 反向通道、回环桥接端点与 ChatGPT 目录同步；
  - `packages/ui`：在模型供应商卡片与 `ChatGptPlanConnection` 中渲染开关，在 `V4ComposerToolbar` 放开已启用本机转发的 ChatGPT 套餐模型选择。

### 2.5 验收场景

| 用例   | 场景                                                           | 预期                                                                                                          |
| ------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| LLR-01 | SSH 远程工作区下，ChatGPT 套餐开关默认开启                     | 模型选择器显示本机已登录的 ChatGPT 套餐模型，发送对话后流式响应正常，远端文件系统与进程内存中均无 OAuth token |
| LLR-02 | SSH 远程工作区下，关闭 ChatGPT 套餐“走本机”开关                | 远端内存目录立即撤下，模型选择器不再提供该套餐模型，新请求被拒绝                                              |
| LLR-03 | 为自定义/API Key 供应商打开“走本机”开关并指向本机回环 mock LLM | 远端 `zcode-cli` 的流式对话、工具续轮与多轮取消均成功命中本机 mock LLM，关闭开关后立刻切回远端直连            |
| LLR-04 | 发送包含 >1 MiB 多模态载荷的请求并中途取消                     | 分片上传不阻塞 UI，停止按钮触发本机上游连接立即 abort                                                         |
| LLR-05 | 桌面断连或非受信通道尝试调用已开启“走本机”的供应商             | 直接返回明确中文错误，不回退远端直连。手机或自动输入无法继承先前桌面输入的许可                                |
| LLR-06 | 套餐上游在首帧前返回 401 或重定向                              | 本机按拒绝 token 的指纹续期一次。第二次 401 原样失败，重定向不跟随，远端只看到占位值和上游响应                |
| LLR-07 | 在供应商设置打开套餐连接卡和自定义供应商卡                     | 显示默认开启和关闭，切换时立即保存独立设置键，支持键盘和较窄的设置页                                          |
| LLR-08 | 正常启动 Desktop 后连接远端，随后经远端更新或启动恢复重连      | 每次物理握手均建立独立反向频道，Core 收到套餐目录和本机转发策略，远端模型选择器显示套餐模型                   |

协议验收经实际回环 HTTP、`/ws/host` 与二进制 RPC 驱动合成上游，覆盖 LLR-01 至 LLR-06 的请求边界。CLI 回归同时覆盖直连、实时策略、占位值和取消。桌面设置 E2E 覆盖 LLR-07，SSH 界面及真实账号连通性验收使用支持本功能的构建。
