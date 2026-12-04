import { createHash } from "node:crypto";
import { createServer } from "node:net";
import type {
  ActionResult,
  AppInfo,
  ToolResult,
  WindowInfo,
  WindowStateOutput,
} from "@trycua/cua-driver";
import { WindowsComputerUseError } from "./error.js";

export interface WindowTarget {
  pid: number;
  windowId: bigint;
}

export interface WindowsKeyChord {
  key: string;
  modifiers: string[];
}

export interface WindowsActionReceipt {
  effect: string;
  route: string;
  refused?: string;
}

export interface WindowsDriver {
  assertDesktop(target?: WindowTarget, requireForeground?: boolean): void;
  listApps(signal: AbortSignal): Promise<AppInfo[]>;
  listWindows(pid: number | undefined, signal: AbortSignal): Promise<WindowInfo[]>;
  readWindow(
    target: WindowTarget,
    session: string,
    screenshot: boolean,
    signal: AbortSignal,
  ): Promise<WindowStateOutput>;
  click(
    target: WindowTarget,
    elementToken: string,
    session: string,
    signal: AbortSignal,
  ): Promise<WindowsActionReceipt>;
  type(
    target: WindowTarget,
    text: string,
    session: string,
    signal: AbortSignal,
  ): Promise<WindowsActionReceipt>;
  key(
    target: WindowTarget,
    chord: WindowsKeyChord,
    session: string,
    signal: AbortSignal,
  ): Promise<WindowsActionReceipt>;
  closeSession(session: string): Promise<void>;
  dispose(): Promise<void>;
}

export async function loadWindowsDriver(): Promise<WindowsDriver> {
  const [
    { CuaDriver, ActionTarget, ClickPosition, InputDeliveryMode, ActionEffect, ActionRoute },
    { default: koffi },
  ] = await Promise.all([import("@trycua/cua-driver"), import("koffi")]);
  const assertDesktop = createDesktopGuard(koffi);
  assertDesktop();
  const driver = CuaDriver.create();
  const receipt = (result: ActionResult): WindowsActionReceipt => ({
    effect: ActionEffect[result.effect],
    route: ActionRoute[result.route],
    ...(result.effect === ActionEffect.Refused
      ? { refused: result.error?.code ?? "action_unavailable" }
      : {}),
  });
  const keyboardReceipt = (result: ToolResult): WindowsActionReceipt => {
    if (result.action) return receipt(result.action);
    if (result.isError) {
      throw new WindowsComputerUseError(
        "STALE_STATE",
        "Keyboard delivery was not confirmed. Observe the selected window before retrying.",
        true,
      );
    }
    return { effect: "Unverifiable", route: "Unknown" };
  };
  return {
    assertDesktop,
    listApps: async (signal) => (await driver.listApps({}, { signal })).apps,
    listWindows: async (pid, signal) =>
      (await driver.listWindows({ pid, onScreenOnly: true }, { signal })).windows,
    readWindow: (target, session, screenshot, signal) =>
      driver.getWindowState(
        {
          ...target,
          session,
          includeAccessibilityTree: true,
          includeScreenshot: screenshot,
          treeFormat: "elements",
          maxElements: 512,
          maxImageDimension: 1280,
        },
        { signal },
      ),
    click: async (target, elementToken, session, signal) =>
      receipt(
        await driver.click(
          {
            target: new ActionTarget.Window(target),
            position: new ClickPosition.Element({ elementToken }),
            deliveryMode: InputDeliveryMode.Background,
            session,
          },
          { signal },
        ),
      ),
    type: async (target, text, session, signal) =>
      keyboardReceipt(
        await driver.typeText(
          {
            target: new ActionTarget.Window(target),
            text,
            session,
          },
          { signal },
        ),
      ),
    key: async (target, { key, modifiers }, session, signal) => {
      return keyboardReceipt(
        await driver.pressKey(
          {
            target: new ActionTarget.Window(target),
            key,
            modifiers,
            session,
          },
          { signal },
        ),
      );
    },
    closeSession: async (session) => {
      await driver.endSession({ session });
    },
    dispose: async () => {
      try {
        await driver.shutdown();
      } finally {
        if (driver instanceof CuaDriver) driver.uniffiDestroy();
      }
    },
  };
}

const DESKTOP_READOBJECTS = 1;
const UOI_NAME = 2;
const GA_ROOT = 2;
const NAME_SAM_COMPATIBLE = 2;

function getWindowsSessionId(koffi: typeof import("koffi")): number | undefined {
  const getProcessSession = koffi
    .load("kernel32.dll")
    .func("int ProcessIdToSessionId(uint32_t pid, _Out_ uint32_t *session)");
  const session = [0];
  return getProcessSession(process.pid, session) ? session[0] : undefined;
}

