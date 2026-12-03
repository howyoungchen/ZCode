import { z } from "zod";

/** 设置写入、协议与 CLI 用户指令读取共用的 UTF-8 字节上限。 */
export const USER_INSTRUCTIONS_MAX_BYTES = 100 * 1024;

/** saveUserInstructions 拒绝超限内容时抛出的错误码。 */
export const USER_INSTRUCTIONS_TOO_LARGE_ERROR_CODE = "user_instructions_too_large";

export const SYSTEM_PROMPT_MODES = ["append", "replace"] as const;
export const systemPromptCustomizationSchema = z.strictObject({
  mode: z.enum(SYSTEM_PROMPT_MODES),
  content: z
    .string()
    .refine((content) => new TextEncoder().encode(content).length <= USER_INSTRUCTIONS_MAX_BYTES),
});
export type SystemPromptCustomization = z.infer<typeof systemPromptCustomizationSchema>;
export const DEFAULT_SYSTEM_PROMPT_CUSTOMIZATION: Readonly<SystemPromptCustomization> =
  Object.freeze({
    mode: "append",
    content: "",
  });
export const APP_SYSTEM_PROMPT_ENTRY = "runtime/app_system_prompt";

export interface ProjectInstructionsTarget {
  workspacePath: string;
  workspaceIdentity?: string;
}
