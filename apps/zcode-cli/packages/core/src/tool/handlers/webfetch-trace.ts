import {
  SessionEventType,
  type NetworkRequestStatusPayload,
  type TraceContext,
} from "@zcode/contracts";
import { resolveToolTraceContext, type ToolExecutionContext } from "../types.js";
import { WEBFETCH_TOOL_NAME } from "./webfetch-constants.js";

export async function emitNetworkRequestStatus(
  context: ToolExecutionContext,
  payload: NetworkRequestStatusPayload,
): Promise<void> {
  await context.emitEvent?.({
    id: crypto.randomUUID() as never,
    sessionId: context.sessionId,
    turnId: context.turnId,
    type: SessionEventType.NetworkRequestStatus,
    timestamp: new Date(),
    traceId: context.traceId,
    sequenceNumber: 0,
    payload,
  });
}

export function traceFromContext(context: ToolExecutionContext): TraceContext {
  const trace = resolveToolTraceContext(context);
  return {
    ...trace,
    attributes: {
      ...trace.attributes,
      toolCallId: context.toolCallId,
      toolName: WEBFETCH_TOOL_NAME,
    },
  };
}
