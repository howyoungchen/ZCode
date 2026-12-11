# ZCode 通用版

通用版使用 ZCode 的 Provider、Host 和 CLI 运行时。用户可以直接配置兼容 API，管理会话的内置工具，并在设置里编辑提示词。基于 `main` 维护 `feat/generic-fork`，以独立模块与少量调用点接入上游代码。

## 规格索引

| 规格                                           | 内容                                 |
| ---------------------------------------------- | ------------------------------------ |
| [通用 Provider](01-generic-debranding.md)      | 首次引导、供应商配置、商业入口       |
| [从配置导入供应商](09-import-provider-yaml.md) | 单供应商 YAML、同名覆盖与验收        |
| [ChatGPT 套餐登录](chatgpt-plan.md)            | 桌面本机授权、模型目录和使用边界     |
| [SSH 本地推送与 LLM 本机转发](10-ssh-local-push-and-local-llm-relay.md) | Linux 双架构本地推送、供应商走本机开关 |
| [内置工具](02-builtin-tools-visibility.md)     | CLI 目录、内置工具选择与会话生效边界 |
| [提示词](03-prompts-editor.md)                 | 默认预览、系统提示词、全局与项目指令 |
| [手机远控](04-mobile-remote-control.md)        | 桌面扫码入口和自托管直连边界         |
| [启动与命令策略](05-remove-restrictions.md)    | 本地灰度配置、普通 Bash 命令执行     |

本地 Windows 安装包的构建与验证见 [Windows x64 打包](windows-x64-packaging.md)。

电脑控制的开源驱动和验收范围见 [Windows 电脑控制](08-windows-computer-use.md)。

## 发行策略

`@zcode/shared/fork-edition` 的 `forkFeatures` 是只读源码配置。每个发行版在该模块选择能力，调用点读取相同配置。用户继续通过既有设置服务写入自己的偏好。发行策略无需远端配置、账号或新的持久化文件。

| 配置                            | 通用版默认 | 作用                                             |
| ------------------------------- | ---------- | ------------------------------------------------ |
| `officialAccount`               | 关闭       | Desktop、Web 和 CLI 官方登录、账号装配及地区迁移 |
| `codingPlan`                    | 关闭       | 智谱套餐、Start Plan、加油包、配额和升级         |
| `chatGptPlan`                   | 可用       | 桌面本机的 ChatGPT 套餐登录                      |
| `rewards`                       | 关闭       | 邀请奖励                                         |
| `marketing`                     | 关闭       | 营销触达                                         |
| `automaticOccupationOnboarding` | 关闭       | 首次启动自动弹出职业问卷                         |
| `conversationSharing`           | 关闭       | 会话分享、导入、管理及 Web 官方公开路由          |
| `highspeed`                     | 关闭       | 高速卡交互、专有选模和重放执行                   |
| `offPeak`                       | 关闭       | 云端错峰任务                                     |
| `cloudFeedback`                 | 关闭       | 云端反馈工单                                     |
| `relayRemoteControl`            | 关闭       | 桌面扫码手机远控                                 |
| `officialAutoUpdate`            | 关闭       | 官方桌面检查、待安装包恢复和安装                 |
| `officialSourceServerDownloads` | 关闭       | 官方远端 Server 清单及归档下载                   |
| `officialSitePlugin`            | 关闭       | 官方 Sites 插件、命令及认证出站                  |
| `forceUpdate`                   | 关闭       | 启动阶段远端强更                                 |
| `remoteFeatureRollouts`         | 关闭       | 远端客户端特性灰度                               |
| `windowsComputerUse`            | 可用       | Windows x64 随附开源驱动，用户在设置中启用       |
| `dynamicWorkflowDefaultMode`    | `onDemand` | 工作流本地缺省值                                 |

```mermaid
flowchart LR
    Policy[Shared 发行策略] --> Renderer[Renderer 入口与视图]
    Policy --> Main[Desktop main 启动与集成]
    Policy --> Host[Host 本地功能默认值]
    Renderer --> Settings[ISettingService 与 Provider Registry]
    Settings --> Host
    Host -->|既有会话命令| CLI[CLI ContextBuilder 与工具目录]
```

