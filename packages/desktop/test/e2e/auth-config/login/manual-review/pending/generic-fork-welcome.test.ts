import { DesktopCommandIds } from "@zcode/shared";
import {
  TID_LOGIN_API_KEY_CONTINUE_BUTTON,
  TID_LOGIN_API_KEY_ERROR,
  TID_LOGIN_API_KEY_INPUT,
  TID_LOGIN_TRIGGER,
  TID_MODEL_PROVIDER_ADD_PROVIDER_BUTTON,
  TID_MODEL_PROVIDER_API_FORMAT_TRIGGER,
  TID_MODEL_PROVIDER_API_KEY_INPUT,
  TID_MODEL_PROVIDER_BASE_URL_INPUT,
  TID_MODEL_PROVIDER_TEMPLATE_BACK_BUTTON,
  TID_MODEL_PROVIDER_TEMPLATE_ITEM,
  TID_OAUTH_LOGIN_BUTTON,
  TID_SETTINGS_BACK_BUTTON,
  TID_SETTINGS_SECTION_NAV,
  testId,
} from "@zcode/shared/test-ids";
import {
  clickTestIdByDom,
  readModelProviders,
  seedCredentials,
  waitForTestIdByDom,
} from "#e2e/helpers/desktop-app";
import { sel } from "#e2e/helpers/selectors";
import { openModelProviderSettings } from "#e2e/helpers/settings-model-provider-boundary";

const GLM_TEMPLATES = [
  [
    "bigmodel-api",
    "BigModel Coding Plan",
    "https://open.bigmodel.cn/api/anthropic",
    /\/v1\/messages/,
  ],
  ["zai-api", "Z.ai Coding Plan", "https://api.z.ai/api/anthropic", /\/v1\/messages/],
  [
    "bigmodel-standard-api",
    "BigModel API",
    "https://open.bigmodel.cn/api/paas/v4",
    /\/chat\/completions/,
  ],
  ["zai-standard-api", "Z.ai API", "https://api.z.ai/api/paas/v4", /\/chat\/completions/],
] as const;

