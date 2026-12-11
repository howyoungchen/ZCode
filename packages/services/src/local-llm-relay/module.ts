export const remoteLocalLlmRelayModule = {
  id: "remote-local-llm-relay",
  requires: ["chatgpt-plan-contract", "local-llm-relay-contract", "rpc"],
  provides: ["remote-local-llm-relay"],
  publicEntrypoints: ["index.ts", "contract.ts"],
} as const;
