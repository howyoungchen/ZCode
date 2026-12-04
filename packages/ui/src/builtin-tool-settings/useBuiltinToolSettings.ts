import { useCallback, useEffect, useRef, useState } from "react";
import type { ZCodeBuiltinToolCatalogItem } from "@zcode/shared";
import { useServices } from "@/hooks/useServices.js";
import { useSettings } from "@/hooks/useSettingService.js";
import type { BuiltinToolPreference } from "./contract.js";

export function useBuiltinToolSettings() {
  const { settingService, zcodeAgentService } = useServices();
  const { settings } = useSettings();
  const preferencesKey = JSON.stringify([
    settings?.builtinToolDenylist,
    settings?.nativeSearchEnhancementsEnabled,
    settings?.dynamicWorkflowMode,
  ]);
  const [tools, setTools] = useState<ZCodeBuiltinToolCatalogItem[] | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const pendingRead = useRef<{ key: string } | null>(null);
  const savingRef = useRef(false);

  const reload = useCallback(
    async (key: string) => {
      const request = { key };
      pendingRead.current = request;
      setReadFailed(false);
      try {
        const catalog = await zcodeAgentService.getBuiltinToolCatalog();
        if (pendingRead.current === request) setTools(catalog);
      } catch {
        if (pendingRead.current === request) setReadFailed(true);
      }
    },
    [zcodeAgentService],
  );

  useEffect(() => {
    if (!savingRef.current) void reload(preferencesKey);
    return () => {
      if (pendingRead.current?.key === preferencesKey) pendingRead.current = null;
    };
  }, [reload, preferencesKey]);

  const update = async (change: BuiltinToolPreference) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaveFailed(false);
    try {
      if (!settingService.updateBuiltinToolPreference)
        throw new Error("Tool preferences unavailable");
      await settingService.updateBuiltinToolPreference(change);
      // 目录自身包含保存后的配置，直接读取一次。旧的设置快照和 revision 会各触发一次拉取。
      await reload(preferencesKey);
    } catch {
      setSaveFailed(true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return {
    tools,
    readFailed,
    saving,
    saveFailed,
    update,
    retry: () => reload(preferencesKey),
  };
}
