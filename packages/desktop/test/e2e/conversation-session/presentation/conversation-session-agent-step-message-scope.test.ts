import { captureOutboundReportRequests } from "#e2e/helpers/conversation-telemetry-parity-capture";
import { clearAppData } from "#e2e/helpers/desktop-app";
import { waitForUpstreamNetworkCapture } from "#e2e/helpers/upstream-capture";
import {
  prepareV4ConversationE2E,
  sendV4Prompt,
  waitForV4AssistantMessageContaining,
  waitForV4ConversationState,
  waitForV4ComposerText,
  waitForV4UserMessageContaining,
} from "#e2e/helpers/v4-conversation";

const FIRST_MARKER = "E2E_AGENT_STEP_MESSAGE_SCOPE_FIRST_";
const SECOND_MARKER = "E2E_AGENT_STEP_MESSAGE_SCOPE_SECOND_";
const FIRST_REPLY = "agent-step-scope-first-ok";
const SECOND_REPLY = "agent-step-scope-second-ok";
describe("同一会话多轮执行 E2E", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
  });

  it("同一会话连续完成两轮且不发送产品遥测", async function () {
    this.timeout(150000);

    await prepareV4ConversationE2E();
    const reportCount = await captureOutboundReportRequests();

    const runId = Date.now();
    const firstPrompt = `${FIRST_MARKER}${runId}: Reply with exactly "${FIRST_REPLY}" and no other text.`;
    await sendV4Prompt(firstPrompt);
    await waitForV4ComposerText("", "agent step scope 首轮发送后输入框没有清空");
    await waitForV4UserMessageContaining(firstPrompt);
    await waitForUpstreamNetworkCapture(`${FIRST_MARKER}${runId}`);
    await waitForV4AssistantMessageContaining(FIRST_REPLY);
    const firstSnapshot = await waitForV4ConversationState(
      (snapshot) => snapshot.state === "idle" && snapshot.queueCount === 0,
      "agent step scope 首轮没有完成",
      90000,
    );

    const secondPrompt = `${SECOND_MARKER}${runId}: Reply with exactly "${SECOND_REPLY}" and no other text.`;
    await sendV4Prompt(secondPrompt);
    await waitForV4ComposerText("", "agent step scope 第二轮发送后输入框没有清空");
    await waitForV4UserMessageContaining(secondPrompt);
    await waitForUpstreamNetworkCapture(`${SECOND_MARKER}${runId}`);
    await waitForV4AssistantMessageContaining(SECOND_REPLY);
    const secondSnapshot = await waitForV4ConversationState(
      (snapshot) => snapshot.state === "idle" && snapshot.queueCount === 0,
      "agent step scope 第二轮没有完成",
      90000,
    );

    expect(secondSnapshot.sessionId || secondSnapshot.taskId).toBe(
      firstSnapshot.sessionId || firstSnapshot.taskId,
    );

    expect(await reportCount()).toBe(0);
  });
});
