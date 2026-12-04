import {
  testId,
  TID_SETTINGS_BACK_BUTTON,
  TID_SETTINGS_SECTION_NAV,
  TID_TASK_SETTINGS_BUTTON,
  TID_V4_COMPOSER_CUA_ENTRY,
} from "@zcode/shared/test-ids";
import {
  clickTestIdByDom,
  DEFAULT_WORKSPACE,
  waitForTestIdByDom,
  waitForWorkspaceApp,
} from "#e2e/helpers/desktop-app";

const computerUse = () =>
  browser.$(
    '[role="switch"][aria-label="Enable Computer Use"], [role="switch"][aria-label="启用电脑控制"]',
  );
const composerButton = () =>
  browser.$(
    '[role="switch"][aria-label="Show Computer Use button in the composer"], [role="switch"][aria-label="在输入框显示电脑操作按钮"]',
  );

describe("GCU-01 Windows 电脑控制设置", () => {
  it("在本地工作区显式启用，并从输入框访问电脑控制", async function () {
    if (process.platform !== "win32" || process.arch !== "x64") return this.skip();
    await waitForWorkspaceApp(DEFAULT_WORKSPACE, 30_000);
    await clickTestIdByDom(TID_TASK_SETTINGS_BUTTON);
    await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "computerUse"));

    await computerUse().waitForClickable();
    expect(await computerUse().getAttribute("aria-checked")).toBe("false");
    expect(await composerButton().isEnabled()).toBe(false);

    await computerUse().click();
    await browser.waitUntil(
      async () => (await computerUse().getAttribute("aria-checked")) === "true",
    );
    await composerButton().waitForClickable();
    await composerButton().click();
    await browser.waitUntil(
      async () => (await composerButton().getAttribute("aria-checked")) === "true",
    );
    await clickTestIdByDom(TID_SETTINGS_BACK_BUTTON);
    await waitForTestIdByDom(TID_V4_COMPOSER_CUA_ENTRY);
  });
});
