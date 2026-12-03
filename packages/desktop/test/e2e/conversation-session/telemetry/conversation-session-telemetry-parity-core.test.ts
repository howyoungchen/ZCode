import { waitForUpstreamRequest } from "#e2e/helpers/conversation-session-network";
import type { RendererTelemetryEventPayload } from "@zcode/shared";
import { clearAppData } from "#e2e/helpers/desktop-app";
import {
  E2E_READONLY_TOOL_FILE_PATH,
  ensureReadonlyToolFixtureFile,
} from "#e2e/helpers/conversation-session-readonly-tool";
import {
  clickV4Stop,
  prepareV4ConversationE2E,
  sendV4Prompt,
  startNewV4Draft,
  waitForV4AssistantMessageContaining,
  waitForV4ConversationState,
  waitForV4ComposerText,
  waitForV4UserMessageContaining,
} from "#e2e/helpers/v4-conversation";
import { captureOutboundReportRequests } from "#e2e/helpers/conversation-telemetry-parity-capture";

const TOOL_MARKER = "E2E_TELEMETRY_PARITY_TOOL";
const TOOL_REPLY = "telemetry-parity-tool-ok";
const COMPACT_MARKER = "E2E_TELEMETRY_PARITY_COMPACT";
const COMPACT_REPLY = "telemetry-parity-compact-seed-ok";
const REASONING_MARKER = "E2E_TELEMETRY_PARITY_REASONING";
const REASONING_REPLY = "telemetry-parity-reasoning-ok";
const STALL_MARKER = "E2E_TELEMETRY_PARITY_STALL";
const STALL_REPLY = "telemetry-parity-stall-ok";
const INTERRUPT_MARKER = "E2E_TELEMETRY_PARITY_INTERRUPT";
const INTERRUPT_PREFIX = "telemetry-parity-interrupt-start";

describe("会话执行与外发遥测关闭 E2E", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
  });

  it("工具、思考、停顿、停止和压缩过程不发送产品遥测", async function () {
    this.timeout(300000);

    await prepareV4ConversationE2E();
    // 原因：旧聚合 helper 隐式创建只读文件；V4 用例显式保留工具执行前置。
    await ensureReadonlyToolFixtureFile();
    const reportCount = await captureOutboundReportRequests();

    await runToolSuccessCase();
    await runCompactionSuccessCase();
    await runReasoningCase();
    await runStreamStallCase();
    await runInterruptedCase();

    await browser.execute(async () => {
      const { zcode } = window as typeof window & {
        zcode: { reportTelemetryEvent(payload: RendererTelemetryEventPayload): Promise<void> };
      };
      await zcode.reportTelemetryEvent({
        context: { clientLanguage: "zh-CN", clientTimezone: "Asia/Shanghai", screenResolution: "" },
        elementName: "E2E_LEGACY_TELEMETRY_IPC",
        eventType: "view",
        eventRegion: "app",
        eventExtraDetail: {},
      });
    });
    expect(await reportCount()).toBe(0);
  });
});

async function runToolSuccessCase(): Promise<void> {
  const prompt = `${TOOL_MARKER}: Read ${E2E_READONLY_TOOL_FILE_PATH}, then reply with exactly "${TOOL_REPLY}".`;
  await sendV4Prompt(prompt);
  await waitForV4ComposerText("", "工具调用 发送后输入框没有清空");
  await waitForV4UserMessageContaining(TOOL_MARKER);
  await waitForV4AssistantMessageContaining(TOOL_REPLY);
  await waitForIdle("工具调用 没有完成");
}

async function runCompactionSuccessCase(): Promise<void> {
  await startNewTaskForParity();
  const prompt = `${COMPACT_MARKER}: Reply with exactly "${COMPACT_REPLY}" and no other text.`;
  await sendV4Prompt(prompt);
  await waitForV4AssistantMessageContaining(COMPACT_REPLY);
  await waitForIdle("compact seed 没有完成");

  await sendV4Prompt("/compact");
  await waitForV4ComposerText("", "/compact 后输入框没有清空");
  await waitForUpstreamRequest(
    { includes: [COMPACT_MARKER, COMPACT_REPLY, "CRITICAL: Respond with TEXT ONLY"] },
    "压缩请求没有到达 provider fixture",
  );
  await waitForIdle("压缩没有完成");
}

async function runReasoningCase(): Promise<void> {
  await startNewTaskForParity();
  const prompt = `${REASONING_MARKER}: Reply with exactly "${REASONING_REPLY}".`;
  await sendV4Prompt(prompt);
  await waitForV4AssistantMessageContaining(REASONING_REPLY);
  await waitForIdle("思考到文本 没有完成");
}

async function runStreamStallCase(): Promise<void> {
  await startNewTaskForParity();
  const prompt = `${STALL_MARKER}: Reply with exactly "${STALL_REPLY}".`;
  await sendV4Prompt(prompt);
  await waitForV4AssistantMessageContaining(STALL_REPLY);
  await waitForIdle("停顿后回复 没有完成");
}

async function runInterruptedCase(): Promise<void> {
  await startNewTaskForParity();
  const prompt = `${INTERRUPT_MARKER}: Start the response, then keep streaming until stopped.`;
  await sendV4Prompt(prompt);
  await waitForV4AssistantMessageContaining(INTERRUPT_PREFIX);
  await waitForV4ConversationState(
    (snapshot) => snapshot.state === "streaming",
    "手动停止 没有进入 streaming",
    30000,
  );
  await clickV4Stop();
  await waitForIdle("手动停止 stop 后没有结束");
}

async function startNewTaskForParity(): Promise<void> {
  await startNewV4Draft();
  // 旧版新草稿的模型目录在 draft DOM ready 后异步回显；给它一个稳定窗口，避免把
  // 旧版自身的瞬时空模型 race 当成 V4 payload 基准。V4 仍由冻结 config 保证立即发送正确。
  await browser.pause(500);
}

async function waitForIdle(message: string): Promise<void> {
  await waitForV4ConversationState(
    (snapshot) => snapshot.state === "idle" && snapshot.queueCount === 0,
    message,
    90000,
  );
}
