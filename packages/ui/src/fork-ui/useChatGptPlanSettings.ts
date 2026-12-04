import { useEffect, useRef, useState } from "react";
import type { ChatGptPlanAction, ChatGptPlanPlatformPort } from "@zcode/shared/chatgpt-plan";
import type { ChatGptPlanSettingsState } from "./contract.js";

const EMPTY_VIEW = { failed: false, pending: new Set<ChatGptPlanAction>() };

type SettingsView = Omit<ChatGptPlanSettingsState, "request">;
interface SettingsObserver {
  port: ChatGptPlanPlatformPort;
  revision: number;
  actions: Set<ChatGptPlanAction>;
  update(patch: Partial<SettingsView>): void;
}

export function useChatGptPlanSettings(
  port: ChatGptPlanPlatformPort | undefined,
): ChatGptPlanSettingsState {
  const observer = useRef<SettingsObserver | null>(null);
  const [view, setView] = useState<SettingsView & { port: ChatGptPlanPlatformPort }>();

  useEffect(() => {
    if (!port) return;
    const owner: SettingsObserver = {
      port,
      revision: 0,
      actions: new Set(),
      update(patch) {
        if (observer.current !== owner) return;
        setView((previous) => ({
          ...(previous?.port === port ? previous : EMPTY_VIEW),
          ...patch,
          port,
        }));
      },
    };
    observer.current = owner;
    setView({ ...EMPTY_VIEW, port });
    const unsubscribe = port.onDidChange((status) => {
      owner.revision += 1;
      owner.update({ status, failed: false });
    });
    // Main 广播是最新快照，延迟的 read 或操作回执不能覆盖已应用的广播。
    void port.call("read").then(
      (status) => {
        if (owner.revision === 0) owner.update({ status });
      },
      () => {
        if (owner.revision === 0) owner.update({ failed: true });
      },
    );
    return () => {
      observer.current = null;
      unsubscribe();
    };
  }, [port]);

  async function request(action: ChatGptPlanAction) {
    const owner = observer.current;
    // 同步登记防连击。浏览器授权期间仍允许独立的取消操作。
    if (
      !owner ||
      owner.port !== port ||
      owner.actions.has(action) ||
      (owner.actions.size > 0 && action !== "cancel")
    )
      return;
    owner.actions.add(action);
    owner.update({ pending: new Set(owner.actions), failed: false });
    const previousRevision = owner.revision;
    try {
      const status = await owner.port.call(action);
      if (owner.revision === previousRevision) owner.update({ status });
    } catch {
      if (owner.revision === previousRevision) owner.update({ failed: true });
    } finally {
      owner.actions.delete(action);
      owner.update({ pending: new Set(owner.actions) });
    }
  }

  return { ...(view && view.port === port ? view : EMPTY_VIEW), request };
}
