import { startDraftFromProject } from "#e2e/helpers/project-sidebar";
import { readTtftOtlpRequestCount } from "#e2e/helpers/ttft-otlp-fixture";
import { waitForUpstreamNetworkCapture } from "#e2e/helpers/upstream-capture";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  TID_V4_COMPOSER_KEEP_QUEUE_SEND,
  TID_TASK_SETTINGS_BUTTON,
  TID_SETTINGS_SECTION_NAV,
  TID_SETTINGS_BACK_BUTTON,
  testId,
} from "@zcode/shared/test-ids";
import {
  DEFAULT_WORKSPACE,
  clickTestIdByDom,
  readSettings,
  waitForWorkspaceApp,
} from "#e2e/helpers/desktop-app";
import { resolveE2ERuntimePath } from "#e2e/helpers/e2e-runtime-paths";
import {
  waitForV4PausedQueueSendDialog,
  clickV4QueueItemSendNow,
} from "#e2e/helpers/v4-conversation";
import {
  prepareV4ConversationE2E,
  sendV4Prompt,
  waitForV4AssistantMessageContaining,
  waitForV4ConversationState,
  getV4QueueItems,
  waitForV4QueueCount,
  clickV4Stop,
} from "#e2e/helpers/v4-conversation";

// Electron bridge 移除第一个形参；形参解构会静默 ReferenceError，必须在函数体内解构。
async function focus() {
  const nativeFocus = await browser.electron.execute(async (electron) => {
    const { BrowserWindow, app } = electron;
    const win = BrowserWindow.getAllWindows().find((item) => !item.isDestroyed());
    if (!win) throw new Error("TTFT 测试窗口不存在");
    // Bug 原因：restore 尚未完成就请求焦点，系统会丢掉该次激活，后台返回场景偶发失败。
    // 先等原生恢复事件，再请求真实焦点；不以延时或可见性补丁代替窗口状态。
    if (win.isMinimized()) {
      const restored = new Promise<void>((resolve) => win.once("restore", () => resolve()));
      win.restore();
      await restored;
    }
    win.show();
    app.focus({ steal: true });
    win.focus();
    win.webContents.focus();
    return BrowserWindow.getAllWindows().map((item) => ({
      id: item.id,
      url: item.webContents.getURL(),
      focused: item.isFocused(),
      contentsFocused: item.webContents.isFocused(),
    }));
  });
  console.info("TTFT native focus", nativeFocus);
  await browser.waitUntil(async () => browser.execute(() => document.hasFocus()), {
    timeout: 5000,
    timeoutMsg: "真实 Electron 内容未获得焦点",
  });
}

async function setInteractionBehavior(behavior: "queue" | "guide") {
  if ((await readSettings()).zcodeInteractionBehavior === behavior) return;
  await clickTestIdByDom(TID_TASK_SETTINGS_BUTTON);
  await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "agentBehavior"));
  await browser.waitUntil(
    async () =>
      browser.execute(() => {
        const trigger = Array.from(
          document.querySelectorAll<HTMLElement>('[role="combobox"]'),
        ).find((element) =>
          ["引导", "Guide", "队列", "Queue"].some((label) => element.innerText.includes(label)),
        );
        if (!trigger) return false;
        trigger.click();
        return true;
      }),
    { timeout: 15000 },
  );
  await browser.waitUntil(
    async () =>
      browser.execute(
        (labels) => {
          const option = Array.from(
            document.querySelectorAll<HTMLElement>('[role="option"], [data-radix-collection-item]'),
          ).find((element) => labels.includes(element.innerText.trim()));
          if (!option) return false;
          option.click();
          return true;
        },
        behavior === "guide" ? ["引导", "Guide"] : ["队列", "Queue"],
      ),
    { timeout: 15000 },
  );
  await browser.waitUntil(
    async () => (await readSettings()).zcodeInteractionBehavior === behavior,
    { timeout: 15000 },
  );
  await clickTestIdByDom(TID_SETTINGS_BACK_BUTTON);
  await waitForWorkspaceApp(DEFAULT_WORKSPACE, 30000);
}

