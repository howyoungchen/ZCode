import { BrowserWindow, ipcMain, type MessagePortMain } from "electron";
import { chatGptPlanActionSchema, chatGptPlanReadTokenSchema } from "@zcode/shared/chatgpt-plan";
import type { DesktopChatGptPlan } from "./contract.js";

export { ChatGptPlanAccount } from "./account.js";
export type { DesktopChatGptPlan } from "./contract.js";

// 此 Port 只在本机 Window Host 创建时由 Main 转移。设置 IPC 只接受下方的有限 UI 操作。
export function exposeChatGptPlanToHost(port: MessagePortMain, account: DesktopChatGptPlan) {
  let closed = false;
  const send = (message: unknown) => {
    if (closed) return;
    try {
      port.postMessage(message);
    } catch {
      // Host 可在状态广播与 postMessage 之间退出。只释放它自己的订阅。
      dispose();
    }
  };
  const publish = (status: Awaited<ReturnType<DesktopChatGptPlan["call"]>>) => {
    send({ type: "catalog", catalog: status.catalog });
  };
  const unsubscribe = account.onDidChange(publish);
  const dispose = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    port.off("message", onMessage);
    port.off("close", dispose);
    port.close();
  };
  const onMessage = ({ data }: { data: unknown }) => {
    const parsed = chatGptPlanReadTokenSchema.safeParse(data);
    if (!parsed.success) return;
    const { requestId, providerId, modelId, rejectedTokenFingerprint } = parsed.data;
    void account
      .authorize(providerId, modelId, rejectedTokenFingerprint)
      .catch(() => undefined)
      .then((token) => {
        send({ type: "authorization", requestId, token });
      });
  };
  port.on("message", onMessage);
  port.on("close", dispose);
  port.start();
  void account
    .call("read")
    .then(publish)
    .catch(() => {});
  return dispose;
}

export function registerChatGptPlanIpc(options: {
  account: DesktopChatGptPlan;
  actionChannel: string;
  changeChannel: string;
  getWindows: () => BrowserWindow[];
}) {
  ipcMain.handle(options.actionChannel, (event, action: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (
      !window ||
      event.senderFrame !== event.sender.mainFrame ||
      !options.getWindows().includes(window)
    )
      throw new Error("ChatGPT plan settings require a local application window.");
    return options.account.call(chatGptPlanActionSchema.parse(action));
  });
  options.account.onDidChange((status) => {
    for (const window of options.getWindows()) {
      try {
        if (!window.webContents.isDestroyed())
          window.webContents.send(options.changeChannel, status);
      } catch {
        // 窗口可能在检查后关闭，继续投递给其他窗口。
      }
    }
  });
}
