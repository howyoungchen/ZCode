import type { DesktopLocalLlmRelay } from "./contract.js";

export function connectModelRelay(relay: DesktopLocalLlmRelay) {
  return relay.createChannel();
}
