export const OFFICIAL_SITE_PLUGIN_ID = "zcode-site@zcode-plugins-official";

export interface ForkFeatures {
  readonly officialAccount: boolean;
  readonly codingPlan: boolean;
  readonly chatGptPlan: boolean;
  readonly rewards: boolean;
  readonly marketing: boolean;
  readonly automaticOccupationOnboarding: boolean;
  readonly conversationSharing: boolean;
  readonly highspeed: boolean;
  readonly offPeak: boolean;
  readonly cloudFeedback: boolean;
  readonly relayRemoteControl: boolean;
  readonly forceUpdate: boolean;
  readonly officialAutoUpdate: boolean;
  readonly officialSourceServerDownloads: boolean;
  readonly officialSitePlugin: boolean;
  readonly remoteFeatureRollouts: boolean;
  readonly windowsComputerUse: boolean;
  readonly dynamicWorkflowDefaultMode: "disabled" | "onDemand" | "alwaysOn";
}

/** 通用版发行策略。窗口、Host 和 CLI 使用同一份只读配置。 */
export const forkFeatures: ForkFeatures = Object.freeze({
  officialAccount: false,
  codingPlan: false,
  chatGptPlan: true,
  rewards: false,
  marketing: false,
  automaticOccupationOnboarding: false,
  conversationSharing: false,
  highspeed: false,
  offPeak: false,
  cloudFeedback: false,
  relayRemoteControl: false,
  forceUpdate: false,
  officialAutoUpdate: false,
  officialSourceServerDownloads: false,
  officialSitePlugin: false,
  remoteFeatureRollouts: false,
  windowsComputerUse: true,
  dynamicWorkflowDefaultMode: "onDemand",
});
