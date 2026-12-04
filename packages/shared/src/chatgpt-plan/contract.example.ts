import type { ChatGptPlanPlatformPort } from "./contract.js";

export function readChatGptPlanStatus(platform: ChatGptPlanPlatformPort) {
  return platform.call("read");
}
