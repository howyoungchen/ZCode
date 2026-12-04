# 通用版 Windows 电脑控制

通用版 Windows x64 桌面包随附开源 [Cua Driver](https://github.com/trycua/cua) 0.73.0。驱动提供跨平台 SDK，首版发布目标为 Windows x64 本地交互桌面。用户仍在「设置 → 电脑控制」显式启用已有插件，输入框快捷入口继续由现有偏好决定。能力可使用通用版已配置的模型。

## 接入与所有者

| 入口                                   | 命令与校验                                                                 | 权威状态                                                                   |
| -------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 电脑控制设置、插件商店、输入框快捷入口 | 现有插件启停命令与平台判定                                                 | 插件管理保存启用态，快捷入口可见性仍由设置服务保存                         |
| 会话内 `agent.computerUse`             | 可信 `node_repl` broker 从调用账本读取 workspace、session、turn 与交付类型 | Local Host 授予本地执行资格，broker 适配层管理本次调用的窗口观察与执行租约 |
| 工具结果、Windows 操作提示             | 现有结果和生命周期事件                                                     | Agent/Host 产生事实，Desktop Main 只展示即时提示                           |

```mermaid
sequenceDiagram
    participant P as 插件管理
    participant H as 桌面 Local Host
    participant B as node_repl broker
    participant D as Windows 驱动
    P->>P: 显式保存电脑控制启用态
    H->>B: 经现有受信任的 broker 凭据选择通用版 Windows 后端
    B->>B: 根据调用账本校验本地主 Agent 并取得执行租约
    B->>D: 首次调用加载驱动，定位 PID 和窗口，读取界面
    D-->>B: 窗口状态、元素 token、可选截图
    B->>D: 校验交互桌面、目标身份与当前观察后派发一次动作
    D-->>B: 返回动作收据
    B->>B: 调用结束或取消后回收观察与租约
```

- `ComputerUseRuntime` 继续承载 `execute`、`closeSession` 和 `dispose`。在通用版 Windows x64 的 Local Host 发放现有 socket/authority 凭据时使用独立的后端标识。Agent 入口照常清理进程环境，bootstrap 仅为已启用的受信任插件宿主注入凭据。标识走现有 broker socket 字段， standalone `in-process` 和 Helper 的路径语义保持各自独立。
- 后端仅接受 `desktop-continuous` 本地执行。SSH、WSL、Docker、远端服务、Web、手机 replayable 入口和子 Agent 都不能获得桌面输入。工作区 key 以 `workspaceIdentity?.trim() || workspacePath` 为准。普通 Browser Use 继续走自己的 bridge。宿主、Agent 进程和设置页加载阶段不初始化驱动。
- 支持应用和窗口枚举、窗口界面与选定窗口截图、按元素点击、在目标前台窗口输入与按键、只读的访问状态检查和显式停止。动作使用选定 PID、窗口句柄及当前观察发出的元素 token。元素索引只在当前调用的对应窗口内有效。派发失效前一观察，后继动作须先重新观察。首版坐标点击、拖拽、粘贴和其他未适配动作以 `ACTION_UNAVAILABLE` 返回。截图是只读观察，模型不会得到可用于坐标投递的 frame 凭据。
- Win32 输入桌面检查拒绝锁屏、UAC 安全桌面和非交互会话。点击走驱动的后台元素投递，键盘限定到已在前台的目标窗口。桥接层检查取消信号，经 native SDK 向在途请求传递取消。已受理的动作通过收据表达结果，结果不明确时要求重新观察。
- Windows 适配层为同一用户的交互桌面取得进程间独占租约，归属以当前单元的可信 session/call 为准。租约贯穿观察、派发与取消收尾，调用正常结束、异常或停止时释放，其他调用立即返回忙。每个单元的权限由现有 broker 调用账本撤销。`stop_computer_control` 禁止该单元后续动作；任务停止继续使用现有工具取消通道。
- 仅 Windows x64 的桌面 Agent 资产随目标平台原生包、FFI 运行时和各包许可证。构建从锁定依赖暂存，通过 `node-repl-host` 的运行时资源白名单随插件落盘。发布检验以包内 Agent 的 Electron Node 运行方式为准。通用版不依赖官方 Helper、独立注册的外部 MCP 或云端驱动服务。

## 验收

Windows x64 的租约以当前交互 Windows session ID 与系统返回的域账号为范围，同一桌面中的调用保持互斥。命名管道只占用内核租约，立即丢弃来访连接。每进程随机化会取消跨进程互斥，Node 的管道监听也不提供定制 ACL。提前占用同一租约仍会造成拒绝服务，错误按租约占用呈现。原生驱动加载失败立即释放租约。未找到前台窗口时允许观察和后台元素点击，键盘返回 `FOREGROUND_REQUIRED`。按键接受 `+`、`Ctrl++`，空键名和修饰项拒绝执行。取消结果按停止处理，驱动异常保留本地诊断。

Windows 驱动和 Koffi 从各自的实际依赖装配，第三方授权清单随插件版本和构建输入更新。`node-repl-host` 的通用版使用独立的 SemVer 后缀区分插件缓存。

打包脚本与运行时共用 `forkFeatures.windowsComputerUse`。开关开启且目标为 `win32-x64` 才暂存、校验开源驱动及其 Koffi。该目标的技能插件由共享宿主执行，Koffi 只随 `node-repl-host` 交付。

租约缓存进程内的会话与账号身份，每次获取仍重新争用管道。打包后校验使用本次产物的实际目标，与拷贝驱动时的判定一致。

首版验收使用无预装 Cua Driver 的隔离配置。Windows 安装包与运行时的断言见 [电脑控制用例目录](../testing/cua-e2e-case-catalog.md#generic-windows-x64)。安装器资产和 Windows 实机动作分别记录证据。以实际复查窗口内容证明动作效果，以受信任 broker 的拒绝结果以及旁观窗口内容证明隔离。

在 Windows x64 仓库根目录，把已解包或已安装的桌面程序路径传给原生验收脚本。

```powershell
node apps/zcode-cli/packages/node-repl-host/test/windows-computer-use/package-smoke.mjs 'packages/desktop/dist/win-unpacked/ZCode Preview.exe'
```

脚本创建两个独立测试窗口和一个临时非交互桌面，用包内 Electron Node 通过 Agent 的插件宿主调用现有 SDK。独立检查窗口内容、工具回传的截图、进程间租约以及前台和交付类型门禁。
