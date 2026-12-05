# 供应商 YAML 解析

`parseProviderConfigYaml` 将一个 UTF-8 YAML 文档转换为 `ImportPersonalProviderInput`。同一文本始终产生等价的输入或错误分类。解析过程没有 IO、持久化和事件。

Base URL 与首次引导共用无凭据的 HTTP(S) 校验。HTTP 请求头的字段名和值在解析时验证，无效 URL 或请求头都归类为 `invalidFields`。

错误只携带固定分类。Provider Settings RPC 在解析成功后交由 Provider Config Service 处理同名与事务语义。字段和验收见[导入规格](../../../../../docs/fork/09-import-provider-yaml.md)。
