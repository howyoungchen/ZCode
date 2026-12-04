import { useEffect, useRef, useState } from "react";
import type { ZCodeBuiltinToolCatalogItem } from "@zcode/shared";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useServices } from "@/hooks/useServices.js";
import { useSettings } from "@/hooks/useSettingService.js";
import type { BuiltinToolPreference } from "./contract.js";

export function useBuiltinToolSettings() {
  const { settingService, zcodeAgentService } = useServices();
  const platform = usePlatform();
  const { settings, refresh } = useSettings();
  const [revision, setRevision] = useState(0);
  const preferencesKey = JSON.stringify([
    settings?.builtinToolDenylist,
    settings?.nativeSearchEnhancementsEnabled,
    settings?.dynamicWorkflowMode,
    revision,
  ]);
  const [read, setRead] = useState<{
    service: typeof zcodeAgentService;
    key: string;
    tools: ZCodeBuiltinToolCatalogItem[] | null;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const savingRef = useRef(false);
  const currentServiceRead = read?.service === zcodeAgentService ? read : null;
  const readIsCurrent = currentServiceRead?.key === preferencesKey;

  useEffect(() => {
    if (saving) return;
    let active = true;
    void (async () => {
      let tools: ZCodeBuiltinToolCatalogItem[] | null = null;
      try {
        const catalog = await zcodeAgentService.getBuiltinToolCatalog();
        // 断连的 Web 首页服务可能返回 undefined，只有有效目录才表示读成功。
        if (Array.isArray(catalog)) tools = catalog;
      } catch {
        // 保留已知的读取失败，交给设置页展示重试入口。
      }
      if (active) setRead({ service: zcodeAgentService, key: preferencesKey, tools });
    })();
    return () => {
      active = false;
    };
  }, [preferencesKey, saving, zcodeAgentService]);

  const update = async (change: BuiltinToolPreference) => {
    if (savingRef.current || !readIsCurrent || !currentServiceRead?.tools) return;
    savingRef.current = true;
    setSaving(true);
    setSaveFailed(false);
    try {
      if (!settingService.updateBuiltinToolPreference)
        throw new Error("Tool preferences unavailable");
      const builtinToolDenylist = await settingService.updateBuiltinToolPreference(change);
      platform.syncAppSettings?.({ builtinToolDenylist });
      await refresh();
    } catch {
      setSaveFailed(true);
    } finally {
      // 保存期间的偏好变化交给保存结束后的这次读取，避免捕获旧 key 的回执被 cleanup 取消。
      setRevision((previous) => previous + 1);
      savingRef.current = false;
      setSaving(false);
    }
  };

  return {
    tools: currentServiceRead?.tools ?? null,
    readFailed: readIsCurrent && currentServiceRead.tools === null,
    saving: saving || !readIsCurrent,
    saveFailed,
    update,
    retry: () => setRevision((previous) => previous + 1),
  };
}
