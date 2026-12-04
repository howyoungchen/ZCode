import { randomUUID } from "node:crypto";
import {
  chatGptPlanHostMessageSchema,
  chatGptPlanUnavailableMessage,
  type ChatGptPlanCatalog,
  type ChatGptPlanHostPort,
} from "@zcode/shared/chatgpt-plan";
import type { MessagePortMain } from "electron";

const AUTHORIZATION_TIMEOUT_MS = 40_000;

// utilityProcess 的 Electron.MessagePortMain 只接收本进程父端传来的 capability。
export function connectChatGptPlanHost(port: MessagePortMain): ChatGptPlanHostPort {
  let catalog: ChatGptPlanCatalog | undefined;
  let closed = false;
  const listeners = new Set<() => void>();
  const pending = new Map<string, (token?: string) => void>();
  const publish = (next?: ChatGptPlanCatalog) => {
    if (catalog?.revision === next?.revision) return;
    catalog = next;
    for (const listener of listeners) listener();
  };
  port.on("message", ({ data }) => {
    const message = chatGptPlanHostMessageSchema.safeParse(data);
    if (!message.success) return;
    if (message.data.type === "catalog") publish(message.data.catalog);
    else pending.get(message.data.requestId)?.(message.data.token);
  });
  port.on("close", () => {
    closed = true;
    for (const finish of pending.values()) finish();
    publish();
    listeners.clear();
  });
  port.start();
  return {
    getCatalog: () => catalog,
    onDidChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    authorize(providerId, modelId, rejectedTokenFingerprint) {
      if (closed || providerId !== catalog?.providerId)
        return Promise.reject(new Error(chatGptPlanUnavailableMessage()));
      const requestId = randomUUID();
      return new Promise<string>((resolve, reject) => {
        const finish = (token?: string) => {
          pending.delete(requestId);
          clearTimeout(timeout);
          if (token && providerId === catalog?.providerId) resolve(token);
          else reject(new Error(chatGptPlanUnavailableMessage()));
        };
        const timeout = setTimeout(finish, AUTHORIZATION_TIMEOUT_MS);
        timeout.unref();
        pending.set(requestId, finish);
        try {
          port.postMessage({ requestId, providerId, modelId, rejectedTokenFingerprint });
        } catch {
          finish();
        }
      });
    },
  };
}
