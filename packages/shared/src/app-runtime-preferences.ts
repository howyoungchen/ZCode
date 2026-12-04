import { z } from "zod";

export const appToolSearchModeSchema = z.enum(["auto", "local", "off"]);
export type AppToolSearchMode = z.infer<typeof appToolSearchModeSchema>;
/**
 * App 设置缺省的 ToolSearch 模式：设置 schema、Host 偏好响应与设置页初始显示都读这一处。
 * 独立 CLI 不读 App 设置，默认值另行定义；旧 Host 协议响应缺字段时仍按 off 解析。
 */
export const DEFAULT_APP_TOOL_SEARCH_MODE: AppToolSearchMode = "off";

export const APP_RUNTIME_PREFERENCES_CHANGED_BROADCAST_CHANNEL = "settings:app-runtime-preferences";
export const ASK_USER_QUESTION_E2E_CLOCK_SCALE_ENV = "ZCODE_E2E_ASK_USER_QUESTION_CLOCK_SCALE";

export const appRuntimePreferencesChangedBroadcastPayloadSchema = z
  .object({
    askUserQuestionAutoResolutionEnabled: z.boolean(),
    modelIoFullRetentionEnabled: z.boolean().default(false),
    pluginAutoRecommendationEnabled: z.boolean().default(false),
  })
  .strict();

export type AppRuntimePreferencesChangedBroadcastPayload = z.infer<
  typeof appRuntimePreferencesChangedBroadcastPayloadSchema
>;
export const builtinToolNameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/);
export const builtinToolDenylistSchema = z.array(builtinToolNameSchema);

export const INTERNAL_BUILTIN_TOOL_NAMES: ReadonlySet<string> = new Set([
  "ToolSearch",
  "DeferredToolCall",
  "WaitForMcpServers",
  "RespondToCoordinator",
  "submit_result",
  "escalate",
]);

export const configurableBuiltinToolNameSchema = builtinToolNameSchema.refine(
  (name) => !INTERNAL_BUILTIN_TOOL_NAMES.has(name),
  "Internal tool preference",
);

export const builtinToolPreferenceChangeSchema = z.union([
  z.strictObject({ name: configurableBuiltinToolNameSchema, enabled: z.boolean() }),
  z.strictObject({ reset: z.literal(true) }),
]);

export const BUILTIN_TOOL_DENYLIST_ENTRY = "runtime/builtin_tool_denylist";
