import type { ImportPersonalProviderInput } from "@zcode/provider";

export const PROVIDER_CONFIG_IMPORT_MAX_BYTES = 1024 * 1024;

export type ProviderConfigYamlErrorCode =
  | "emptyFile"
  | "fileTooLarge"
  | "singleProvider"
  | "invalidYaml"
  | "invalidFields"
  | "duplicateModel"
  | "invalidManualModel";

export class ProviderConfigYamlError extends Error {
  constructor(readonly code: ProviderConfigYamlErrorCode) {
    super(`Provider config import: ${code}`);
  }
}

/** 纯解析单份 YAML。校验失败抛出不含输入内容的 ProviderConfigYamlError。 */
export type ParseProviderConfigYaml = (yamlContent: string) => ImportPersonalProviderInput;
