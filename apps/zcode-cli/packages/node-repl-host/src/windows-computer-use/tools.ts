import { randomUUID } from "node:crypto";
import type { AppInfo, WindowInfo, WindowStateOutput } from "@trycua/cua-driver";
import { z } from "zod";
import {
  isAbortError,
  jsonBlock,
  WindowsComputerUseError,
  type ComputerUseResult,
} from "./error.js";
import type { WindowTarget, WindowsActionReceipt, WindowsDriver } from "./native.js";

const appRefSchema = z.union([
  z
    .string()
    .trim()
    .min(1)
    .transform((bundle_id) => ({ bundle_id })),
  z
    .strictObject({
      pid: z.number().int().positive().optional(),
      name: z.string().trim().min(1).optional(),
      bundle_id: z.string().trim().min(1).optional(),
      window_id: z.number().int().positive().optional(),
    })
    .refine((ref) => Boolean(ref.pid || ref.name || ref.bundle_id)),
]);
type AppRef = { pid?: number; name?: string; bundle_id?: string; window_id?: number };

const actionOptions = {
  app_ref: appRefSchema,
  strategy: z.enum(["auto", "a11y", "event"]).optional(),
  return_state: z.literal("none").optional(),
};
const schemas = {
  list_apps: z.strictObject({}),
  list_windows: z.strictObject({ app_ref: appRefSchema.optional() }),
  get_app_state: z.strictObject({
    app_ref: appRefSchema,
    include_screenshot: z.boolean().optional(),
    disable_diffing: z.boolean().optional(),
    tree_shown_to_model: z.boolean().optional(),
  }),
  left_click: z.strictObject({
    ...actionOptions,
    target: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("element"), index: z.number().int().nonnegative() }),
      z.looseObject({ type: z.literal("coordinate") }),
    ]),
    mouse_button: z.literal("left").optional(),
    click_count: z.literal(1).optional(),
    modifiers: z.literal("").optional(),
  }),
  type: z.strictObject({ ...actionOptions, text: z.string().min(1).max(8192) }),
  key: z.strictObject({
    ...actionOptions,
    text: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .transform((text, ctx) => {
        // 末尾的加号可以是实际按键。先识别它，再验证分隔后的每个修饰项。
        if (text === "+") return { key: "+", modifiers: [] };
        const beforeLast = text.slice(0, -1).trimEnd();
        const isPlus = text.endsWith("+") && beforeLast.endsWith("+");
        const parts = (isPlus ? beforeLast.slice(0, -1) : text)
          .split("+")
          .map((part) => part.trim());
        const key = isPlus ? "+" : parts.pop();
        if (!key || parts.some((part) => !part)) {
          ctx.addIssue({ code: "custom", message: "A key and nonempty modifiers are required" });
          return z.NEVER;
        }
        return { key, modifiers: parts };
      }),
    repeat: z.literal(1).optional(),
  }),
  request_access: z.strictObject({ capabilities: z.array(z.string()).optional() }),
  stop_computer_control: z.strictObject({ reason: z.string().optional() }),
};

type ToolName = keyof typeof schemas;
export type WindowsCuaTool = {
  [K in ToolName]: { name: K; args: z.output<(typeof schemas)[K]> };
}[ToolName];
type WindowsCuaAction = Extract<WindowsCuaTool, { name: "left_click" | "type" | "key" }>;

export function parseTool(name: string, args: unknown): WindowsCuaTool {
  if (!Object.hasOwn(schemas, name)) {
    throw new WindowsComputerUseError(
      "ACTION_UNAVAILABLE",
      `Computer Use on this Windows build does not support ${name}.`,
    );
  }
  const parsed = schemas[name as ToolName].safeParse(args ?? {});
  if (!parsed.success) {
    throw new WindowsComputerUseError(
      "INVALID_APP",
      `Unsupported arguments for ${name}. Use an observed app/window and a supported operation.`,
    );
  }
  return { name, args: parsed.data } as WindowsCuaTool;
}

interface ObservedWindow extends WindowTarget {
  app: { pid: number; name: string; bundle_id?: string };
  elements: Map<number, string>;
}

