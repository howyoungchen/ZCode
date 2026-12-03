import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_SETTINGS_BACK_BUTTON,
  TID_SETTINGS_PAGE,
  TID_SETTINGS_PERSONALIZATION_CANCEL,
  TID_SETTINGS_PERSONALIZATION_SAVE,
  TID_SETTINGS_PERSONALIZATION_SIZE_HINT,
  TID_SETTINGS_SECTION_NAV,
  TID_TASK_SETTINGS_BUTTON,
  testId,
} from "@zcode/shared/test-ids";
import {
  clearAppData,
  clickTestIdByDom,
  DEFAULT_WORKSPACE,
  getE2EAppDataPaths,
  setInputValueByTestIdDom,
  waitForWorkspaceApp,
} from "#e2e/helpers/desktop-app";
import { sel } from "#e2e/helpers/selectors";
import { prepareV4ConversationE2E } from "#e2e/helpers/v4-conversation";

const SYSTEM = "system-prompt-editor";
const PREFIX = "user-prompt-prefix";
const SUFFIX = "user-prompt-suffix";
const promptPath = () => join(getE2EAppDataPaths().storageRoot, "system-prompt.json");
const savedPrompts = {
  systemPrompt: "E2E_GF04_FIXED\nAnswer briefly.",
  userPrefix: "E2E_GF04_BEFORE\n",
  userSuffix: "\nE2E_GF04_AFTER",
};

async function selectSection(id: string) {
  await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, id), { timeout: 15000 });
}

async function openPrompts() {
  await clickTestIdByDom(TID_TASK_SETTINGS_BUTTON, { timeout: 15000 });
  await $(sel(TID_SETTINGS_PAGE)).waitForDisplayed({ timeout: 15000 });
  await selectSection("personalization");
  await $(sel(SYSTEM)).waitForEnabled({ timeout: 15000 });
}

async function expectSaved(value: unknown) {
  const expected = JSON.stringify(value, null, 2) + "\n";
  await browser.waitUntil(
    async () => (await readFile(promptPath(), "utf8").catch(() => null)) === expected,
    { timeout: 15000, timeoutMsg: "提示词设置没有按预期保存" },
  );
  await $(sel(TID_SETTINGS_PERSONALIZATION_SAVE)).waitForEnabled({
    reverse: true,
    timeout: 15000,
  });
}

