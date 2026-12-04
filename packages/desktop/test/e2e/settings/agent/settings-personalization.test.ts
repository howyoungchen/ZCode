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
};

async function selectSection(id: string) {
  await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, id), { timeout: 15000 });
}

async function openPrompts({ waitForEditor = true } = {}) {
  await clickTestIdByDom(TID_TASK_SETTINGS_BUTTON, { timeout: 15000 });
  await $(sel(TID_SETTINGS_PAGE)).waitForDisplayed({ timeout: 15000 });
  await selectSection("personalization");
  if (waitForEditor) await $(sel(SYSTEM)).waitForEnabled({ timeout: 15000 });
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

  it("直达预填的固定正文，显式保存系统提示词并保护指令文件", async () => {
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
      expect(await $(sel(PREFIX)).isExisting()).toBe(false);
      expect(await $(sel(SUFFIX)).isExisting()).toBe(false);
      expect(await $(sel("system-prompt-mode")).isExisting()).toBe(false);
      expect(await $(sel("project-prompt-editor")).isExisting()).toBe(false);
      expect(await $(sel("settings-personalization-editor")).isExisting()).toBe(false);

      await setInputValueByTestIdDom(SYSTEM, savedPrompts.systemPrompt);
      await expect(readFile(promptPath(), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      await $(sel(SYSTEM)).click();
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
      await clickTestIdByDom("system-prompt-reset", { timeout: 15000 });
      expect(await $(sel(SYSTEM)).getValue()).toBe(builtIn);
      await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
      await expectSaved({ systemPrompt: null });
    } finally {
      await rm(agents, { force: true });
    }
  });

  it("保留跨分区草稿，取消后回到基线并在重读时采纳外部配置", async () => {
    await writeFile(promptPath(), JSON.stringify(savedPrompts));
    await openPrompts();
    await setInputValueByTestIdDom(SYSTEM, "E2E_GF04_DRAFT");
    await selectSection("general");
    await selectSection("personalization");
    await $(sel(SYSTEM)).waitForEnabled({ timeout: 15000 });
    expect(await $(sel(SYSTEM)).getValue()).toBe("E2E_GF04_DRAFT");
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_CANCEL, { timeout: 15000 });
    expect(await $(sel(SYSTEM)).getValue()).toBe(savedPrompts.systemPrompt);

    await setInputValueByTestIdDom(SYSTEM, "E2E_GF04_STALE");
    await selectSection("general");
    await writeFile(promptPath(), JSON.stringify({ systemPrompt: "外部设置" }));
    await selectSection("personalization");
    await browser.waitUntil(async () => (await $(sel(SYSTEM)).getValue()) === "外部设置", {
      timeout: 15000,
    });
    expect(await $(sel(TID_SETTINGS_PERSONALIZATION_SAVE)).isEnabled()).toBe(false);
  });

  it("窄容器中俄语的提示词操作按钮完整显示", async () => {
    await openPrompts();
    const initialLocale = await browser.execute(() => document.documentElement.lang);
    try {
      await browser.execute(() => {
        const actions = Reflect.get(window, "__testActions") as { setLocale(value: string): void };
        actions.setLocale("ru-RU");
      });
      await browser.waitUntil(() =>
        browser.execute(() => document.documentElement.lang === "ru-RU"),
      );
      const layout = await browser.execute((saveTestId) => {
        const save = document.querySelector<HTMLElement>(`[data-testid="${saveTestId}"]`);
        const buttons = save?.parentElement;
        if (!buttons) throw new Error("Missing settings actions");
        const before = buttons.style.maxWidth;
        buttons.style.maxWidth = "300px";
        try {
          const bounds = buttons.getBoundingClientRect();
          const children = Array.from(buttons.querySelectorAll("button"));
          const positions = children.map((child) => {
            const { left, right, top } = child.getBoundingClientRect();
            return {
              label: child.textContent,
              left: left - bounds.left,
              right: right - bounds.left,
              top,
            };
          });
          return {
            count: children.length,
            wraps: new Set(positions.map(({ top }) => top)).size > 1,
            fits: positions.every(({ left, right }) => left >= -1 && right <= bounds.width + 1),
            positions,
          };
        } finally {
          buttons.style.maxWidth = before;
        }
      }, TID_SETTINGS_PERSONALIZATION_SAVE);
      expect(layout).toMatchObject({ count: 3, wraps: true, fits: true });
    } finally {
      await browser.execute((locale) => {
        const actions = Reflect.get(window, "__testActions") as { setLocale(value: string): void };
        actions.setLocale(locale);
      }, initialLocale);
    }
  });

  it("回显旧追加格式的系统正文，保存后写入单字段", async () => {
    const old = { mode: "append", content: "E2E_GF04_LEGACY" };
    await writeFile(promptPath(), JSON.stringify(old));
    await openPrompts();
    const fixedText = await $(sel(SYSTEM)).getValue();
    expect(fixedText).toMatch(/^You are ZCode, an interactive agent/u);
    expect(fixedText.endsWith("\n\n" + old.content)).toBe(true);
    expect(JSON.parse(await readFile(promptPath(), "utf8"))).toEqual(old);
    const updatedText = fixedText + "\n新的编辑";
    await setInputValueByTestIdDom(SYSTEM, updatedText);
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
    await expectSaved({ systemPrompt: updatedText });
  });

  it("保留旧三字段配置的系统正文，保存后清理用户消息前后缀", async () => {
    const legacy = { ...savedPrompts, userPrefix: "before ", userSuffix: " after" };
    await writeFile(promptPath(), JSON.stringify(legacy));
    await openPrompts();
    expect(await $(sel(SYSTEM)).getValue()).toBe(savedPrompts.systemPrompt);
    expect(await $(sel(PREFIX)).isExisting()).toBe(false);
    expect(await $(sel(SUFFIX)).isExisting()).toBe(false);
    expect(JSON.parse(await readFile(promptPath(), "utf8"))).toEqual(legacy);
    await clickTestIdByDom("system-prompt-reset", { timeout: 15000 });
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
    await expectSaved({ systemPrompt: null });
  });

  it("损坏的提示词配置可直接恢复默认，重试读取不会替换文件", async () => {
    const invalid = '{"systemPrompt":';
    await writeFile(promptPath(), invalid);
    await openPrompts({ waitForEditor: false });
    const retry = $("button=Retry");
    await retry.waitForDisplayed({ timeout: 15000 });
    expect(await $(sel(SYSTEM)).isEnabled()).toBe(false);
    await retry.click();
    await retry.waitForDisplayed({ timeout: 15000 });
    expect(await readFile(promptPath(), "utf8")).toBe(invalid);

    await clickTestIdByDom("system-prompt-reset", { timeout: 15000 });
    await expectSaved({ systemPrompt: null });
    await $(sel(SYSTEM)).waitForEnabled({ timeout: 15000 });
    const builtIn = await $(sel(SYSTEM)).getValue();
    expect(builtIn).toMatch(/^You are ZCode, an interactive agent/u);
    await selectSection("general");
    await selectSection("personalization");
    await $(sel(SYSTEM)).waitForEnabled({ timeout: 15000 });
    expect(await $(sel(SYSTEM)).getValue()).toBe(builtIn);
  });

  it("拦截空系统正文和超限 UTF-8 内容", async () => {
    await openPrompts();
    await setInputValueByTestIdDom(SYSTEM, " ");
    expect(await $(sel(SYSTEM)).getAttribute("aria-invalid")).toBe("true");
    expect(await $(sel(TID_SETTINGS_PERSONALIZATION_SAVE)).isEnabled()).toBe(false);
    await setInputValueByTestIdDom(SYSTEM, "中".repeat(35 * 1024));
    await $(sel(TID_SETTINGS_PERSONALIZATION_SIZE_HINT)).waitForDisplayed({ timeout: 15000 });
    expect(await $(sel(SYSTEM)).getAttribute("aria-invalid")).toBe("true");
    expect(await $(sel(TID_SETTINGS_PERSONALIZATION_SAVE)).isEnabled()).toBe(false);
    await setInputValueByTestIdDom(SYSTEM, "\n限内文本");
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
    await expectSaved({ systemPrompt: "\n限内文本" });
  });

  it("保存中切换分区，文件锁超时后仍可重试草稿", async () => {
    const lockDir = `${promptPath()}.lock`;
    await mkdir(lockDir);
    await writeFile(
      join(lockDir, "owner-e2e-holder.json"),
      JSON.stringify({ pid: process.pid, createdAt: Date.now(), token: "e2e-holder" }),
    );
    const newSystem = "E2E_GF04_RETRY";
    try {
      await openPrompts();
      await setInputValueByTestIdDom(SYSTEM, newSystem);
      await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
      await selectSection("general");
      await selectSection("personalization");
      await $(sel(TID_SETTINGS_PERSONALIZATION_SAVE)).waitForEnabled({ timeout: 20000 });
      expect(await $(sel(SYSTEM)).getValue()).toBe(newSystem);
    } finally {
      await rm(lockDir, { recursive: true, force: true });
    }
    await clickTestIdByDom(TID_SETTINGS_PERSONALIZATION_SAVE, { timeout: 15000 });
    await expectSaved({ systemPrompt: newSystem });
  });
});