describe("GF-01 通用版首次启动", () => {
  it("没有账号或家族配置时可进入模型设置并配置兼容 API", async () => {
    await waitForTestIdByDom("generic-provider-setup");
    expect(await browser.$(sel(TID_OAUTH_LOGIN_BUTTON)).isExisting()).toBe(false);
    await clickTestIdByDom("generic-provider-open-settings");
    try {
      await waitForTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "modelProvider"));
    } catch (error) {
      const body = await browser.execute(() => document.body.innerText.slice(0, 500));
      throw new Error(`Model settings did not open. Visible text: ${body}`, { cause: error });
    }
    expect(await browser.$(sel("generic-provider-setup")).isExisting()).toBe(false);
    expect(await browser.$(sel(testId(TID_SETTINGS_SECTION_NAV, "shares"))).isExisting()).toBe(
      false,
    );
    await $('[data-model-provider-detail-scroll="true"]').waitForDisplayed();
    await waitForTestIdByDom("model-provider-empty");
    await $('[data-model-provider-navigation-scroll="true"]').waitForExist({ reverse: true });
    // 模拟通用版打开保留旧登录资料的存储，刷新仍应只更新供应商目录。
    await seedCredentials("e2e-legacy-zcode-account");
    const sceneOrigin = await browser.electron.execute(() => process.env.ZCODE_TEST_BASE_URL);
    if (!sceneOrigin?.startsWith("http://127.0.0.1:"))
      throw new Error("Missing Client Scenes fixture");
    await $('button[aria-label="Refresh"]').click();
    await clickTestIdByDom(TID_MODEL_PROVIDER_ADD_PROVIDER_BUTTON);
    await waitForTestIdByDom(testId(TID_MODEL_PROVIDER_TEMPLATE_ITEM, "custom"));
    expect(await browser.$('[data-provider-template-group="zhipu"]').isExisting()).toBe(false);
    for (const [id] of GLM_TEMPLATES) {
      await waitForTestIdByDom(testId(TID_MODEL_PROVIDER_TEMPLATE_ITEM, id));
    }
    await clickTestIdByDom(TID_MODEL_PROVIDER_TEMPLATE_BACK_BUTTON);
    await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "personalization"));
    await waitForTestIdByDom("system-prompt-editor");
    expect(await browser.$(sel("project-prompt-editor")).isExisting()).toBe(false);

    await clickTestIdByDom(TID_SETTINGS_BACK_BUTTON);
    await waitForTestIdByDom("generic-provider-setup");
    await clickTestIdByDom("generic-provider-open-settings");
    await waitForTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "modelProvider"));
    // WebDriver 的页面按键不经过 Electron 的原生菜单。复用 Cmd/Ctrl+W 派发的真实命令。
    await browser.execute(async (id) => {
      await (
        window as unknown as {
          zcode: { executeDesktopCommand(command: string): Promise<void> };
        }
      ).zcode.executeDesktopCommand(id);
    }, DesktopCommandIds.CloseActiveContext);
    await waitForTestIdByDom("generic-provider-setup");

    await browser.$(sel("generic-provider-base-url")).setValue("https://api.example.test/v1");
    await browser.execute(() => {
      document
        .querySelector<HTMLInputElement>('[data-testid="generic-provider-base-url"]')
        ?.form?.requestSubmit();
    });
    expect(await readModelProviders()).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ baseUrl: "https://api.example.test/v1" })]),
    );
    await waitForTestIdByDom("generic-provider-setup");
    await browser.$(sel("generic-provider-name")).setValue("GF-01 local API");
    await browser.$(sel("generic-provider-base-url")).setValue("invalid");
    await browser.$(sel(TID_LOGIN_API_KEY_INPUT)).setValue("e2e-generic-fork-fixture");
    await browser.$(sel("generic-provider-model")).setValue("gf-01-model");
    await clickTestIdByDom(TID_LOGIN_API_KEY_CONTINUE_BUTTON);
    await waitForTestIdByDom(TID_LOGIN_API_KEY_ERROR);
    await browser.$(sel("generic-provider-base-url")).setValue("http://127.0.0.1:18080/v1");
    await clickTestIdByDom(TID_LOGIN_API_KEY_CONTINUE_BUTTON);
    await browser.$(sel("generic-provider-setup")).waitForExist({ reverse: true });

    expect(await readModelProviders()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "GF-01 local API",
          apiFormat: "openai-chat-completions",
          models: expect.arrayContaining([expect.objectContaining({ id: "gf-01-model" })]),
        }),
      ]),
    );
    await browser.refresh();
    await waitForTestIdByDom(TID_LOGIN_TRIGGER);
    expect(await browser.$(sel("generic-provider-setup")).isExisting()).toBe(false);
    await $('[data-draft-suggested-prompt="e2e-scheduled-task"]').waitForDisplayed();
    expect(await $('[data-draft-suggested-prompt="e2e-idle-time-task"]').isExisting()).toBe(false);
    expect(
      await browser
        .$('[aria-label="Mobile remote control"], [aria-label="移动端远程控制"]')
        .isExisting(),
    ).toBe(false);

    await openModelProviderSettings();
    await $('[data-model-provider-navigation-scroll="true"]').waitForDisplayed();
    for (const [id, name, baseUrl, format] of GLM_TEMPLATES) {
      await clickTestIdByDom(TID_MODEL_PROVIDER_ADD_PROVIDER_BUTTON);
      await clickTestIdByDom(testId(TID_MODEL_PROVIDER_TEMPLATE_ITEM, id));
      await expect($(sel(TID_MODEL_PROVIDER_BASE_URL_INPUT))).toHaveValue(baseUrl);
      await expect($(sel(TID_MODEL_PROVIDER_API_FORMAT_TRIGGER))).toHaveText(format);
      const key = `e2e-${id}-key`;
      const keyInput = $(sel(TID_MODEL_PROVIDER_API_KEY_INPUT));
      await keyInput.setValue(key);
      await browser.keys("Tab");
      await browser.waitUntil(
        async () =>
          (await readModelProviders()).some(
            (provider) => provider.name === name && provider.apiKey === key,
          ),
        { timeout: 15_000, timeoutMsg: `${name} 的手动 API Key 未保存` },
      );
      expect(await $(sel(TID_OAUTH_LOGIN_BUTTON)).isExisting()).toBe(false);
    }
    const requests = await fetch(new URL("/__e2e/client-scenes-requests", sceneOrigin));
    expect(await requests.json()).toEqual({ accountProfileRequests: 0 });
  });
});
