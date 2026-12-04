import { describe, expect, it, vi } from "vitest";
import type { ComputerUseRuntimeContext } from "@zcode/zcode-cua";
import { createWindowsComputerUseRuntime } from "../../src/windows-computer-use/index.js";
import type { WindowsDriver } from "../../src/windows-computer-use/native.js";

const context = {
  callId: "call-1",
  sessionId: "session-1",
  runtimeScope: "main",
  workspaceKey: "workspace",
  clientMode: "desktop-continuous",
  deliveryKind: "desktop-continuous",
} as const satisfies ComputerUseRuntimeContext;
const app = { pid: 10, name: "Calculator", bundleId: "calc.exe", running: true, active: true };
const window = {
  pid: app.pid,
  windowId: 12n,
  title: "Calculator",
  appName: app.name,
  bounds: { x: 0, y: 0, width: 100, height: 100 },
  isOnScreen: true,
};
const appRef = { pid: app.pid, window_id: Number(window.windowId) };

function fixture() {
  const driver: WindowsDriver = {
    assertDesktop: vi.fn(),
    listApps: vi.fn(async () => [app]),
    listWindows: vi.fn(async () => [window]),
    readWindow: vi.fn(async () => ({
      pid: app.pid,
      windowId: window.windowId,
      elements: [{ elementIndex: 3n, elementToken: "snapshot-index", role: "button", depth: 0 }],
      images: [{ mimeType: "image/png", dataBase64: "aW1hZ2U=" }],
      screenshotFrameValid: true,
    })),
    click: vi.fn(async () => ({ effect: "Confirmed", route: "Accessibility" })),
    type: vi.fn(async () => ({ effect: "Confirmed", route: "SyntheticEvents" })),
    key: vi.fn(async () => ({ effect: "Confirmed", route: "SyntheticEvents" })),
    closeSession: vi.fn(async () => {}),
    dispose: vi.fn(async () => {}),
  };
  const release = vi.fn(async () => {});
  const acquireLease = vi.fn(async () => release);
  const loadDriver = vi.fn(async () => driver);
  const runtime = createWindowsComputerUseRuntime({ loadDriver, acquireLease });
  const run = (
    toolName: string,
    args: unknown = {},
    requestContext: ComputerUseRuntimeContext = context,
  ) => runtime.execute({ toolName, arguments: args, context: requestContext });
  return { driver, runtime, run, loadDriver, acquireLease, release };
}