## 模块所有权

- Shared 维护发行策略与跨进程类型。Desktop main 读取策略并调度窗口及平台接入。
- Model Provider Registry 管理供应商及模型。`ISettingService` 管理用户设置、全局与本地项目指令文件。UI 管理临时搜索和编辑草稿。
- CLI 的工具注册与 ContextBuilder 负责运行态工具和提示词。Prompt snapshot 保存已发送的系统段落前缀。
- Desktop 的共享 Host 继续管理 workspace attachment。Web 与 Server 保留独立直连方式。

## 合并上游

1. 更新 `origin/main` 后先运行 `node scripts/check-workspace-freshness.mjs`，在功能分支保留双亲合入已核对的上游提交。
2. `Root.tsx` 和 `WorkspaceSidebarFooter.tsx` 优先采用上游的 Provider 层级、启动顺序与通用菜单改动，再接回发行策略入口。核对设置入口和旧账号数据的兼容行为。
3. `SettingsPage.tsx` 的冲突按原分区路由合并，再恢复 Provider、内置工具、提示词的挂钩。增量校验 `settingsPageConfig.ts`、语言资源和搜索入口。
4. `desktop/src/main/index.ts` 采用上游窗口与 Host 调度顺序，保留强更、灰度和 relay 接入处的策略选择。新的远端灰度加入同一策略边界。
5. 协议合并时保留上游字段和兼容分支，再核对工具设置和提示词分别接到工具注册、ContextBuilder 与首轮快照。新增工具的分类与目录一起验收。
6. 运行 `pnpm architecture:check --changed`、`pnpm typecheck`、`pnpm lint`。按各规格复跑受影响的 CLI 回归与桌面验收。

## 验收范围

| 用例  | 场景                                       | 证据                                       |
| ----- | ------------------------------------------ | ------------------------------------------ |
| GF-01 | 清空测试用户启动，添加兼容供应商后新建任务 | 欢迎页、设置、回环模型服务的首个请求       |
| GF-02 | 沿用已配置 Provider 启动，官方云端不可用   | 工作区、菜单、启动网络请求、独立直连       |
| GF-03 | 工具切换、搜索联动、恢复默认               | 设置回读、后续会话请求中的工具表、CLI 回归 |
| GF-04 | 编辑固定系统正文与恢复默认                 | 屏幕与文件、CLI 模型请求、已有会话快照     |
| GF-05 | Shell 执行用户指定 `adb`                   | CLI 前后台命令与原权限检查                 |

各规格记录复验入口。UI 验收关注中英文、Zai Light / Zai Dark 与窄窗口下的可达性。

## v4.0.0 历史验收

- Linux Electron 共通过 10 项。范围包括首次引导与重载、显式进入模型设置、内置工具搜索与保存、系统提示词预览、项目作用域、全局草稿恢复和私有写盘。
- 独立 Web 通过自建 Server，在已登记项目完成 Anthropic Messages 与 OpenAI Chat Completions 流式对话。Web 的工具目录在中英文和两种主题下显示 59 项，390 像素宽度下可搜索。
- CLI 相关回归通过 835 项，按平台条件跳过 2 项。范围包括工具注册、会话偏好和冷恢复、提示词组装与快照、ADB、命令权限、前台长 `sleep` 与 WebFetch 防护。
- `pnpm typecheck`、CLI 类型检查、桌面 E2E 类型检查与 `pnpm architecture:check --changed` 通过。`pnpm lint` 为 0 错误和 535 条基线告警。复核 `exhaustive-deps` 和 `rules-of-hooks`，修正引导复用的 Provider Hook 的两条依赖诊断。

## v4.2.0 合并与未移植/已隔离功能清单

通用版以 v4.2.0 源码发布 `4.2.0p1`，采用 Google 原生 API、Git 比较和工作树改进、浏览器扩展后端以及会话执行与数据恢复改进。发行边界由本地策略、随包目录及各请求入口共同执行。

