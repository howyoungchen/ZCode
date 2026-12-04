import { BrowserWindow, ipcMain, type MessagePortMain } from "electron";
import { chatGptPlanActionSchema, chatGptPlanReadTokenSchema } from "@zcode/shared/chatgpt-plan";
import type { DesktopChatGptPlan } from "./contract.js";

export { ChatGptPlanAccount } from "./account.js";
export type { DesktopChatGptPlan } from "./contract.js";

// 此 Port 只在本机 Window Host 创建时由 Main 转移。设置 IPC 只接受下方的有限 UI 操作。
export function exposeChatGptPlanToHost(port: MessagePortMain, account: DesktopChatGptPlan) {
  let closed = false;
  const publish = (status: Awaited<ReturnType<DesktopChatGptPlan["call"]>>) => {
    if (!closed) port.postMessage({ type: "catalog", catalog: status.catalog });
  };
  const unsubscribe = account.onDidChange(publish);
  port.on("close", () => {
    closed = true;
    unsubscribe();
  });
  port.on("message", ({ data }) => {
    const parsed = chatGptPlanReadTokenSchema.safeParse(data);
    if (!parsed.success) return;
    const { requestId, providerId, modelId } = parsed.data;
    void account
      .authorize(providerId, modelId)
      .catch(() => undefined)
      .then((token) => {
        if (!closed) port.postMessage({ type: "authorization", requestId, token });
      })
      .catch(() => {});
  });
  port.start();
  void account
    .call("read")
    .then(publish)
    .catch(() => {});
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
      if (!window.webContents.isDestroyed()) window.webContents.send(options.changeChannel, status);
    }
  });
}
