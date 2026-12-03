import type { NetworkObservation } from "@zcode/rpc";
import {
  flushInterfaceNetworkStats,
  recordNetworkObservation,
  resetNetworkTelemetryAggregator,
} from "./networkTelemetryAggregator.js";
import { desktopRuntimeEnv } from "./desktopRuntimeEnv.js";

/** 与资源指标对齐：开发 1min、生产 5min 聚合日志 */
export const NETWORK_REPORT_INTERVAL_MS = desktopRuntimeEnv === "development" ? 60_000 : 300_000;

interface NetworkLogger {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
}

let reportTimer: ReturnType<typeof setInterval> | null = null;

function flushNetworkReports(logger: NetworkLogger): void {
  const stats = flushInterfaceNetworkStats();
  if (stats.length === 0) {
    return;
  }

  logger.info(`[network] perf_network flushed interfaces=${stats.length}`);
}

export function ingestHostNetworkObservations(observations: NetworkObservation[]): void {
  for (const observation of observations) {
    recordNetworkObservation(observation);
  }
}

/** 远控 relay WebSocket：接口维度固定为 web_remote_control.relay */
export const WEB_REMOTE_RELAY_INTERFACE = "web_remote_control.relay";

export function noteWebRemoteRelayConnectAttempt(
  durationMs: number,
  ok: boolean,
  options?: { error?: unknown; attempt?: number },
): void {
  recordNetworkObservation({
    transport: "websocket",
    interface: WEB_REMOTE_RELAY_INTERFACE,
    durationMs: Math.max(0, Math.round(durationMs)),
    ok,
    errorKind: ok ? undefined : classifyWsError(options?.error),
    attempt: options?.attempt ?? 1,
  });
}

export function noteWebRemoteRelayReconnect(): void {
  recordNetworkObservation({
    transport: "websocket",
    interface: WEB_REMOTE_RELAY_INTERFACE,
    durationMs: 0,
    ok: false,
    errorKind: "connection_reset",
    attempt: 2,
  });
}

function classifyWsError(error: unknown): string {
  const message =
    error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  if (message.includes("timeout") || message.includes("timed out")) {
    return "timeout";
  }
  if (message.includes("dns") || message.includes("getaddrinfo")) {
    return "dns_failure";
  }
  return "connection_reset";
}

export function registerDesktopNetworkTelemetry(logger: NetworkLogger): void {
  stopDesktopNetworkTelemetry();
  resetNetworkTelemetryAggregator();

  reportTimer = setInterval(() => {
    try {
      flushNetworkReports(logger);
    } catch (error) {
      logger.warn("[network] diagnostic aggregation failed:", error);
    }
  }, NETWORK_REPORT_INTERVAL_MS);

  logger.info(`[network] diagnostics started interval=${NETWORK_REPORT_INTERVAL_MS}ms`);
}

export function stopDesktopNetworkTelemetry(): void {
  if (reportTimer) {
    clearInterval(reportTimer);
    reportTimer = null;
  }
}
