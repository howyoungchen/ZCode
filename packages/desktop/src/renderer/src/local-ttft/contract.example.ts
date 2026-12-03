import { initializeDesktopLocalTtft } from "./contract.js";

export function installLocalTtft(): () => void {
  return initializeDesktopLocalTtft();
}