describe("GF-04 提示词设置", () => {
  beforeEach(async () => {
    const back = $(sel(TID_SETTINGS_BACK_BUTTON));
    if (await back.isDisplayed()) await back.click();
    await prepareV4ConversationE2E({ skipProvider: true });
    await waitForWorkspaceApp(DEFAULT_WORKSPACE, 30000);
    await rm(promptPath(), { force: true });
  });

  after(async () => {
    await clearAppData();
  });

  it("直达预填的固定正文，显式保存三个字段并保护指令文件", async () => {
    const agents = join(getE2EAppDataPaths().storageRoot, "AGENTS.md");
    const instruction = "E2E_GF04_INSTRUCTIONS\n";
    await mkdir(getE2EAppDataPaths().storageRoot, { recursive: true });
    await writeFile(agents, instruction);
    try {
      await openPrompts();
      const group = await browser.execute(() =>
        Array.from(
          document.querySelectorAll<HTMLElement>(
            '[aria-labelledby="settings-sidebar-group-agentCapabilities"] [data-settings-section-nav]',
          ),
          (item) => item.dataset.settingsSectionNav,
        ),
      );
      expect(group[0]).toBe("personalization");
      const builtIn = await $(sel(SYSTEM)).getValue();
      expect(builtIn).toMatch(/^You are ZCode, an interactive agent/u);
      expect(builtIn).toContain("# Harness");
      expect(await $(sel(PREFIX)).getValue()).toBe("");
      expect(await $(sel(SUFFIX)).getValue()).toBe("");
      expect(await $(sel("system-prompt-mode")).isExisting()).toBe(false);
      expect(await $(sel("project-prompt-editor")).isExisting()).toBe(false);
      expect(await $(sel("settings-personalization-editor")).isExisting()).toBe(false);

      await setInputValueByTestIdDom(SYSTEM, savedPrompts.systemPrompt);
      await setInputValueByTestIdDom(PREFIX, savedPrompts.userPrefix);
      await setInputValueByTestIdDom(SUFFIX, savedPrompts.userSuffix);
      await expect(readFile(promptPath(), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      await $(sel(SUFFIX)).click();
      await browser.keys([process.platform === "darwin" ? "Meta" : "Control", "s"]);
      await expectSaved(savedPrompts);
      if (process.platform !== "win32") {
        expect((await stat(promptPath())).mode & 0o777).toBe(0o600);
      }
      expect(await readFile(agents, "utf8")).toBe(instruction);

      await selectSection("general");
      await selectSection("personalization");
      await $(sel(SYSTEM)).waitForEnabled({ timeout: 15000 });
      expect(await $(sel(SYSTEM)).getValue()).toBe(savedPrompts.systemPrompt);
      expect(await $(sel(PREFIX)).getValue()).toBe(savedPrompts.userPrefix);
      expect(await $(sel(SUFFIX)).getValue()).toBe(savedPrompts.userSuffix);
      await clickTestIdByDom("system-prompt-reset", { timeout: 15000 });
      expect(await $(sel(SYSTEM)).getValue()).toBe(builtIn);
      expect(await $(sel(PREFIX)).getValue()).toBe("");
      expect(await $(sel(SUFFIX)).getValue()).toBe("");
      await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
      await expectSaved({ systemPrompt: null, userPrefix: "", userSuffix: "" });
    } finally {
      await rm(agents, { force: true });
    }
  });

  it("保留跨分区草稿，取消后回到基线并在重读时采纳外部配置", async () => {
    await writeFile(promptPath(), JSON.stringify(savedPrompts));
    await openPrompts();
    await setInputValueByTestIdDom(PREFIX, "E2E_GF04_DRAFT");
    await selectSection("general");
    await selectSection("personalization");
    await $(sel(PREFIX)).waitForEnabled({ timeout: 15000 });
    expect(await $(sel(PREFIX)).getValue()).toBe("E2E_GF04_DRAFT");
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_CANCEL, { timeout: 15000 });
    expect(await $(sel(PREFIX)).getValue()).toBe(savedPrompts.userPrefix);

    await setInputValueByTestIdDom(PREFIX, "E2E_GF04_STALE");
    await selectSection("general");
    await writeFile(promptPath(), JSON.stringify({ ...savedPrompts, userPrefix: "外部设置" }));
    await selectSection("personalization");
    await browser.waitUntil(async () => (await $(sel(PREFIX)).getValue()) === "外部设置", {
      timeout: 15000,
    });
    expect(await $(sel(TID_SETTINGS_PERSONALIZATION_SAVE)).isEnabled()).toBe(false);
  });

  it("回显旧系统正文，在显式保存时采用三字段格式", async () => {
    const old = { mode: "append", content: "E2E_GF04_LEGACY" };
    await writeFile(promptPath(), JSON.stringify(old));
    await openPrompts();
    const fixedText = await $(sel(SYSTEM)).getValue();
    expect(fixedText).toMatch(/^You are ZCode, an interactive agent/u);
    expect(fixedText.endsWith("\n\n" + old.content)).toBe(true);
    expect(JSON.parse(await readFile(promptPath(), "utf8"))).toEqual(old);
    await setInputValueByTestIdDom(PREFIX, "新前缀\n");
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
    await expectSaved({ systemPrompt: fixedText, userPrefix: "新前缀\n", userSuffix: "" });
  });

  it("拦截空系统正文和超限 UTF-8 内容", async () => {
    await openPrompts();
    const defaultSystem = await $(sel(SYSTEM)).getValue();
    await setInputValueByTestIdDom(SYSTEM, " ");
    expect(await $(sel(TID_SETTINGS_PERSONALIZATION_SAVE)).isEnabled()).toBe(false);
    await setInputValueByTestIdDom(SYSTEM, defaultSystem);
    await setInputValueByTestIdDom(SUFFIX, "中".repeat(35 * 1024));
    await $(sel(TID_SETTINGS_PERSONALIZATION_SIZE_HINT)).waitForDisplayed({ timeout: 15000 });
    expect(await $(sel(TID_SETTINGS_PERSONALIZATION_SAVE)).isEnabled()).toBe(false);
    await setInputValueByTestIdDom(SUFFIX, "\n限内文本");
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
    await expectSaved({ systemPrompt: null, userPrefix: "", userSuffix: "\n限内文本" });
  });

  it("保存中切换分区，文件锁超时后仍可重试草稿", async () => {
    const lockDir = `${promptPath()}.lock`;
    await mkdir(lockDir);
    await writeFile(
      join(lockDir, "owner-e2e-holder.json"),
      JSON.stringify({ pid: process.pid, createdAt: Date.now(), token: "e2e-holder" }),
    );
    const newPrefix = "E2E_GF04_RETRY";
    try {
      await openPrompts();
      await setInputValueByTestIdDom(PREFIX, newPrefix);
      await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
      await selectSection("general");
      await selectSection("personalization");
      await $(sel(TID_SETTINGS_PERSONALIZATION_SAVE)).waitForEnabled({ timeout: 20000 });
      expect(await $(sel(PREFIX)).getValue()).toBe(newPrefix);
    } finally {
      await rm(lockDir, { recursive: true, force: true });
    }
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
    await expectSaved({ systemPrompt: null, userPrefix: newPrefix, userSuffix: "" });
  });
});