export interface ToolSession {
  session: string;
  observed?: ObservedWindow;
}

export async function runTool(
  tool: Exclude<WindowsCuaTool, { name: "stop_computer_control" }>,
  driver: WindowsDriver,
  current: ToolSession,
  signal: AbortSignal,
): Promise<ComputerUseResult> {
  signal.throwIfAborted();
  switch (tool.name) {
    case "request_access":
      driver.assertDesktop();
      return { content: [jsonBlock({ ready: true })] };
    case "list_apps": {
      driver.assertDesktop();
      const apps = await driver.listApps(signal);
      return {
        content: [jsonBlock(apps.filter((app) => app.running && app.pid > 0).map(projectApp))],
      };
    }
    case "list_windows": {
      const candidates = await findWindows(driver, tool.args.app_ref, signal);
      return {
        content: [
          jsonBlock(
            candidates.map(({ window, app }) => ({
              id: Number(window.windowId),
              window_id: Number(window.windowId),
              title: window.title,
              pid: window.pid,
              app_name: app.name,
            })),
          ),
        ],
      };
    }
    case "get_app_state": {
      delete current.observed;
      const candidates = await findWindows(driver, tool.args.app_ref, signal);
      if (candidates.length !== 1) {
        throw candidates.length === 0
          ? new WindowsComputerUseError(
              "APP_NOT_FOUND",
              "Open a window for the requested application and observe it again.",
            )
          : new WindowsComputerUseError(
              "AMBIGUOUS_APP",
              "Select an exact window_id from list_windows.",
            );
      }
      const [{ window, app }] = candidates;
      const target = { pid: app.pid, windowId: window.windowId };
      signal.throwIfAborted();
      driver.assertDesktop(target);
      const state = await driver.readWindow(
        target,
        current.session,
        tool.args.include_screenshot ?? false,
        signal,
      );
      signal.throwIfAborted();
      driver.assertDesktop(target);
      if (state.pid !== target.pid || state.windowId !== target.windowId) throw staleState();
      const { result, elements } = projectState(
        window,
        app,
        state,
        tool.args.include_screenshot === true,
      );
      // SDK 的 getApp() 会读取一棵隐藏的树来解析身份。它不能让前一个单元的元素索引重新生效。
      if (tool.args.tree_shown_to_model === false) elements.clear();
      current.observed = { ...target, app, elements };
      return result;
    }
    default:
      return await act(tool, driver, current, signal);
  }
}

function projectApp(app: AppInfo) {
  return {
    name: app.name,
    pid: app.pid,
    bundle_id: app.bundleId,
    running: app.running,
    active: app.active,
  };
}

function matchesApp(ref: AppRef, app: { pid: number; name: string; bundle_id?: string }) {
  return (
    (ref.pid === undefined || ref.pid === app.pid) &&
    (ref.name === undefined || ref.name.toLowerCase() === app.name.toLowerCase()) &&
    (ref.bundle_id === undefined || ref.bundle_id.toLowerCase() === app.bundle_id?.toLowerCase())
  );
}

async function findWindows(driver: WindowsDriver, ref: AppRef | undefined, signal: AbortSignal) {
  driver.assertDesktop();
  const apps = new Map((await driver.listApps(signal)).map((app) => [app.pid, projectApp(app)]));
  const windows = await driver.listWindows(ref?.pid, signal);
  return windows.flatMap((window) => {
    if (
      !window.pid ||
      !window.isOnScreen ||
      window.minimized ||
      window.kind ||
      !Number.isSafeInteger(Number(window.windowId))
    )
      return [];
    const app = apps.get(window.pid) ?? { pid: window.pid, name: window.appName };
    if (
      ref &&
      ((ref.window_id !== undefined && ref.window_id !== Number(window.windowId)) ||
        !matchesApp(ref, app))
    )
      return [];
    return [{ window, app }];
  });
}

