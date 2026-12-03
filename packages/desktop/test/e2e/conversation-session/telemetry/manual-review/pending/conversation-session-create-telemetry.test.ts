import { captureOutboundReportRequests } from "#e2e/helpers/conversation-telemetry-parity-capture";
import {
  clearAppData,
  DEFAULT_WORKSPACE,
  waitForDefaultWorkspaceReady,
} from "#e2e/helpers/desktop-app";
import { startDraftFromProject } from "#e2e/helpers/project-sidebar";
import {
  prepareV4ConversationE2E,
  selectV4TaskById,
  sendV4Prompt,
  startNewV4Draft,
  waitForV4ComposerSelectionReady,
  waitForV4Pane,
  waitForV4TimelineContaining,
} from "#e2e/helpers/v4-conversation";

describe("TEL11 创建会话时关闭外发遥测", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
  });

  it("预热、首发、续发和重开都不发送产品遥测", async function () {
    this.timeout(360_000);
    await waitForDefaultWorkspaceReady(90_000);
    await prepareV4ConversationE2E();
    // 原因：准备 helper 可复用启动空态；只有真实点击项目新建才产生 project 来源。
    await startDraftFromProject(DEFAULT_WORKSPACE);
    const reportCount = await captureOutboundReportRequests();
    await waitForV4ComposerSelectionReady();
    expect(await reportCount()).toBe(0);
    await sendV4Prompt('E2E_SESSION_CREATE_TELEMETRY_FIRST: Reply exactly "SESSION_CREATE_OK".');
    await waitForV4TimelineContaining("SESSION_CREATE_OK", 60_000);
    const pane = await waitForV4Pane(
      (state) => !!state.sessionId && state.sessionId !== "draft" && !state.canStop,
      "首发未创建正式 session",
      60_000,
    );
    const sessionId = pane.sessionId!;
    await sendV4Prompt('E2E_SESSION_CREATE_TELEMETRY_NEXT: Reply exactly "SESSION_NEXT_OK".');
    await waitForV4TimelineContaining("SESSION_NEXT_OK", 60_000);
    await waitForV4Pane((state) => !state.canStop, "后续轮次没有结束", 60_000);
    await startNewV4Draft();
    await waitForV4ComposerSelectionReady();
    await selectV4TaskById(sessionId);
    await waitForV4Pane((state) => state.sessionId === sessionId, "历史重开失败", 30_000);
    expect(await reportCount()).toBe(0);

    // 使用真实 Group 页新建入口，不能直接修改 store 伪造 create_source。
    const tabs = await $$('[role="tab"]');
    let groupTab;
    for (const tab of tabs) {
      if (["Group", "分组"].includes((await tab.getText()).trim())) groupTab = tab;
    }
    if (!groupTab) throw new Error("没有 Group 视图入口");
    await groupTab.click();
    await startNewV4Draft();
    await waitForV4ComposerSelectionReady();
    expect(await reportCount()).toBe(0);
    await sendV4Prompt('E2E_SESSION_CREATE_TELEMETRY_GROUP: Reply exactly "SESSION_GROUP_OK".');
    await waitForV4TimelineContaining("SESSION_GROUP_OK", 60_000);
    await waitForV4Pane((state) => !state.canStop, "Group 首发未结束", 60_000);
    // 重载后的默认空态直接发首条消息；没有新建点击来设置来源。
    await startNewV4Draft();
    await browser.refresh();
    // Group 视图没有 Project 侧栏项；刷新后以实际草稿 pane 就绪为准。
    await waitForV4Pane(
      (state) => !state.sessionId || state.sessionId === "draft",
      "刷新后草稿未就绪",
      90_000,
    );
    await waitForV4ComposerSelectionReady();
    await sendV4Prompt('E2E_SESSION_CREATE_TELEMETRY_DIRECT: Reply exactly "SESSION_DIRECT_OK".');
    await waitForV4TimelineContaining("SESSION_DIRECT_OK", 60_000);
    await waitForV4Pane((state) => !state.canStop, "默认空态首发未结束", 60_000);
    expect(await reportCount()).toBe(0);
  });
});
