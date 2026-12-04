import { z } from "zod";

export const CHATGPT_PLAN_API = "https://api.openai.com/v1";
export const CHATGPT_PLAN_USAGE_URL = "https://chatgpt.com/settings/usage";
export const CHATGPT_PLAN_CONNECTIONS_URL =
  "https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites";
export const CHATGPT_PLAN_TERMS_URL = "https://openai.com/policies/sign-in-with-chatgpt-terms/";
export const CHATGPT_PLAN_PROVIDER_PREFIX = "chatgpt-plan-";
export const CHATGPT_PLAN_ATTACH_HOST = "chatgpt-plan:attach-host";
export const CHATGPT_PLAN_USAGE_LIMIT_CODES = [
  "usage_limit_reached",
  "subscription_sharing_usage_limit_exceeded",
  "subscription_sharing_workplace_individual_usage_limit_exceeded",
] as const;

export function isChatGptPlanUsageLimitCode(code: string | undefined): boolean {
  return CHATGPT_PLAN_USAGE_LIMIT_CODES.some((limitCode) => limitCode === code);
}

export function isChatGptPlanProvider(providerId: string | undefined): boolean {
  return providerId?.startsWith(CHATGPT_PLAN_PROVIDER_PREFIX) === true;
}

export const chatGptPlanReasoningEffortSchema = z.enum([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

export const chatGptPlanModelSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/),
    name: z.string().trim().min(1).max(200),
    contextWindow: z.number().int().min(1024).max(10_000_000).optional(),
    supportsImage: z.boolean().optional(),
    reasoningEfforts: z.array(chatGptPlanReasoningEffortSchema).max(7).optional(),
  })
  .strict();

export const chatGptPlanCatalogSchema = z
  .object({
    revision: z.uuid(),
    providerId: z.string().startsWith(CHATGPT_PLAN_PROVIDER_PREFIX),
    models: z.array(chatGptPlanModelSchema).max(1000),
  })
  .strict();

export type ChatGptPlanCatalog = z.infer<typeof chatGptPlanCatalogSchema>;

export const chatGptPlanIssueSchema = z.enum([
  "denied",
  "consentRequired",
  "sessionExpired",
  "noModels",
  "unavailable",
  "storageUnavailable",
  "accountMismatch",
  "revocationUnconfirmed",
]);
export type ChatGptPlanIssue = z.infer<typeof chatGptPlanIssueSchema>;

export const chatGptPlanStatusSchema = z
  .object({
    phase: z.enum(["disconnected", "connecting", "connected", "disconnecting"]),
    email: z.string().optional(),
    hasRegistration: z.boolean(),
    hasSession: z.boolean(),
    welcomePending: z.boolean(),
    catalog: chatGptPlanCatalogSchema.optional(),
    issue: chatGptPlanIssueSchema.optional(),
  })
  .strict();

export type ChatGptPlanStatus = z.infer<typeof chatGptPlanStatusSchema>;
export const chatGptPlanActionSchema = z.enum([
  "read",
  "connect",
  "connectNew",
  "cancel",
  "refresh",
  "disconnect",
  "acknowledgeWelcome",
]);
export type ChatGptPlanAction = z.infer<typeof chatGptPlanActionSchema>;

export interface ChatGptPlanPlatformPort {
  call(action: ChatGptPlanAction): Promise<ChatGptPlanStatus>;
  onDidChange(listener: (status: ChatGptPlanStatus) => void): () => void;
}

/** Private Main ↔ local Host port. Never attached to renderer or remote RPC. */
export interface ChatGptPlanHostPort {
  getCatalog(): ChatGptPlanCatalog | undefined;
  onDidChange(listener: () => void): () => void;
  authorize(
    providerId: string,
    modelId: string,
    rejectedTokenFingerprint?: string,
  ): Promise<string>;
}

export const chatGptPlanReadTokenSchema = z
  .object({
    requestId: z.uuid(),
    providerId: chatGptPlanCatalogSchema.shape.providerId,
    modelId: chatGptPlanModelSchema.shape.id,
    rejectedTokenFingerprint: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();

export const chatGptPlanHostMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("catalog"), catalog: chatGptPlanCatalogSchema.optional() }).strict(),
  z
    .object({
      type: z.literal("authorization"),
      requestId: z.uuid(),
      token: z.string().min(1).optional(),
    })
    .strict(),
]);

export function chatGptPlanUnavailableMessage(): string {
  return "ChatGPT plan is unavailable for this request. Connect your ChatGPT plan and send from the local ZCode desktop.";
}

export function chatGptPlanLocalInputRequiredMessage(): string {
  return "This ChatGPT plan request must originate from an input sent in the local ZCode desktop.";
}