function createDesktopGuard(koffi: typeof import("koffi")): WindowsDriver["assertDesktop"] {
  const user32 = koffi.load("user32.dll");
  const kernel32 = koffi.load("kernel32.dll");
  const openInputDesktop = user32.func(
    "void *OpenInputDesktop(uint32_t flags, int inherit, uint32_t access)",
  );
  const closeDesktop = user32.func("int CloseDesktop(void *desktop)");
  const desktopInfo = user32.func(
    "int GetUserObjectInformationW(void *desktop, int index, _Out_ void *data, uint32_t size, _Out_ uint32_t *needed)",
  );
  const getForegroundWindow = user32.func("void *GetForegroundWindow()");
  const getAncestor = user32.func("void *GetAncestor(void *window, uint32_t flags)");
  const getWindowProcess = user32.func(
    "uint32_t GetWindowThreadProcessId(void *window, _Out_ uint32_t *pid)",
  );
  const getThreadDesktop = user32.func("void *GetThreadDesktop(uint32_t threadId)");
  const getCurrentThreadId = kernel32.func("uint32_t GetCurrentThreadId()");
  const interactiveSession = (getWindowsSessionId(koffi) ?? 0) !== 0;
  const isDefaultDesktop = (desktop: unknown) => {
    const name = Buffer.alloc(256);
    const size = [0];
    return (
      !!desktop &&
      !!desktopInfo(desktop, UOI_NAME, name, name.length, size) &&
      name.toString("utf16le", 0, size[0]).split("\u0000", 1)[0]?.toLowerCase() === "default"
    );
  };

  return (target, requireForeground) => {
    if (!interactiveSession || !isDefaultDesktop(getThreadDesktop(getCurrentThreadId())))
      throw screenUnavailable();
    const desktop = openInputDesktop(0, 0, DESKTOP_READOBJECTS);
    if (!desktop) throw screenUnavailable();
    try {
      if (!isDefaultDesktop(desktop)) throw screenUnavailable();
    } finally {
      closeDesktop(desktop);
    }
    if (!target) return;

    // 提交时再向 Win32 校验 HWND 所有者，防止观察之后窗口被销毁、替换或切到其他前台窗口。
    const owner = [0];
    if (!getWindowProcess(target.windowId, owner) || owner[0] !== target.pid) {
      throw new WindowsComputerUseError(
        "STALE_STATE",
        "The observed window has closed or changed owners.",
      );
    }
    if (requireForeground) {
      // 切换窗口时 HWND 可以为空，交互桌面仍然可用。前台条件仅约束键盘。
      const foreground = getForegroundWindow();
      const root = foreground ? (getAncestor(foreground, GA_ROOT) ?? foreground) : undefined;
      if (!root || koffi.address(root) !== target.windowId) {
        throw new WindowsComputerUseError(
          "FOREGROUND_REQUIRED",
          "Bring the observed window to the foreground before typing or pressing a key.",
        );
      }
    }
  };
}

function screenUnavailable() {
  return new WindowsComputerUseError(
    "SCREEN_LOCKED",
    "Computer Use needs an unlocked, interactive Windows desktop.",
  );
}

export type ReleaseDesktopLease = () => Promise<void>;

let windowsDesktopLeaseAddress: Promise<string> | undefined;

async function resolveWindowsDesktopLeaseAddress(): Promise<string> {
  const { default: koffi } = await import("koffi");
  const session = getWindowsSessionId(koffi);
  if (!session) throw screenUnavailable();
  const getUserName = koffi
    .load("secur32.dll")
    .func("uint8_t GetUserNameExW(int format, _Out_ void *name, _Inout_ uint32_t *size)");
  const accountBuffer = Buffer.alloc(1024);
  const size = [accountBuffer.length / 2];
  if (!getUserName(NAME_SAM_COMPATIBLE, accountBuffer, size)) {
    throw new WindowsComputerUseError(
      "HELPER_UNAVAILABLE",
      "The Windows account could not be identified.",
    );
  }
  const account = accountBuffer.toString("utf16le", 0, size[0] * 2);
  const user = createHash("sha256").update(account.toLowerCase()).digest("hex").slice(0, 24);
  // 同名账户可跨域，终端服务也可有多个桌面。锁仅串行同一 Windows 会话与系统账户。
  return `\\\\.\\pipe\\zcode-computer-use-${session}-${user}`;
}

export async function acquireWindowsDesktopLease(): Promise<ReleaseDesktopLease> {
  // 同一进程的 Windows 会话和账号身份固定，缓存地址，管道仍逐次获取。
  const address = await (windowsDesktopLeaseAddress ??= resolveWindowsDesktopLeaseAddress().catch(
    (error) => {
      windowsDesktopLeaseAddress = undefined;
      throw error;
    },
  ));
  // Windows 会在进程退出时收回 named pipe。绑定本身就是跨进程的独占获取，避免先查后写的竞态。
  const lease = createServer((socket) => {
    socket.destroy();
  });
  await new Promise<void>((resolve, reject) => {
    lease.once("error", reject);
    lease.listen(address, () => {
      lease.off("error", reject);
      resolve();
    });
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      throw new WindowsComputerUseError(
        "CONTROLLER_BUSY",
        "Another Computer Use call owns the Windows desktop.",
      );
    }
    throw new WindowsComputerUseError(
      "HELPER_UNAVAILABLE",
      "Computer Use could not acquire the Windows desktop.",
    );
  });
  lease.unref();
  return async () => {
    await new Promise<void>((resolve) => {
      lease.close(() => resolve());
    });
  };
}
