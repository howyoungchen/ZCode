import { Event } from "@zcode/rpc";
import {
  ServiceCollection,
  ICredentialService,
  IOAuthService,
  ICodingPlanSubscriptionService,
  ISettingService,
  ISystemService,
  ISourceServerWorkspaceService,
  ISkillsService,
  ISkillSyncService,
  IMcpSyncService,
  IPluginSyncService,
  IUserConfigSyncService,
  IPluginsService,
  IPluginManagementService,
  ICommandsService,
  IHooksService,
  ISubagentsService,
  IModelSelectionService,
  IMemoryService,
  IOutputStyleService,
  ISettingsSyncService,
  type IServiceAccessor,
  type ModelSelectionView,
  type ServiceDescriptor,
} from "@zcode/services";
import type { SourceServerConnectionState } from "@zcode/shared";

export function shouldDetachSourceSettingsAttachment(state: SourceServerConnectionState): boolean {
  // 只有 online generation 可继续服务设置，updating 也可能已经 dispose 旧连接。
  return state !== "online";
}

function projectSourceSettingsModelCatalog(view: ModelSelectionView): ModelSelectionView {
  return {
    revision: view.revision,
    providers: view.providers.map(({ config, ...provider }) => {
      const { access, api, logo } = config;
      return {
        ...provider,
        config: {
          logo,
          api: api?.type ? { type: api.type } : undefined,
          access:
            access?.type === "zhipu-account"
              ? {
                  type: access.type,
                  accountType: access.accountType,
                  mode: access.mode,
                  entitled: access.entitled,
                }
              : access && { type: access.type },
        },
      };
    }),
  };
}

/** 发布目标设备的用户设置服务和子智能体模型目录。 */
export function createSourceSettingsServiceCollection(
  services: IServiceAccessor | ServiceCollection,
): ServiceCollection {
  const read = <T>(descriptor: ServiceDescriptor<T>, get: (accessor: IServiceAccessor) => T): T =>
    services instanceof ServiceCollection ? services.get(descriptor) : get(services);
  // 远端「用户」缺少模型目录时，子智能体只能选继承。这里从同一设备发布只读目录并裁剪请求配置。
  const modelSelection = read(IModelSelectionService, (accessor) => accessor.modelSelectionService);
  return new ServiceCollection()
    .register(
      ICredentialService,
      read(ICredentialService, (accessor) => accessor.credentialService),
    )
    .register(
      IOAuthService,
      read(IOAuthService, (accessor) => accessor.oauthService),
    )
    .register(
      ICodingPlanSubscriptionService,
      read(ICodingPlanSubscriptionService, (accessor) => accessor.codingPlanSubscriptionService),
    )
    .register(
      ISettingService,
      read(ISettingService, (accessor) => accessor.settingService),
    )
    .register(
      ISystemService,
      read(ISystemService, (accessor) => accessor.systemService),
    )
    .register(
      ISourceServerWorkspaceService,
      read(ISourceServerWorkspaceService, (accessor) => accessor.sourceServerWorkspaceService),
    )
    .register(
      ISkillsService,
      read(ISkillsService, (accessor) => accessor.skillsService),
    )
    .register(
      ISkillSyncService,
      read(ISkillSyncService, (accessor) => accessor.skillSyncService),
    )
    .register(
      IMcpSyncService,
      read(IMcpSyncService, (accessor) => accessor.mcpSyncService),
    )
    .register(
      IPluginSyncService,
      read(IPluginSyncService, (accessor) => accessor.pluginSyncService),
    )
    .register(
      IUserConfigSyncService,
      read(IUserConfigSyncService, (accessor) => accessor.userConfigSyncService),
    )
    .register(
      IPluginsService,
      read(IPluginsService, (accessor) => accessor.pluginsService),
    )
    .register(
      IPluginManagementService,
      read(IPluginManagementService, (accessor) => accessor.pluginManagementService),
    )
    .register(
      ICommandsService,
      read(ICommandsService, (accessor) => accessor.commandsService),
    )
    .register(
      IHooksService,
      read(IHooksService, (accessor) => accessor.hooksService),
    )
    .register(
      ISubagentsService,
      read(ISubagentsService, (accessor) => accessor.subagentsService),
    )
    .register(IModelSelectionService, {
      getView: async () => projectSourceSettingsModelCatalog(await modelSelection.getView()),
      onDidChange: Event.map(modelSelection.onDidChange, projectSourceSettingsModelCatalog),
    })
    .register(
      IMemoryService,
      read(IMemoryService, (accessor) => accessor.memoryService),
    )
    .register(
      IOutputStyleService,
      read(IOutputStyleService, (accessor) => accessor.outputStyleService),
    )
    .register(
      ISettingsSyncService,
      read(ISettingsSyncService, (accessor) => accessor.settingsSyncService),
    );
}
