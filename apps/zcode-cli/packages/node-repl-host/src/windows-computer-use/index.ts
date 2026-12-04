import { randomUUID } from "node:crypto";
import { isRemoteWorkspaceIdentity } from "@zcode/shared/remote-workspace-identity";
import type { ComputerUseRuntimeContext, ComputerUseRuntimeExecuteInput } from "@zcode/zcode-cua";
import type { WindowsComputerUseRuntime } from "./contract.js";
import {
  errorResult,
  isAbortError,
  jsonBlock,
  WindowsComputerUseError,
  type ComputerUseResult,
} from "./error.js";
import {
  acquireWindowsDesktopLease,
  loadWindowsDriver,
  type ReleaseDesktopLease,
  type WindowsDriver,
} from "./native.js";
import { parseTool, runTool, type ToolSession } from "./tools.js";

interface ActiveCall extends ToolSession {
  id: string;
  owner: string;
  controller: AbortController;
  driver?: WindowsDriver;
  release?: ReleaseDesktopLease;
  pending?: Promise<ComputerUseResult>;
  closing?: Promise<void>;
}

export function createWindowsComputerUseRuntime({
  loadDriver = loadWindowsDriver,
  acquireLease = acquireWindowsDesktopLease,
  onDriverError,
}: {
  loadDriver?: () => Promise<WindowsDriver>;
  acquireLease?: () => Promise<ReleaseDesktopLease>;
  onDriverError?: (code: string, errorName: string) => void;
} = {}): WindowsComputerUseRuntime {
  let active: ActiveCall | undefined;
  let driverPromise: Promise<WindowsDriver> | undefined;
  let disposal: Promise<void> | undefined;
  let disposed = false;
  const stopped = new Set<string>();

  const driverForCall = () => {
    driverPromise ??= loadDriver().catch((error: unknown) => {
      driverPromise = undefined;
      if (error instanceof WindowsComputerUseError) throw error;
      throw new WindowsComputerUseError(
        "HELPER_UNAVAILABLE",
        "The bundled Windows Computer Use driver could not be loaded.",
        false,
        { cause: error },
      );
    });
    return driverPromise;
  };

  const release = (call: ActiveCall): Promise<void> => {
    call.closing ??= (async () => {
      call.controller.abort();
      await call.pending?.catch(() => undefined);
      try {
        await call.driver?.closeSession(call.session);
      } catch {
        // SDK 会话可能在启动失败或取消时已结束，桌面租约仍须释放。
      } finally {
        try {
          await call.release?.();
        } finally {
          if (active === call) active = undefined;
        }
      }
    })();
    return call.closing;
  };

  return {
    async execute({ context, signal, toolName, arguments: args }: ComputerUseRuntimeExecuteInput) {
      try {
        const callId = context.callId;
        if (!callId || !isLocalDesktopMainAgent(context)) {
          throw new WindowsComputerUseError(
            "NOT_AUTHORIZED",
            "Computer Use is only available to a local Windows desktop conversation.",
          );
        }
        if (disposed || signal?.aborted || stopped.has(callId)) {
          throw stoppedError();
        }
        const tool = parseTool(toolName, args);
        if (tool.name === "stop_computer_control") {
          stopped.add(callId);
          if (active?.id === callId) await release(active);
          return { content: [jsonBlock({ stopped: true })] };
        }

        const owner = ownerKey(context);
        if (
          active &&
          (active.id !== callId || active.owner !== owner || active.pending || active.closing)
        ) {
          throw new WindowsComputerUseError(
            "CONTROLLER_BUSY",
            "Another Computer Use operation owns the Windows desktop.",
          );
        }
        const call = (active ??= {
          id: callId,
          owner,
          controller: new AbortController(),
          session: randomUUID(),
        });
        const operationSignal = signal
          ? AbortSignal.any([signal, call.controller.signal])
          : call.controller.signal;
        const operation = (async () => {
          call.release ??= await acquireLease();
          operationSignal.throwIfAborted();
          call.driver ??= await driverForCall();
          return await runTool(tool, call.driver, call, operationSignal);
        })();
        call.pending = operation;
        try {
          return await operation;
        } catch (error) {
          if (error instanceof WindowsComputerUseError && error.cause instanceof Error) {
            onDriverError?.(error.code, error.cause.name);
          }
          return errorResult(
            (isAbortError(error) || operationSignal.aborted) &&
              !(error instanceof WindowsComputerUseError && error.actionSent)
              ? stoppedError()
              : error,
          );
        } finally {
          delete call.pending;
          // 驱动初始化失败后没有可结算的 SDK 会话，立即归还已取得的桌面租约。
          if (!call.driver) await release(call);
        }
      } catch (error) {
        return errorResult(error);
      }
    },
    async closeSession(context) {
      if (active?.owner === ownerKey(context)) await release(active);
    },
    async closeCall(callId) {
      try {
        if (active?.id === callId) await release(active);
      } finally {
        stopped.delete(callId);
      }
    },
    dispose() {
      disposed = true;
      disposal ??= (async () => {
        if (active) await release(active);
        stopped.clear();
        const driver = await driverPromise?.catch(() => undefined);
        await driver?.dispose();
      })();
      return disposal;
    },
  };
}

function ownerKey(context: ComputerUseRuntimeContext): string {
  return JSON.stringify([
    context.workspaceIdentity?.trim() || context.workspacePath || context.workspaceKey,
    context.sessionId,
  ]);
}

function isLocalDesktopMainAgent(context: ComputerUseRuntimeContext): boolean {
  return (
    context.runtimeScope === "main" &&
    context.clientMode === "desktop-continuous" &&
    context.deliveryKind === "desktop-continuous" &&
    !context.remoteSessionId &&
    !isRemoteWorkspaceIdentity(context.workspaceIdentity?.trim() || context.workspaceKey)
  );
}

function stoppedError() {
  return new WindowsComputerUseError("CONTROL_STOPPED", "Computer Use has stopped for this call.");
}
