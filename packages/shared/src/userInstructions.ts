import { z } from "zod";

/** 设置写入、协议与 CLI 用户指令读取共用的 UTF-8 字节上限。 */
export const USER_INSTRUCTIONS_MAX_BYTES = 100 * 1024;

/** saveUserInstructions 拒绝超限内容时抛出的错误码。 */
export const USER_INSTRUCTIONS_TOO_LARGE_ERROR_CODE = "user_instructions_too_large";

export const APP_PROMPT_MAX_BYTES = 100 * 1024;
const promptTextSchema = z
  .string()
  .refine((content) => new TextEncoder().encode(content).length <= APP_PROMPT_MAX_BYTES);

export const appPromptPreferencesSchema = z.strictObject({
  systemPrompt: promptTextSchema.refine((content) => content.trim().length > 0).nullable(),
});
export type AppPromptPreferences = z.infer<typeof appPromptPreferencesSchema>;
export const DEFAULT_APP_PROMPT_PREFERENCES: Readonly<AppPromptPreferences> = Object.freeze({
  systemPrompt: null,
});

/** 已保存的三字段格式仍可读取，用户消息恢复原始组装规则。 */
export const appPromptPreferencesReadSchema = appPromptPreferencesSchema
  .extend({
    userPrefix: z.string().optional(),
    userSuffix: z.string().optional(),
  })
  .transform(({ systemPrompt }) => ({ systemPrompt }));

/** 兼容曾经由 App 配置或存入会话的系统提示词。 */
export const systemPromptCustomizationSchema = z.strictObject({
  mode: z.enum(["append", "replace"]),
  content: promptTextSchema,
});
export const storedAppPromptPreferencesSchema = z.union([
  appPromptPreferencesReadSchema,
  systemPromptCustomizationSchema,
]);
export type StoredAppPromptPreferences = z.infer<typeof storedAppPromptPreferencesSchema>;
export const APP_SYSTEM_PROMPT_ENTRY = "runtime/app_system_prompt";
