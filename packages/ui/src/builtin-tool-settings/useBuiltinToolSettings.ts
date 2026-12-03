import { useEffect, useState } from "react";
import type { ZCodeBuiltinToolCatalogItem } from "@zcode/shared";
import { useServices } from "@/hooks/useServices.js";
import { useSettings } from "@/hooks/useSettingService.js";
import type { BuiltinToolPreference } from "./contract.js";

export function useBuiltinToolSettings() {
  const { settingService, zcodeAgentService } = useServices();
  const { settings, refresh } = useSettings();
  const preferencesKey = JSON.stringify([
    settings?.builtinToolDenylist,
    settings?.nativeSearchEnhancementsEnabled,
    settings?.dynamicWorkflowMode,
  ]);
  const [tools, setTools] = useState<ZCodeBuiltinToolCatalogItem[] | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setReadFailed(false);
    void zcodeAgentService.getBuiltinToolCatalog().then(
      (catalog) => {
        if (!cancelled) setTools(catalog);
      },
      () => {
        if (!cancelled) setReadFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [zcodeAgentService, preferencesKey, revision]);

  const update = async (change: BuiltinToolPreference) => {
    setSaving(true);
    setSaveFailed(false);
    try {
      if (!settingService.updateBuiltinToolPreference)
        throw new Error("Tool preferences unavailable");
      await settingService.updateBuiltinToolPreference(change);
      await refresh();
      setRevision((value) => value + 1);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return {
    tools,
    readFailed,
    saving,
    saveFailed,
    update,
    retry: () => setRevision((value) => value + 1),
  };
}
