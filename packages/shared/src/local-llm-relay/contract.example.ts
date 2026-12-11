import { CHATGPT_PLAN_PROVIDER_ID, isProviderLocalLlmRelayEnabled } from "./contract.js";

export const chatGptPlanRelayDefault = isProviderLocalLlmRelayEnabled(CHATGPT_PLAN_PROVIDER_ID);
