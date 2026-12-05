import { isMap, parseAllDocuments } from "yaml";
import { z } from "zod";
import {
  ApiKeyAccessConfig,
  ModelConfig,
  ProviderApiConfig,
  apiKeyAccessDataSchema,
  clearManualModelConfig,
  completeProviderApiDataSchema,
  isHttpProviderBaseUrl,
} from "@zcode/provider";
import { modelConfigDataSchema } from "@zcode/shared/model-config";
import {
  PROVIDER_CONFIG_IMPORT_MAX_BYTES,
  ProviderConfigYamlError,
  type ParseProviderConfigYaml,
} from "./contract.js";

const nonEmptyId = z.string().trim().min(1);
const modelSchema = z.strictObject({
  id: nonEmptyId,
  enabled: z.boolean().default(true),
  useRecommendedConfig: z.boolean().optional(),
  properties: modelConfigDataSchema.shape.properties,
  optionSpecs: modelConfigDataSchema.shape.optionSpecs,
});

function isValidHttpHeaderRecord(headers: Readonly<Record<string, string>>): boolean {
  // Headers 会移除首尾换行。先校验原始值，避免把 SDK 或 HTTP 发送端会拒绝的字符写入配置。
  if (Object.values(headers).some((value) => /[^\t\x20-\x7e\x80-\xff]/.test(value))) {
    return false;
  }
  try {
    new Headers(headers);
    return true;
  } catch {
    return false;
  }
}

const providerSchema = z.strictObject({
  name: nonEmptyId,
  enabled: z.boolean().default(true),
  api: completeProviderApiDataSchema.extend({
    baseUrl: completeProviderApiDataSchema.shape.baseUrl.refine(isHttpProviderBaseUrl),
    headers: completeProviderApiDataSchema.shape.headers
      .unwrap()
      .unwrap()
      .refine(isValidHttpHeaderRecord)
      .optional(),
  }),
  apiKey: apiKeyAccessDataSchema.shape.apiKey.unwrap().unwrap().trim().optional(),
  apiKeyManagementUrl: apiKeyAccessDataSchema.shape.apiKeyManagementUrl
    .unwrap()
    .unwrap()
    .optional(),
  models: z.array(z.union([nonEmptyId, modelSchema])).default([]),
});

function readYamlValue(yamlContent: string): unknown {
  if (typeof yamlContent !== "string") throw new ProviderConfigYamlError("invalidYaml");
  if (
    yamlContent.length > PROVIDER_CONFIG_IMPORT_MAX_BYTES ||
    new TextEncoder().encode(yamlContent).byteLength > PROVIDER_CONFIG_IMPORT_MAX_BYTES
  ) {
    throw new ProviderConfigYamlError("fileTooLarge");
  }

  try {
    const documents = parseAllDocuments(yamlContent, {
      merge: false,
      prettyErrors: false,
      stringKeys: true,
    });
    if (documents.length > 1) throw new ProviderConfigYamlError("singleProvider");
    const document = documents[0];
    if (document?.errors.length || document?.warnings.length) {
      throw new ProviderConfigYamlError("invalidYaml");
    }
    if (!document?.contents) throw new ProviderConfigYamlError("emptyFile");
    if (!isMap(document.contents) || document.contents.has("providers")) {
      throw new ProviderConfigYamlError("singleProvider");
    }
    return document.toJS({ maxAliasCount: 0 });
  } catch (error) {
    if (error instanceof ProviderConfigYamlError) throw error;
    // YAML 诊断可能包含输入片段，RPC 只传递固定分类。
    throw new ProviderConfigYamlError("invalidYaml");
  }
}

export const parseProviderConfigYaml: ParseProviderConfigYaml = (yamlContent) => {
  const result = providerSchema.safeParse(readYamlValue(yamlContent));
  if (!result.success) throw new ProviderConfigYamlError("invalidFields");

  const { name, enabled, api, apiKey, apiKeyManagementUrl, models } = result.data;
  const seen = new Set<string>();
  return {
    providerName: name,
    enabled,
    api: new ProviderApiConfig(api),
    access: new ApiKeyAccessConfig({ apiKey, apiKeyManagementUrl }),
    models: models.map((model) => {
      const normalized: z.output<typeof modelSchema> =
        typeof model === "string" ? { id: model, enabled: true } : model;
      const { id, useRecommendedConfig = true, ...config } = normalized;
      if (seen.has(id)) throw new ProviderConfigYamlError("duplicateModel");
      seen.add(id);

      if (!useRecommendedConfig) {
        const systemFields = clearManualModelConfig({
          properties: config.properties,
          optionSpecs: config.optionSpecs,
        });
        if (Object.keys(systemFields).length > 0) {
          throw new ProviderConfigYamlError("invalidManualModel");
        }
      }
      return { modelId: id, config: ModelConfig.fromData(config), useRecommendedConfig };
    }),
  };
};
