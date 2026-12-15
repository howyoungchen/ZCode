export const conversationExportModule = {
  id: "conversation-export",
  requires: ["shared", "ui"],
  provides: ["conversation-export"],
  publicEntrypoints: ["index.ts", "contract.ts"],
} as const;
