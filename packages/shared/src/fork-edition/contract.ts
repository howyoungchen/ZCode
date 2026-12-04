/** 通用版发行策略。窗口、Host 和 CLI 使用同一份只读配置。 */
export const forkFeatures = Object.freeze({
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
  remoteFeatureRollouts: false,
  windowsComputerUse: true,
  dynamicWorkflowDefaultMode: "onDemand" as const,
});
