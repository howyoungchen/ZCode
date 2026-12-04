import type { ComputerUseRuntime } from "@zcode/zcode-cua";

export interface WindowsComputerUseRuntime extends ComputerUseRuntime {
  /** 调用账本撤销准入后，取消在途动作并等待本次桌面租约释放。可重复调用。 */
  closeCall(callId: string): Promise<void>;
}