function projectState(
  window: WindowInfo,
  app: ObservedWindow["app"],
  state: WindowStateOutput,
  screenshot: boolean,
) {
  const elements = new Map<number, string>();
  const rows = (state.elements ?? []).map((element) => {
    const index = Number(element.elementIndex);
    if (element.elementToken && element.enabled !== false && Number.isSafeInteger(index)) {
      elements.set(index, element.elementToken);
    }
    return {
      index,
      role: element.role,
      name: element.label,
      depth: element.depth,
      ...(element.isPassword ? {} : { value: element.value }),
    };
  });
  const title = state.windowTitle ?? window.title;
  const tree = rows.map(
    (row) =>
      `${"  ".repeat(Math.min(row.depth, 12))}${row.index} ${row.role} ${row.name ?? ""}${row.value !== undefined ? `: ${row.value}` : ""}`,
  );
  const text = [
    `${title} (window_id: ${Number(window.windowId)}, pid: ${app.pid})`,
    ...tree,
    ...(state.truncated ? [state.truncationHint ?? "The accessibility tree was truncated."] : []),
  ].join("\n");
  // 首版截图只作观察。像素与窗口无法核实时，不传递返回的栅格或签发坐标凭据。
  const raster =
    screenshot && state.screenshotFrameValid !== false
      ? state.images.find(
          (image) => image.mimeType === "image/png" || image.mimeType === "image/jpeg",
        )
      : undefined;
  const structuredContent = {
    state_id: randomUUID(),
    snapshot_mode: "full",
    app,
    window: { id: Number(window.windowId), title },
    elements: rows,
    text,
    ...(screenshot && !raster
      ? { non_actionable_reason: "The driver did not capture the selected window." }
      : {}),
  };
  const content: ComputerUseResult["content"] = [{ type: "text", text }];
  if (raster) content.push({ type: "image", mimeType: raster.mimeType, data: raster.dataBase64 });
  return { result: { content, structuredContent }, elements };
}

async function act(
  tool: WindowsCuaAction,
  driver: WindowsDriver,
  current: ToolSession,
  signal: AbortSignal,
): Promise<ComputerUseResult> {
  const observed = current.observed;
  const ref: AppRef = tool.args.app_ref;
  if (
    !observed ||
    !matchesApp(ref, observed.app) ||
    (ref.window_id !== undefined && ref.window_id !== Number(observed.windowId))
  )
    throw staleState();
  let token: string | undefined;
  if (tool.name === "left_click") {
    if (tool.args.target.type !== "element" || tool.args.strategy === "event") {
      throw new WindowsComputerUseError(
        "ACTION_UNAVAILABLE",
        "Windows Computer Use supports clicks on observed accessibility elements.",
      );
    }
    token = observed.elements.get(tool.args.target.index);
    if (!token) throw staleState();
  }
  driver.assertDesktop(observed, tool.name !== "left_click");
  signal.throwIfAborted();
  // UIA token 来自这次观测。任何已受理动作都可能改变 UI，后继操作要用重新观察的 token。
  delete current.observed;
  let receipt: WindowsActionReceipt;
  try {
    switch (tool.name) {
      case "left_click":
        receipt = await driver.click(observed, token!, current.session, signal);
        break;
      case "type":
        receipt = await driver.type(observed, tool.args.text, current.session, signal);
        break;
      case "key":
        receipt = await driver.key(observed, tool.args.text, current.session, signal);
        break;
    }
  } catch (error) {
    // 取消由调用 owner 结算。其他驱动错误保留原因，以便区分未确认投递与控制停止。
    if (signal.aborted || isAbortError(error)) throw error;
    throw new WindowsComputerUseError(
      "STALE_STATE",
      "The driver did not confirm delivery. Observe the selected window before trying again.",
      true,
      { cause: error },
    );
  }
  if (receipt.refused) {
    const background = receipt.refused.startsWith("background_");
    throw new WindowsComputerUseError(
      background ? "FOREGROUND_REQUIRED" : "ACTION_UNAVAILABLE",
      `The Windows driver refused the action (${receipt.refused}). Observe the window before choosing another action.`,
    );
  }
  const summary = {
    action_sent: true,
    effect: receipt.effect,
    route: receipt.route,
    state_sync_status: "reobserve",
  };
  return { content: [jsonBlock(summary)], structuredContent: summary };
}

function staleState() {
  return new WindowsComputerUseError(
    "STALE_STATE",
    "Observe this exact window with get_app_state before acting.",
  );
}
