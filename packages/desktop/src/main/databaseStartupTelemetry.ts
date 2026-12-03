import type { DatabaseStartupState } from "@zcode/shared";
import { logger } from "./logger.js";

const terminalAttempts = new Set<string>();

/** 日志通过 Host 的聚合状态记录每次数据库启动的终态。 */
export function reportDatabaseStartupState(state: DatabaseStartupState): void {
  if (state.phase !== "ready" && state.phase !== "failed") return;
  if (terminalAttempts.has(state.attemptId)) return;
  if (terminalAttempts.size >= 128)
    terminalAttempts.delete(terminalAttempts.values().next().value!);
  terminalAttempts.add(state.attemptId);
  logger.info("[database-startup] terminal", {
    attemptId: state.attemptId,
    status: state.phase,
    durationMs: state.updatedAt - state.startedAt,
    errorCode: state.errorCode,
    disk: state.disk,
  });
}
