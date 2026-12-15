export interface ConversationExportTarget {
  workspacePath: string;
  workspaceIdentity?: string;
  remoteSessionId?: string;
  sessionId: string;
}

export type ConversationExportFormat = "md" | "pdf";

export function conversationExportKey(target: ConversationExportTarget): string {
  return JSON.stringify([
    target.workspaceIdentity?.trim() || target.workspacePath,
    target.remoteSessionId,
    target.sessionId,
  ]);
}
