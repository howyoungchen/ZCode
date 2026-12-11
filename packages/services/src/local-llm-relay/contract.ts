import type { IChannel, IDisposable } from "@zcode/rpc";
import type { ChatGptPlanHostPort } from "@zcode/shared/chatgpt-plan";

export interface RemoteLocalLlmRelayHub extends Pick<
  ChatGptPlanHostPort,
  "getCatalog" | "onDidChange"
> {
  attach(connectionId: string, channel: IChannel): IDisposable;
  getCommandGrant(connectionId: string): string | undefined;
  isChatGptPlanActive(grant: string, providerId?: string): boolean;
  setLoopbackPort(port: number): void;
  getAgentEnv(): Promise<Readonly<Record<string, string>>>;
  handlePolicyRequest(request: Request): Response;
  handleFetchRequest(request: Request): Promise<Response>;
}
