import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { TID_SETTINGS_SECTION_NAV, TID_TASK_SETTINGS_BUTTON, testId } from "@zcode/shared/test-ids";
import {
  clickTestIdByDom,
  DEFAULT_WORKSPACE,
  getE2EAppDataPaths,
  waitForTestIdByDom,
  waitForWorkspaceApp,
} from "#e2e/helpers/desktop-app";
import { sel } from "#e2e/helpers/selectors";

describe("GF-03 内置工具设置", () => {
  const promptPath = () => join(getE2EAppDataPaths().storageRoot, "system-prompt.json");

  after(async () => {
    await rm(promptPath(), { force: true });
  });

  it("展示内置目录，支持查找、禁用和恢复默认，内部项只读", async () => {
    await waitForWorkspaceApp(DEFAULT_WORKSPACE, 30_000);
    await writeFile(promptPath(), "{");
    await clickTestIdByDom(TID_TASK_SETTINGS_BUTTON);
    await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "builtinTools"));
    await waitForTestIdByDom("builtin-tool-search");
    try {
      await browser.waitUntil(
        () => browser.execute(() => document.querySelectorAll("[data-builtin-tool]").length >= 40),
        { timeout: 15000 },
      );
    } catch (error) {
      const body = await browser.execute(() => document.body.innerText.slice(-550));
      throw new Error(`CLI catalog did not render. Visible text: ${body}`, { cause: error });
    }

    const search = browser.$(sel("builtin-tool-search"));
    expect(await browser.$(sel("builtin-tool-OffPeakCreate")).isExisting()).toBe(false);
    expect(await browser.$(sel("builtin-tool-OffPeakList")).isExisting()).toBe(false);
    await search.setValue("DeferredToolCall");
    await waitForTestIdByDom("builtin-tool-DeferredToolCall");
    expect(await browser.$(sel("builtin-tool-toggle-DeferredToolCall")).isExisting()).toBe(false);

    await search.setValue("WebSearch");
    await waitForTestIdByDom("builtin-tool-WebSearch");
    expect(await browser.$(sel("builtin-tool-WebSearch")).getText()).toMatch(
      /native web search|原生网页搜索/i,
    );

    await search.setValue("WebFetch");
    const toolToggle = browser.$(sel("builtin-tool-toggle-WebFetch"));
    await toolToggle.waitForDisplayed();
    expect(await toolToggle.getAttribute("aria-checked")).toBe("true");
    await toolToggle.click();
    await browser.waitUntil(
      async () => (await toolToggle.getAttribute("aria-checked")) === "false",
    );
    await clickTestIdByDom("builtin-tools-reset");
    await browser.waitUntil(async () => (await toolToggle.getAttribute("aria-checked")) === "true");
  });
});
