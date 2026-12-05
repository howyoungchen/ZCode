import type { IProviderSettingsService, ProviderSettingsView } from "@zcode/services";
import type { ProviderSettingsFormProvider } from "@/lib/providerSettingsFormTypes.js";

/**
 * 保存设置页明确维护的稀疏 Personal Overlay。
 */
export async function persistPersonalProvider(params: {
  provider: ProviderSettingsFormProvider;
  providerSettingsService: Pick<IProviderSettingsService, "savePersonalProviderOverlay">;
}): Promise<ProviderSettingsView> {
  const { basedOnRevision, providerId, providerNameUpdate, enabledUpdate } = params.provider;
  const {
    builtinModelIds: _builtinModelIds,
    personalModelIds: _modelIds,
    ...providerFields
  } = params.provider.personalConfig;
  return params.providerSettingsService.savePersonalProviderOverlay(
    providerId,
    structuredClone(providerFields),
    {
      ...(basedOnRevision === undefined ? {} : { basedOnRevision }),
      ...(providerNameUpdate === undefined ? {} : { providerName: providerNameUpdate }),
      ...(enabledUpdate === undefined ? {} : { enabled: enabledUpdate }),
    },
  );
}