describe("Windows Computer Use runtime", () => {
  it("rejects remote clients and subagents before loading the driver", async () => {
    const { run, loadDriver, acquireLease } = fixture();
    for (const overrides of [
      { runtimeScope: "subagent" },
      { remoteSessionId: "remote" },
      { clientMode: "web-remote-replayable" },
      { deliveryKind: "web-remote-replayable" },
      { callId: undefined },
    ] as const) {
      expect(await run("list_apps", {}, { ...context, ...overrides })).toMatchObject({
        isError: true,
      });
    }
    expect(loadDriver).not.toHaveBeenCalled();
    expect(acquireLease).not.toHaveBeenCalled();
  });

  it.each([
    ["+", { key: "+", modifiers: [] }],
    ["Ctrl++", { key: "+", modifiers: ["Ctrl"] }],
    ["Ctrl + Shift + A", { key: "A", modifiers: ["Ctrl", "Shift"] }],
  ])("parses %s before dispatch", async (text, chord) => {
    const { run, driver, runtime } = fixture();
    await run("get_app_state", { app_ref: appRef });
    expect(await run("key", { app_ref: appRef, text })).not.toMatchObject({ isError: true });
    expect(driver.key).toHaveBeenCalledWith(
      expect.anything(),
      chord,
      expect.anything(),
      expect.anything(),
    );
    await runtime.dispose();
  });

  it.each(["Ctrl+", "+A", "Ctrl++A", "+++"])("rejects malformed shortcut %s", async (text) => {
    const { run, loadDriver } = fixture();
    expect(await run("key", { app_ref: appRef, text })).toMatchObject({ isError: true });
    expect(loadDriver).not.toHaveBeenCalled();
  });

  it("releases the desktop lease immediately after a driver load failure", async () => {
    const { run, loadDriver, acquireLease, release, runtime } = fixture();
    loadDriver.mockRejectedValueOnce(new Error("fixture load failure"));
    expect(await run("list_apps")).toMatchObject({
      structuredContent: { code: "HELPER_UNAVAILABLE" },
    });
    expect(release).toHaveBeenCalledOnce();
    expect(await run("list_apps", {}, { ...context, callId: "second-call" })).not.toMatchObject({
      isError: true,
    });
    expect(acquireLease).toHaveBeenCalledTimes(2);
    await runtime.dispose();
  });

  it("keeps driver cancellation separate from an unconfirmed action", async () => {
    const { run, driver, runtime } = fixture();
    await run("get_app_state", { app_ref: appRef });
    vi.mocked(driver.type).mockRejectedValueOnce(
      new DOMException("fixture cancelled", "AbortError"),
    );
    expect(await run("type", { app_ref: appRef, text: "fixture" })).toMatchObject({
      structuredContent: { code: "CONTROL_STOPPED", action_sent: false },
    });
    await runtime.dispose();
  });

  it("projects a window screenshot and dispatches only the currently observed token", async () => {
    const { run, driver, runtime } = fixture();
    const click = { app_ref: appRef, target: { type: "element", index: 3 } };
    await run("get_app_state", { app_ref: appRef, tree_shown_to_model: false });
    expect(await run("left_click", click)).toMatchObject({ isError: true });
    const observed = await run("get_app_state", { app_ref: appRef, include_screenshot: true });
    expect(observed.structuredContent).toMatchObject({
      app: { pid: app.pid },
      window: { id: Number(window.windowId) },
      elements: [{ index: 3 }],
    });
    expect(observed.content).toContainEqual({
      type: "image",
      mimeType: "image/png",
      data: "aW1hZ2U=",
    });
    expect(await run("left_click", click)).not.toMatchObject({ isError: true });
    expect(driver.click).toHaveBeenCalledWith(
      expect.objectContaining({ pid: 10, windowId: 12n }),
      "snapshot-index",
      expect.anything(),
      expect.anything(),
    );
    expect(await run("left_click", click)).toMatchObject({ isError: true });
    expect(driver.click).toHaveBeenCalledTimes(1);
    await runtime.closeCall(context.callId);
  });

  it("rejects window switches and locked or background targets before dispatch", async () => {
    const { run, driver, runtime } = fixture();
    await run("get_app_state", { app_ref: appRef });
    expect(
      await run("type", { app_ref: { ...appRef, window_id: 13 }, text: "test" }),
    ).toMatchObject({ isError: true });
    vi.mocked(driver.assertDesktop).mockImplementationOnce(() => {
      throw new Error("locked desktop");
    });
    expect(await run("type", { app_ref: appRef, text: "test" })).toMatchObject({ isError: true });
    expect(driver.type).not.toHaveBeenCalled();
    await runtime.closeCall(context.callId);
  });

  it("keeps the lease until cancellation drains and permits a subsequent call", async () => {
    const { run, driver, runtime, release } = fixture();
    const other = { ...context, callId: "call-2", sessionId: "session-2" };
    await run("get_app_state", { app_ref: appRef });
    let started: () => void = () => {};
    const dispatched = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.mocked(driver.type).mockImplementationOnce(async (_target, _value, _session, signal) => {
      started();
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      expect(release).not.toHaveBeenCalled();
      return { effect: "Confirmed", route: "SyntheticEvents" };
    });
    const acting = run("type", { app_ref: appRef, text: "test" });
    await dispatched;
    expect(await run("list_apps", {}, other)).toMatchObject({ isError: true });
    await runtime.closeCall(context.callId);
    await acting;
    expect(release).toHaveBeenCalledTimes(1);
    expect(await run("list_apps", {}, other)).not.toMatchObject({ isError: true });
    await runtime.closeCall(other.callId);
  });

  it("holds the stopped cell closed until its broker context ends", async () => {
    const { run, runtime, release } = fixture();
    await run("list_apps");
    expect(await run("stop_computer_control")).not.toMatchObject({ isError: true });
    expect(await run("list_apps")).toMatchObject({ isError: true });
    expect(release).toHaveBeenCalledTimes(1);
    await runtime.closeCall(context.callId);
  });
});
