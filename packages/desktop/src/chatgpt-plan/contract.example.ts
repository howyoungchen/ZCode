import type { DesktopChatGptPlan } from "./contract.js";

export async function openChatGptPlanSettings(plan: DesktopChatGptPlan) {
  return plan.call("read");
}
