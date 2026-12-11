import type { RemoteLocalLlmRelayHub } from "./contract.js";

export function readDesktopRelayCatalog(hub: RemoteLocalLlmRelayHub) {
  return hub.getCatalog();
}
