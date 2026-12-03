import { mkdir, writeFile } from "node:fs/promises";
import { resolveE2ERuntimePath } from "#e2e/helpers/e2e-runtime-paths";
import { readTtftOtlpRequestCount } from "#e2e/helpers/ttft-otlp-fixture";
import { waitForUpstreamNetworkRequestStarted } from "#e2e/helpers/upstream-capture";
import {
  clickV4Send,
  prepareV4ConversationE2E,
  sendV4Prompt,
  setV4ComposerText,
  startNewV4Draft,
  waitForV4AssistantMessageContaining,
  waitForV4ConversationState,
} from "#e2e/helpers/v4-conversation";

describe("TTFT01 旧 OTLP 配置下的真实 Composer", () => {
  before(async () => {
    await prepareV4ConversationE2E();
    await mkdir(resolveE2ERuntimePath("ttft"), { recursive: true });
    await writeFile(
      resolveE2ERuntimePath("ttft", "input.txt"),
      "E2E_TTFT_TOOL_FILE_CONTENT",
      "utf8",
    );
  });

  afterEach(async () => {
    await waitForV4ConversationState((state) => state.state === "idle", "本轮发送尚未结束");
    expect(await readTtftOtlpRequestCount()).toBe(0);
  });

  it("正文先到，仍收到完整回复", async () => {
    await sendV4Prompt("E2E_TTFT_STAGE_TEXT: Reply exactly ttft-stage-text-ok.");
    await waitForV4AssistantMessageContaining("ttft-stage-text-ok");
  });

  it("思考先到，延迟 ACK 时仍收到完整回复", async () => {
    await browser.execute(() => {
      (window as unknown as { __zcodeTransportDelayE2E: unknown }).__zcodeTransportDelayE2E = {
        commandMs: 250,
        ackMs: 7000,
      };
    });
    await setV4ComposerText("E2E_TTFT_STAGE_REASONING: Reply exactly ttft-stage-reasoning-ok.");
    await clickV4Send();
    await waitForUpstreamNetworkRequestStarted("E2E_TTFT_STAGE_REASONING");
    const delay = await browser.execute(
      () =>
        (
          window as unknown as {
            __zcodeTransportDelayE2E?: { consumed?: boolean; ackReleased?: boolean };
          }
        ).__zcodeTransportDelayE2E,
    );
    expect(delay?.consumed).toBe(true);
    expect(delay?.ackReleased).toBeFalsy();
    await waitForV4AssistantMessageContaining("ttft-stage-reasoning-ok");
  });

  it("工具先到，执行后仍收到完整回复", async () => {
    await startNewV4Draft();
    await sendV4Prompt(
      "E2E_TTFT_STAGE_TOOL: Read the readonly fixture, then reply exactly ttft-stage-tool-ok.",
    );
    await waitForV4AssistantMessageContaining("ttft-stage-tool-ok");
  });
});
