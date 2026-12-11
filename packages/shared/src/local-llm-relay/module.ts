export const localLlmRelayContractModule = {
  id: "local-llm-relay-contract",
  requires: ["chatgpt-plan-contract"],
  provides: ["local-llm-relay-contract"],
  publicEntrypoints: ["contract.ts"],
} as const;
