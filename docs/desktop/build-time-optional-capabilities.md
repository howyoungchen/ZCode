# 桌面构建期自动更新配置

`ZCODE_AUTO_UPDATE` 接受 `1`、`true` 或 `yes`。只有发行策略 `officialAutoUpdate` 允许官方更新时，构建才会注入启用值。Desktop Main 在正式产品形态且 `ZCODE_AUTO_UPDATE_ENABLED` 为 `true` 时启用自动更新。通用版关闭此发行能力，避免将上游正式包当作通用版的更新。

配置优先级从高到低如下。

1. 构建环境变量。显式空字符串关闭自动更新。
2. `config/private/build-defaults.json` 中的默认值。
3. 缺省关闭。

```text
构建环境 / 私有默认值
    → scripts/build-time-config.mjs
    → 发行策略与构建选项共同决定 __ZCODE_AUTO_UPDATE_ENABLED__
    → Desktop Main 自动更新判定
```

本地诊断与移除的上报入口见[通用版外发遥测](../fork/06-remove-outbound-telemetry.md)。配置优先级由 `node --test scripts/test/build-time-config.test.mjs` 验证。

发行能力关闭时，应用隐藏检查更新入口和更新偏好。Main 在更新器启用前拒绝切换发行通道、无窗口检查及强制检查。隔离 Electron 夹具验证这些入口不会发起清单请求。
