import { createLocalLlmRelayFetch } from "./local-llm-relay-fetch.js";

export const localOnlyTestFetch = createLocalLlmRelayFetch(
  globalThis.fetch,
  {
    providerId: "example",
    modelId: "example-model",
    chatGptPlan: false,
    chatGptPlanSentinel: false,
  },
  {},
);
