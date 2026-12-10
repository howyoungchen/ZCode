# Fork 发行策略

`@zcode/shared/fork-edition` 提供只读 `forkFeatures`。发行能力和本地默认值由此处配置，调用方在接入已有服务、开始请求或挂载 UI 前读取。

- 同一构建的各个进程使用相同策略。配置读取幂等，无网络请求、持久化或运行时改写。
- 用户数据继续由现有服务持有。既有设置型功能优先使用用户明确保存的选择。
- `officialAutoUpdate` 决定该发行版能否消费官方安装包更新。构建选项只可在该发行能力已开启时启用更新器。
- `officialSitePlugin` 控制官方 Sites 资产、目录、旧安装加载及认证命令端点。
- 开关的调用点、缺省值和上游合并步骤见 [通用版规格](../../../../docs/fork/README.md)。

`ForkFeatures` 声明发行布尔能力及动态工作流模式，供调用方和打包配置核对。构建脚本使用同源的 Windows CUA 配置，Electron 菜单与 Agent 资产一并服从发行策略。
