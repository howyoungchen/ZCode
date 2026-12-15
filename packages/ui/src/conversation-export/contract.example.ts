import { conversationExportKey } from "@/conversation-export/contract.js";

export const localConversationKey = conversationExportKey({
  workspacePath: "/workspace",
  sessionId: "example-session",
});
