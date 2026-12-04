import type { ComputerUseRuntime } from "@zcode/zcode-cua";

export type ComputerUseResult = Awaited<ReturnType<ComputerUseRuntime["execute"]>>;

export class WindowsComputerUseError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly actionSent = false,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function errorResult(error: unknown): ComputerUseResult {
  const problem =
    error instanceof WindowsComputerUseError
      ? error
      : new WindowsComputerUseError(
          "INTERNAL",
          "Windows Computer Use could not complete the request.",
        );
  const receipt = {
    code: problem.code,
    message: problem.message,
    action_sent: problem.actionSent,
    dispatch_status: problem.actionSent ? "possibly_sent" : "not_sent",
  };
  return { isError: true, structuredContent: receipt, content: [jsonBlock(receipt)] };
}

export function jsonBlock(value: unknown) {
  return { type: "text" as const, text: JSON.stringify(value) };
}
