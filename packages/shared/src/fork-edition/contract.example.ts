import { forkFeatures } from "./index.js";

export function showRelayControl(platformSupportsRelay: boolean): boolean {
  return forkFeatures.relayRemoteControl && platformSupportsRelay;
}
