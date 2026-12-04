import type { ComputerUseRuntimeContext } from "@zcode/zcode-cua";
import type { WindowsComputerUseRuntime } from "./contract.js";

export async function listApplicationsForLocalCall(
  runtime: WindowsComputerUseRuntime,
  context: ComputerUseRuntimeContext & { callId: string },
  signal: AbortSignal,
) {
  try {
    return await runtime.execute({ toolName: "list_apps", arguments: {}, context, signal });
  } finally {
    await runtime.closeCall(context.callId);
  }
}
