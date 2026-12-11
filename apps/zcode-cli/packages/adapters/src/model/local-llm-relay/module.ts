export const cliLocalLlmRelayModule = {
  id: "cli-local-llm-relay",
  requires: ["chatgpt-plan-contract", "local-llm-relay-contract", "provider", "zcode-cli"],
  provides: ["cli-local-llm-relay"],
  publicEntrypoints: ["local-llm-relay-fetch.ts", "contract.ts"],
} as const;