| 决策    | 通用版行为                                                                                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| C1 · A  | 关闭官方 OAuth、地区迁移、独立 CLI `zcode login` 和自动账号装配。欢迎页、手动 API Key 和远端 Personal Provisioning 继续可用。   |
| C2 · B  | 四个显式手动 Key 模板提供 GLM-5.4，能力规则限模板。隔离官方个人、团队和 Start Plan 账号目录及跨供应商 GLM 正则。                |
| C3 · C  | 采用腾讯 TokenHub 广州与新加坡聚合目录及模板规则。新增模型默认关闭，由用户根据站点和权益启用。                                  |
| C4 · A  | YAML 导入支持 OpenAI Chat、OpenAI Responses 和 Anthropic。两种 Google 原生协议通过常规模型设置或模板配置。                      |
| C5 · A  | 内置子代理可跟随主模型或使用显式覆盖。升级保留旧覆盖，取消 Flash 自动选模及清空覆盖迁移。远端用户级编辑器只读目标设备模型目录。 |
| C6 · B  | App create/send 使用 `model$level`，按 Provider 目录校验模型及档位。                                                            |
| C7 · B  | 按 4.2 在文件右键直接展示常用应用，使用缓存占位与菜单布局变动后的指针保护。                                                     |
| C8 · B  | 按 4.2 阻止非空划词注释点外关闭，空白内容可点外关闭。                                                                           |
| C9 · A  | 桌面安装和修复远端只消费同发行包或经过校验的本地资产，关闭手机 relay 更新入口。                                                 |
| C10 · B | 固定系统正文随数据目录迁移，旧文件和会话快照兼容。ChatGPT 套餐授权保留在 Electron `userData`。                                  |
| C11 · A | 关闭官方云分享发布、管理、导入、公开链接与 Generic Web 直达请求。                                                               |
| C12 · A | 关闭官方 `zcode-site`、其命令和携带会话 ID 的认证出站。保留通用插件、技能、命令与用户配置的 MCP。                               |

| 隔离范围                                                               | 发行理由与保留能力                                                                                                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 官方账号、套餐目录和 GLM 专属权益                                      | 模型来源使用用户配置的 API Key 与桌面本机 ChatGPT 套餐。供应商细则见 [通用 Provider](01-generic-debranding.md)。                     |
| 加油包、`/coding-plan/credits`、余额、商品、购买记录、低额度横幅与弹窗 | 关闭官方套餐交易与额度链路。模型错误、重新选模和本地用量可用。                                                                       |
| Start Plan 领取、模型推荐、官方 MCP 配额推广、邀请和自动营销           | 推广依赖官方账号权益。保留自配 MCP、通用推荐和用户主动打开的职业设置。                                                               |
| 高速卡与云错峰                                                         | 关闭专有选模、卡券执行、重放及云端闲时模型和工具，保留历史解码和普通 `Cron*` 自动化。                                                |
| 官方云分享及反馈工单                                                   | 官方会话上传、导入、公开页、管理页及出错会话工单隔离。保留本地脱敏日志导出。                                                         |
| 扫码 relay、账户推送、手机一键更新远端                                 | 桌面设备管理和独立 Server 继续使用既有 Host 与身份边界。见 [手机远控](04-mobile-remote-control.md)。                                 |
| 官方桌面更新、强更、待安装包恢复及远端灰度                             | 使用本地策略和同发行安装包。见 [启动与命令策略](05-remove-restrictions.md) 和 [版本编号](07-versioning.md)。                         |
| 产品遥测                                                               | 移除登录结果、会话失败及旧产品事件的自动外发，保留本地 Model I/O、TTFT 和 Crashpad。见 [外发遥测](06-remove-outbound-telemetry.md)。 |
| 官方 Sites 与套餐指导                                                  | 官方命令、认证请求及面向通用用户的支付和推广入口关闭。仓库中的上游维护材料留作源代码审查。                                           |
