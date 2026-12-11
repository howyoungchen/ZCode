import { chatGptPlanCatalogSchema, isChatGptPlanProvider } from "@zcode/shared/chatgpt-plan";
import { z } from "zod";

export const LOCAL_LLM_RELAY_CHANNEL = "host-local-llm-relay";
export const LOCAL_LLM_RELAY_CHUNK_BYTES = 256 * 1024;
export const LOCAL_LLM_RELAY_MAX_BODY_BYTES = 64 * 1024 * 1024;
export const LOCAL_LLM_RELAY_CHATGPT_SENTINEL_API_KEY = "zcode-local-relay-sentinel";
export const LOCAL_LLM_RELAY_ENV_URL = "ZCODE_LOCAL_LLM_RELAY_URL";
export const LOCAL_LLM_RELAY_ENV_TOKEN = "ZCODE_LOCAL_LLM_RELAY_TOKEN";
export const LOCAL_LLM_RELAY_PATH = "/api/local-llm-relay";
export const LOCAL_LLM_RELAY_TOKEN_HEADER = "x-zcode-local-llm-relay-token";
export const LOCAL_LLM_RELAY_GRANT_HEADER = "x-zcode-local-llm-relay-grant";
export const LOCAL_LLM_RELAY_META_HEADER = "x-zcode-local-llm-relay-meta";
export const LOCAL_LLM_RELAY_ERROR_HEADER = "x-zcode-local-llm-relay-error";

/** 本机设置键。账号目录使用 chatgpt-plan-* 作为实际运行 ID。 */
export const CHATGPT_PLAN_PROVIDER_ID = "chatgpt-plan";

export function isChatGptPlanRelayProvider(providerId: string): boolean {
  return providerId === CHATGPT_PLAN_PROVIDER_ID || isChatGptPlanProvider(providerId);
}

export function isProviderLocalLlmRelayEnabled(
  providerId: string,
  providers?: Readonly<Record<string, boolean>> | null,
): boolean {
  if (isChatGptPlanRelayProvider(providerId)) {
    return providers?.[CHATGPT_PLAN_PROVIDER_ID] ?? providers?.[providerId] ?? true;
  }
  return providers?.[providerId] === true;
}

export const localLlmRelayMessages = {
  disconnected: "本机桌面已断开或转发尚未就绪，无法发送模型请求。请重新连接 ZCode 桌面。",
  untrusted: "该供应商要求通过本机发送模型请求。请从受信的 ZCode 桌面会话手动发送。",
  disabled: "该供应商的本机转发已关闭。请在 ZCode 桌面模型设置中检查开关。",
  unavailable: "本机模型转发服务不可用。请检查 ZCode 桌面的连接。",
  chatGptPlan: "无法通过本机使用 ChatGPT 套餐。请检查 ZCode 桌面是否在线、账号连接和本机转发开关。",
  invalid: "本机模型转发拒绝了无效的请求。",
  bodyTooLarge: "本机模型转发的请求正文超过 64 MiB。",
  upstream: "本机无法完成模型请求。请检查桌面的网络、代理和证书设置。",
} as const;

export const localLlmRelayGrantSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const localLlmRelayInputSchema = z.strictObject({
  grant: localLlmRelayGrantSchema,
  workspaceIdentity: z.string().min(1).optional(),
  remoteSessionId: z.string().min(1).optional(),
});
export type LocalLlmRelayInput = z.infer<typeof localLlmRelayInputSchema>;
export const localLlmRelayProvidersSchema = z.record(z.string(), z.boolean());
export const localLlmRelayProviderIdSchema = z.string().min(1).max(512);

export const localLlmRelayStateSnapshotSchema = z.strictObject({
  providers: localLlmRelayProvidersSchema,
  chatGptPlanCatalog: chatGptPlanCatalogSchema.optional(),
});
export type LocalLlmRelayStateSnapshot = z.infer<typeof localLlmRelayStateSnapshotSchema>;

export const localLlmRelayRequestMetaSchema = z.strictObject({
  requestId: z.uuid(),
  providerId: localLlmRelayProviderIdSchema,
  modelId: z.string().min(1).max(512).optional(),
  url: z.url(),
  method: z.string().regex(/^[A-Z]+$/),
  headers: z.record(z.string(), z.string()),
  workspaceIdentity: z.string().min(1).optional(),
  remoteSessionId: z.string().min(1).optional(),
  chatGptPlanInput: z.boolean().optional(),
  hasBody: z.boolean(),
  uploadId: z.uuid().optional(),
});
export type LocalLlmRelayRequestMeta = z.infer<typeof localLlmRelayRequestMetaSchema>;

export const localLlmRelayPolicySchema = z.strictObject({
  relay: z.boolean(),
  connected: z.boolean(),
});
export type LocalLlmRelayPolicy = z.infer<typeof localLlmRelayPolicySchema>;

export const localLlmRelayResponseHeadersSchema = z.strictObject({
  status: z.number().int().min(200).max(599),
  statusText: z.string(),
  headers: z.record(z.string(), z.string()),
});

export const localLlmRelayErrorSchema = z.strictObject({
  message: z.string(),
  code: z.enum([
    "disconnected",
    "untrusted",
    "disabled",
    "unavailable",
    "chatGptPlan",
    "invalid",
    "bodyTooLarge",
    "upstream",
  ]),
});
export type LocalLlmRelayError = z.infer<typeof localLlmRelayErrorSchema>;

/** 二进制必须是元组元素，让 RPC 序列化器直接处理 VSBuffer。 */
export type LocalLlmRelayStreamEvent<Chunk = Uint8Array> =
  | [0, z.infer<typeof localLlmRelayResponseHeadersSchema>]
  | [1, Chunk]
  | [2]
  | [3, LocalLlmRelayError];
