export const desktopLocalLlmRelayModule = {
  id: "desktop-local-llm-relay",
  requires: ["chatgpt-plan-contract", "local-llm-relay-contract", "rpc", "services", "shared"],
  provides: ["desktop-local-llm-relay"],
  publicEntrypoints: ["index.ts", "contract.ts"],
} as const;
