import { logger } from "./logger.js";
import { initializeCrashCapture, type CrashCapturePaths } from "./desktopCrashCapture.js";

// desktopEarlyDataBaseDirBootstrap 注入 dataBaseDir 后配置本地 crashDumps。
// ARMS 已移除，必须在应用启动时显式启用 Crashpad 本地采集。
export const crashCapturePaths: CrashCapturePaths = initializeCrashCapture(logger, false);
