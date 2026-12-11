import type { IDisposable, IServerChannel } from "@zcode/rpc";
import type { ISettingService } from "@zcode/services";
import type { AppSettings } from "@zcode/shared";
import type { ChatGptPlanHostPort } from "@zcode/shared/chatgpt-plan";

export interface DesktopLocalLlmRelayOptions {
  settings: Pick<ISettingService, "get"> & {
    onDidUpdate?(listener: (event: { keys: readonly (keyof AppSettings)[] }) => void): () => void;
  };
  chatGptPlan?: ChatGptPlanHostPort;
  fetch?: typeof fetch;
}

export interface DesktopLocalLlmRelayChannel extends IDisposable {
  readonly channel: IServerChannel;
}

export interface DesktopLocalLlmRelay extends IDisposable {
  createChannel(): DesktopLocalLlmRelayChannel;
  refreshSettings(): Promise<void>;
}
