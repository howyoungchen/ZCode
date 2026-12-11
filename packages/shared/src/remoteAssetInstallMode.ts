import { forkFeatures } from "./fork-edition/index.js";

export const REMOTE_ASSET_INSTALL_MODES = ["local-download-upload", "remote-download"] as const;

export type RemoteAssetInstallMode = (typeof REMOTE_ASSET_INSTALL_MODES)[number];

export const DEFAULT_REMOTE_ASSET_INSTALL_MODE: RemoteAssetInstallMode = "local-download-upload";

export function normalizeRemoteAssetInstallMode(
  mode?: RemoteAssetInstallMode | null,
): RemoteAssetInstallMode {
  // 历史 Profile 和 IPC 仍接受两种值，执行时由发行策略决定能否远端下载。
  return forkFeatures.officialSourceServerDownloads && mode === "remote-download"
    ? mode
    : DEFAULT_REMOTE_ASSET_INSTALL_MODE;
}
