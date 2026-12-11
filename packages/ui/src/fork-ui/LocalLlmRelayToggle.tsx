import { useId, useState } from "react";
import { isProviderLocalLlmRelayEnabled } from "@zcode/shared/local-llm-relay";
import { Switch } from "@/components/ui/switch.js";
import { toast } from "@/components/ui/toast.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useSettings } from "@/hooks/useSettingService.js";
import { useBaseWorkspaceServices } from "@/hooks/useWorkspaceServices.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { logger } from "@/logger.js";

export function LocalLlmRelayToggle({ providerId }: { providerId: string }) {
  const platform = usePlatform();
  const { intl } = useZCodeIntl();
  const { settings, update } = useSettings({ services: useBaseWorkspaceServices() });
  const [saving, setSaving] = useState(false);
  const id = useId();
  if (!platform.syncAppSettings) return null;

  const save = async (enabled: boolean) => {
    setSaving(true);
    try {
      await update({ localLlmRelayProviders: { [providerId]: enabled } });
    } catch (error) {
      logger.warn("[settings] 保存供应商本机转发开关失败", { error: String(error) });
      toast(intl.formatMessage({ id: "settings.modelProvider.localLlmRelaySaveError" }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <label htmlFor={id} className="text-ui-base font-medium text-foreground">
          {intl.formatMessage({ id: "settings.modelProvider.localLlmRelay" })}
        </label>
        <p id={`${id}-description`} className="text-ui-sm text-foreground-subtle">
          {intl.formatMessage({ id: "settings.modelProvider.localLlmRelayDescription" })}
        </p>
      </div>
      <Switch
        id={id}
        data-testid={`local-llm-relay-${providerId}`}
        aria-describedby={`${id}-description`}
        checked={isProviderLocalLlmRelayEnabled(providerId, settings?.localLlmRelayProviders)}
        disabled={!settings || saving}
        onCheckedChange={(enabled) => void save(enabled)}
      />
    </div>
  );
}
