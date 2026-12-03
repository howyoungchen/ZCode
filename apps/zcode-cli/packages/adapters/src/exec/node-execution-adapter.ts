import type { ExecutionPort } from "@zcode/contracts";
import { NodeExecutionAdapterLifecycle as NodeExecutionAdapter } from "./node-execution-adapter-lifecycle.js";
import type { NodeExecutionAdapterOptions } from "./execution-adapter-types.js";

export { NodeExecutionAdapter };

export function createNodeExecutionAdapter(
  options: NodeExecutionAdapterOptions = {},
): ExecutionPort {
  return new NodeExecutionAdapter(options);
}