describe("TTFT02 旧 OTLP 配置下的复杂发送", () => {
  const configPath = join(dirname(DEFAULT_WORKSPACE), ".zcode", "cli", "config.json");
  let originalConfig: string | undefined;
  const runtimeEvidence: unknown[] = [];
  beforeEach(async () => {
    await browser.execute(() => {
      const state = {
        heapStart: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
          ?.usedJSHeapSize,
        longTaskCount: 0,
        longTaskMs: 0,
      };
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          state.longTaskCount++;
          state.longTaskMs += entry.duration;
        }
      });
      observer.observe({ entryTypes: ["longtask"] });
      (window as unknown as { __ttftDiagnosticPerf: unknown }).__ttftDiagnosticPerf = {
        state,
        observer,
      };
    });
  });
  afterEach(async () => {
    const renderer = await browser.execute(() => {
      const probe = (
        window as unknown as {
          __ttftDiagnosticPerf: { state: unknown; observer: PerformanceObserver };
        }
      ).__ttftDiagnosticPerf;
      probe.observer.disconnect();
      return {
        sample: probe.state,
        heapEnd: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
          ?.usedJSHeapSize,
        focused: document.hasFocus(),
        visibility: document.visibilityState,
      };
    });
    const processes = await browser.electron.execute((electron) => electron.app.getAppMetrics());
    const otlpRequestCount = await readTtftOtlpRequestCount();
    runtimeEvidence.push({ renderer, processes, otlpRequestCount });
    const artifactDir = process.env.ZCODE_E2E_ARTIFACT_DIR;
    if (artifactDir)
      await writeFile(
        join(artifactDir, "ttft-diagnostics-performance.json"),
        JSON.stringify(runtimeEvidence, null, 2),
      );
    expect(otlpRequestCount).toBe(0);
  });
  before(async () => {
    originalConfig = await readFile(configPath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    await mkdir(dirname(configPath), { recursive: true });
    await mkdir(resolveE2ERuntimePath("ttft-diagnostics"), { recursive: true });
    const hook = resolveE2ERuntimePath("ttft-diagnostics", "hook.cjs");
    await writeFile(
      hook,
      'process.stdin.resume(); process.stdin.on("end", () => setTimeout(() => process.stdout.write("{}"), 300));',
    );
    await writeFile(resolveE2ERuntimePath("ttft-diagnostics", "input.txt"), "E2E_TTFT_GUIDE_FILE");
    await writeFile(
      configPath,
      JSON.stringify({
        ...(originalConfig ? JSON.parse(originalConfig) : {}),
        hooks: {
          enabled: true,
          events: {
            UserPromptSubmit: [
              {
                hooks: [
                  { type: "command", command: `"${process.execPath}" "${hook}"`, timeoutMs: 3000 },
                ],
              },
            ],
          },
        },
      }),
    );
  });
  after(async () => {
    if (originalConfig !== undefined) await writeFile(configPath, originalConfig);
    else await rm(configPath, { force: true });
  });

  it("队列转正保留原输入，后台返回仍收到回复", async function () {
    this.timeout(180000);
    await prepareV4ConversationE2E();
    await focus();
    await sendV4Prompt("E2E_TTFT_DIAG_HOLD: Reply ttft-diag-hold-ok.");
    await waitForV4ConversationState((state) => state.state === "streaming", "主任务未运行");
    await sendV4Prompt("E2E_TTFT_DIAG_QUEUE: Reply ttft-diag-queue-ok.");
    await waitForV4QueueCount(1);
    expect((await getV4QueueItems())[0]?.text).toContain("E2E_TTFT_DIAG_QUEUE");
    await browser.electron.execute((electron) => {
      const { BrowserWindow } = electron;
      BrowserWindow.getAllWindows()
        .find((win) => !win.isDestroyed())
        ?.minimize();
    });
    // minimize 是异步窗口操作；旧用例立即 focus，系统尚未派发 hidden 就已恢复前台。
    // 等真实可见性事件完成，才能验证后台返回分类，不用延时模拟后台状态。
    await browser.waitUntil(() => browser.execute(() => document.visibilityState === "hidden"), {
      timeout: 10000,
      timeoutMsg: "最小化后 renderer 未进入后台可见性状态",
    });
    await focus();
    await waitForV4AssistantMessageContaining("ttft-diag-queue-ok");
  });

  it("取消首输出前的等待，回到空闲态", async function () {
    this.timeout(120000);
    await waitForV4ConversationState((state) => state.state === "idle", "队列未完成");
    await startDraftFromProject(DEFAULT_WORKSPACE);
    await focus();
    await sendV4Prompt("E2E_TTFT_DIAG_CANCEL: Wait before answering.");
    await waitForV4ConversationState((state) => state.state === "streaming", "待取消任务未启动");
    await clickV4Stop();
    await waitForV4ConversationState((state) => state.state === "idle", "取消未结束");
  });
  it("模型重试后收到回复", async function () {
    this.timeout(120000);
    await waitForV4ConversationState((state) => state.state === "idle", "取消未结束");
    await startDraftFromProject(DEFAULT_WORKSPACE);
    await focus();
    await sendV4Prompt("E2E_TTFT_DIAG_RETRY: Reply ttft-diag-retry-ok.");
    await waitForV4AssistantMessageContaining("ttft-diag-retry-ok");
  });
  it("模型返回明确失败后回到空闲态", async function () {
    this.timeout(120000);
    await waitForV4ConversationState((state) => state.state === "idle", "重试未结束");
    await startDraftFromProject(DEFAULT_WORKSPACE);
    await focus();
    await sendV4Prompt("E2E_TTFT_DIAG_FAIL: Fail before any output.");
    const failed = await waitForUpstreamNetworkCapture("E2E_TTFT_DIAG_FAIL");
    expect(failed.statusCode).toBe(400);
    await waitForV4ConversationState((state) => state.state === "idle", "失败轮未结束");
  });

  it("立即引导后主轮工具继续执行并回复", async function () {
    this.timeout(120000);
    await waitForV4ConversationState((state) => state.state === "idle", "失败轮未结束");
    await startDraftFromProject(DEFAULT_WORKSPACE);
    await focus();
    await setInteractionBehavior("guide");
    await focus();
    await sendV4Prompt(
      "E2E_TTFT_DIAG_GUIDE_PARENT: Read .zcode-e2e/ttft-diagnostics/input.txt then reply ttft-diag-guide-ok.",
    );
    await waitForV4ConversationState((state) => state.state === "streaming", "引导主轮未启动");
    await sendV4Prompt("E2E_TTFT_DIAG_GUIDE_INPUT: Keep the requested final answer.");
    await waitForV4AssistantMessageContaining("ttft-diag-guide-ok");
    await setInteractionBehavior("queue");
  });
  it("二次确认后保留队列，send-now 提升原输入", async function () {
    this.timeout(180000);
    await waitForV4ConversationState((state) => state.state === "idle", "引导轮未结束");
    await startDraftFromProject(DEFAULT_WORKSPACE);
    await focus();
    await sendV4Prompt("E2E_TTFT_DIAG_PAUSE: Wait before responding.");
    await waitForV4ConversationState((state) => state.state === "streaming", "暂停主轮未启动");
    await sendV4Prompt("E2E_TTFT_DIAG_HELD: Reply ttft-diag-held-ok.");
    await waitForV4QueueCount(1);
    const held = (await getV4QueueItems())[0]!;
    await clickV4Stop();
    await waitForV4ConversationState((state) => state.state === "idle", "暂停主轮未停止");
    await sendV4Prompt("E2E_TTFT_DIAG_CONFIRM: Reply ttft-diag-confirm-ok.");
    await waitForV4PausedQueueSendDialog();
    await clickTestIdByDom(TID_V4_COMPOSER_KEEP_QUEUE_SEND);
    await waitForV4AssistantMessageContaining("ttft-diag-confirm-ok");
    expect((await getV4QueueItems())[0]?.queueItemId).toBe(held.queueItemId);
    await clickV4QueueItemSendNow(held.queueItemId);
    await waitForV4AssistantMessageContaining("ttft-diag-held-ok");
  });
});
