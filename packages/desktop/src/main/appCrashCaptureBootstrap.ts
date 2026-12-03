import { logger } from "./logger.js";
import { initializeCrashCapture, type CrashCapturePaths } from "./desktopCrashCapture.js";

// desktopEarlyDataBaseDirBootstrap 注入 dataBaseDir 后配置本地 crashDumps。
// remoteCrashReporterEnabled=true 表示 ARMS 已接管远端 crash 上报，不再启动仅本地的 crashReporter。
export const crashCapturePaths: CrashCapturePaths = initializeCrashCapture(logger, true);
