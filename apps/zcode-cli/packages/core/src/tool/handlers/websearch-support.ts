import type { TraceContext } from "@zcode/contracts";
import { resolveToolTraceContext, type ToolExecutionContext } from "../types.js";

const WEBSEARCH_TOOL_NAME = "WebSearch";

export function webSearchTraceFromContext(context: ToolExecutionContext): TraceContext {
  const trace = resolveToolTraceContext(context);
  return {
    ...trace,
    attributes: {
      ...trace.attributes,
      toolCallId: context.toolCallId,
      toolName: WEBSEARCH_TOOL_NAME,
    },
  };
}
