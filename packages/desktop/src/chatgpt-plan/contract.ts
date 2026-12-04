import type { ChatGptPlanAction, ChatGptPlanStatus } from "@zcode/shared/chatgpt-plan";

export interface DesktopChatGptPlan {
  call(action: ChatGptPlanAction): Promise<ChatGptPlanStatus>;
  onDidChange(listener: (status: ChatGptPlanStatus) => void): () => void;
  authorize(
    providerId: string,
    modelId: string,
    rejectedTokenFingerprint?: string,
  ): Promise<string>;
}
