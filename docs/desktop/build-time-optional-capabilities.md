# 桌面构建期自动更新配置

`ZCODE_AUTO_UPDATE` 接受 `1`、`true` 或 `yes`。Desktop Main 在正式产品形态且 `ZCODE_AUTO_UPDATE_ENABLED` 为 `true` 时启用自动更新。

配置优先级从高到低如下。

1. 构建环境变量。显式空字符串关闭自动更新。
2. `config/private/build-defaults.json` 中的默认值。
3. 缺省关闭。

```text
构建环境 / 私有默认值
    → scripts/build-time-config.mjs
    → Desktop bundle 的 __ZCODE_AUTO_UPDATE_ENABLED__
    → Desktop Main 自动更新判定
```

本地诊断与移除的上报入口见[通用版外发遥测](../fork/06-remove-outbound-telemetry.md)。配置优先级由 `node --test scripts/test/build-time-config.test.mjs` 验证。
