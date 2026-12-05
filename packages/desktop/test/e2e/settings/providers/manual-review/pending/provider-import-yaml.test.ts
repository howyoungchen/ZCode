import { readFile } from "node:fs/promises";
import { ModelConfig } from "@zcode/provider";
import { NodePersonalProviderConfigRepository } from "@zcode/provider-node";
import type { IProviderSettingsService } from "@zcode/services";
import {
  TID_MODEL_PROVIDER_ADD_PROVIDER_BUTTON,
  TID_MODEL_PROVIDER_API_FORMAT_TRIGGER,
  TID_MODEL_PROVIDER_API_KEY_INPUT,
  TID_MODEL_PROVIDER_BASE_URL_INPUT,
  TID_MODEL_PROVIDER_IMPORT_PROVIDER_BUTTON,
  TID_MODEL_PROVIDER_IMPORT_PROVIDER_INPUT,
  TID_MODEL_PROVIDER_NAV_ITEM,
  TID_MODEL_PROVIDER_TEMPLATE_PICKER,
  TID_SETTINGS_SECTION_NAV,
  TID_TASK_SETTINGS_BUTTON,
  testId,
} from "@zcode/shared/test-ids";
import {
  clearAppData,
  clickTestIdByDom,
  getE2EAppDataPaths,
  setInputValueByTestIdDom,
} from "#e2e/helpers/desktop-app";
import { restartIntoWorkspace, seedReplayProvider } from "#e2e/helpers/model-provider-restart";
import { clearRendererViewport, setRendererViewport } from "#e2e/helpers/renderer-viewport";
import { sel } from "#e2e/helpers/selectors";
import { prepareV4ConversationE2E } from "#e2e/helpers/v4-conversation";

const TEMPLATE_PROVIDER_ID = "e2e-yaml-template";
const OTHER_PROVIDER_ID = "e2e-yaml-other";
const DEFAULT_SELECTION = { providerId: TEMPLATE_PROVIDER_ID, modelId: "e2e-yaml-old" };
const NEW_PROVIDER_NAME = "E2E YAML Import";
const NEW_BASE_URL = "http://e2e.invalid/new/v1/";
const REPLACEMENT_BASE_URL = "https://e2e.invalid/replacement/v1";
const REPLACEMENT_API_KEY = "e2e-replacement-key";
const COMPACT_WEB_WIDTH = 390;

const INITIAL_YAML = `
name: ${NEW_PROVIDER_NAME}
api:
  type: openai-responses
  baseUrl: ${NEW_BASE_URL}
  headers:
    X-Example: e2e-header-fixture
apiKey: '  e2e-key-fixture  '
apiKeyManagementUrl: https://e2e.invalid/keys
models:
  - e2e-yaml-recommended
  - id: e2e-yaml-override
    enabled: false
    properties:
      contextWindow: 64000
  - id: e2e-yaml-manual
    useRecommendedConfig: false
    properties:
      contextWindow: 128000
      inputFormat:
        supportsImage: true
    optionSpecs:
      maxOutputTokens:
        max: 16384
`;

const REPLACEMENT_YAML = `
name: '  E2E yAmL template  '
enabled: false
api:
  type: anthropic-messages
  baseUrl: ${REPLACEMENT_BASE_URL}
models:
  - e2e-yaml-replacement
`;

async function chooseConfig(text: string, fileName = "provider.yml", pointerClick = false) {
  const inputSelector = sel(TID_MODEL_PROVIDER_IMPORT_PROVIDER_INPUT);
  const input = $(inputSelector);
  await input.waitForExist();
  // 监听真实工具栏按钮触发的 file input 点击，用浏览器 File 代替系统对话框的选择。
  await browser.execute(
    (selector, contents, name) => {
      const input = document.querySelector<HTMLInputElement>(selector)!;
      input.addEventListener(
        "click",
        (event) => {
          event.preventDefault();
          const selection = new DataTransfer();
          selection.items.add(new File([contents], name, { type: "text/yaml" }));
          input.files = selection.files;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        },
        { once: true },
      );
    },
    inputSelector,
    text,
    fileName,
  );
  if (pointerClick) {
    await $(sel(TID_MODEL_PROVIDER_IMPORT_PROVIDER_BUTTON)).click();
  } else {
    await clickTestIdByDom(TID_MODEL_PROVIDER_IMPORT_PROVIDER_BUTTON);
  }
}

async function importFromCompactWeb() {
  const desktopClasses = await browser.execute(() => {
    const { classList } = document.documentElement;
    const desktopClasses = [...classList].filter((name) => /^platform-.*-desktop$/.test(name));
    // compact-web 同时取决于视口和平台 class。只调窄 Electron 不会走到 Web 布局。
    classList.remove(...desktopClasses);
    return desktopClasses;
  });
  try {
    await setRendererViewport(COMPACT_WEB_WIDTH, 844);
    const addSelector = sel(TID_MODEL_PROVIDER_ADD_PROVIDER_BUTTON);
    const importSelector = sel(TID_MODEL_PROVIDER_IMPORT_PROVIDER_BUTTON);
    await expect($(addSelector)).toBeEnabled();
    await expect($(importSelector)).toBeEnabled();
    const geometry = await browser.execute(
      async (addSelector, importSelector) => {
        await document.fonts.ready;
        const add = document.querySelector<HTMLButtonElement>(addSelector)!;
        const importButton = document.querySelector<HTMLButtonElement>(importSelector)!;
        const actions = add.parentElement!.parentElement!;
        const toolbar = actions.parentElement!;
        const toolbarBounds = toolbar.getBoundingClientRect();
        const addBounds = add.getBoundingClientRect();
        const importBounds = importButton.getBoundingClientRect();
        const buttonFits = (button: HTMLButtonElement) => {
          const box = button.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(button);
          return (
            box.left >= Math.max(0, toolbarBounds.left) &&
            box.right <= Math.min(innerWidth, toolbarBounds.right) &&
            [...range.getClientRects()].every(
              (rect) =>
                rect.left >= box.left &&
                rect.right <= box.right &&
                rect.top >= box.top &&
                rect.bottom <= box.bottom,
            )
          );
        };
        return {
          compactToolbar: getComputedStyle(toolbar).flexDirection === "column",
          toolbarFits: toolbar.scrollWidth <= toolbar.clientWidth,
          actionsFit: actions.scrollWidth <= actions.clientWidth,
          sameRow: addBounds.top < importBounds.bottom && importBounds.top < addBounds.bottom,
          addBeforeImport: addBounds.right < importBounds.left,
          addFits: buttonFits(add),
          importFits: buttonFits(importButton),
        };
      },
      addSelector,
      importSelector,
    );
    expect(geometry).toEqual({
      compactToolbar: true,
      toolbarFits: true,
      actionsFit: true,
      sameRow: true,
      addBeforeImport: true,
      addFits: true,
      importFits: true,
    });
    await $(addSelector).click();
    await $(sel(TID_MODEL_PROVIDER_TEMPLATE_PICKER)).waitForDisplayed();
    await expect($(sel(TID_MODEL_PROVIDER_IMPORT_PROVIDER_INPUT))).toHaveAttribute(
      "accept",
      expect.stringContaining(".yaml,.yml"),
    );
    await chooseConfig(INITIAL_YAML, "provider.yaml", true);
    await expectImportFeedback(/供应商导入成功|Provider imported successfully/i);
  } finally {
    await browser.execute(
      (classes) => document.documentElement.classList.add(...classes),
      desktopClasses,
    );
    await clearRendererViewport();
  }
}

type StaleSaveWindow = Window & { submitPreImportProviderDraft?: () => Promise<string | null> };

async function captureStaleProviderSave(providerId: string) {
  // 捕获当前设置 Environment 的视图。导入后用原始 revision 走真实 RPC 写入入口。
  await browser.execute(
    async (inputSelector, id) => {
      const input = document.querySelector(inputSelector)!;
      type Scope = { providerSettingsService?: IProviderSettingsService };
      type Fiber = { memoizedProps?: { value?: Scope; services?: Scope }; return?: Fiber };
      const properties = input as unknown as Record<string, Fiber>;
      const fiberKey = Object.keys(properties).find((key) => key.startsWith("__reactFiber"));
      let fiber = fiberKey ? properties[fiberKey] : undefined;
      let service: IProviderSettingsService | undefined;
      while (fiber && !service) {
        service =
          fiber.memoizedProps?.value?.providerSettingsService ??
          fiber.memoizedProps?.services?.providerSettingsService;
        fiber = fiber.return;
      }
      if (!service) throw new Error("找不到设置编辑器的 Provider Settings Service");
      const view = await service.getView();
      const config = view.providers.find((provider) => provider.providerId === id)?.personalConfig;
      if (!config) throw new Error("未读取到导入前的供应商配置");
      const settingsService = service;
      (window as StaleSaveWindow).submitPreImportProviderDraft = async () => {
        try {
          await settingsService.savePersonalProviderOverlay(id, config, {
            basedOnRevision: view.revision,
          });
          return null;
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      };
    },
    sel(TID_MODEL_PROVIDER_BASE_URL_INPUT),
    providerId,
  );
}

async function expectImportFeedback(message: RegExp) {
  await expect($("#zcode-toast-host")).toHaveText(expect.stringMatching(message));
  await expect($(sel(TID_MODEL_PROVIDER_IMPORT_PROVIDER_INPUT))).toHaveValue("");
  await expect($(sel(TID_MODEL_PROVIDER_IMPORT_PROVIDER_BUTTON))).toBeEnabled();
}

async function expectSelectedProvider(providerId: string, baseUrl: string, modelIds: string[]) {
  await expect($(sel(testId(TID_MODEL_PROVIDER_NAV_ITEM, `custom:${providerId}`)))).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect($(sel(TID_MODEL_PROVIDER_BASE_URL_INPUT))).toHaveValue(baseUrl);
  const rows = await $$("[data-model-provider-model-id]");
  expect(await rows.map((row) => row.getAttribute("data-model-provider-model-id"))).toEqual(
    modelIds,
  );
}

describe("模型供应商 YAML 导入", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
  });

  it("PI01–PI04：工具栏导入、同名替换和失败原子性", async function () {
    this.timeout(150_000);
    const { configFile } = getE2EAppDataPaths();
    const repository = new NodePersonalProviderConfigRepository({
      filePath: configFile,
      pollingIntervalMs: false,
    });
    try {
      await prepareV4ConversationE2E({ skipProvider: true });
      await restartIntoWorkspace({
        afterElectronProcessExit: async () => {
          await seedReplayProvider({
            id: TEMPLATE_PROVIDER_ID,
            name: "E2E YAML Template",
            templateId: "openai",
            apiKey: "e2e-original-key",
            baseURL: "https://e2e.invalid/original/v1",
            models: [DEFAULT_SELECTION.modelId],
          });
          await seedReplayProvider({
            id: OTHER_PROVIDER_ID,
            name: "E2E YAML Other",
            apiKey: "e2e-other-key",
            baseURL: "https://e2e.invalid/other/v1",
            models: [],
          });
          await repository.update((current) => ({
            ...current,
            providerOrder: [
              TEMPLATE_PROVIDER_ID,
              OTHER_PROVIDER_ID,
              ...current.providers
                .keys()
                .filter((id) => id !== TEMPLATE_PROVIDER_ID && id !== OTHER_PROVIDER_ID),
            ],
            defaultModelSelection: DEFAULT_SELECTION,
            models: current.models.setExact(
              TEMPLATE_PROVIDER_ID,
              "e2e-yaml-old-unlisted",
              new ModelConfig({ enabled: false }),
            ),
          }));
        },
      });
      await clickTestIdByDom(TID_TASK_SETTINGS_BUTTON);
      await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "modelProvider"));
      const beforeImport = await repository.read();
      await importFromCompactWeb();
      await expect($(sel(TID_MODEL_PROVIDER_TEMPLATE_PICKER))).not.toExist();
      const imported = await repository.read();
      const providerId = imported.providers
        .rules()
        .find((rule) => rule.providerName === NEW_PROVIDER_NAME)!.providerId;
      expect(imported.providerOrder).toEqual([...(beforeImport.providerOrder ?? []), providerId]);
      await expectSelectedProvider(providerId, NEW_BASE_URL, [
        "e2e-yaml-recommended",
        "e2e-yaml-override",
        "e2e-yaml-manual",
      ]);
      await expect($(sel(TID_MODEL_PROVIDER_API_FORMAT_TRIGGER))).toHaveText(
        expect.stringMatching(/Responses/),
      );
      expect(imported.providers.get(providerId)?.toJSON()).toMatchObject({
        api: { headers: { "X-Example": "e2e-header-fixture" } },
        access: {
          type: "api-key",
          apiKey: "e2e-key-fixture",
          apiKeyManagementUrl: "https://e2e.invalid/keys",
        },
      });
      expect(imported.models.getExactRule(providerId, "e2e-yaml-recommended")?.type).toBe(
        "provider-model",
      );
      expect(imported.models.getExact(providerId, "e2e-yaml-override")?.toJSON()).toMatchObject({
        enabled: false,
        properties: { contextWindow: 64000 },
      });
      const manual = imported.models.getExactRule(providerId, "e2e-yaml-manual");
      expect(manual?.type).toBe("manual-provider-model");
      expect(manual?.config.toJSON()).toMatchObject({
        properties: { contextWindow: 128000, inputFormat: { supportsImage: true } },
        optionSpecs: { maxOutputTokens: { max: 16384 } },
      });

      const beforeInvalidImport = await readFile(configFile);
      for (const invalidConfig of [
        INITIAL_YAML.replace(NEW_BASE_URL, "ftp://e2e.invalid/v1"),
        INITIAL_YAML.replace(NEW_BASE_URL, "https://user:e2e-secret-rejection@e2e.invalid/v1"),
        INITIAL_YAML.replace("X-Example:", '"X Bad":'),
        INITIAL_YAML.replace("e2e-header-fixture", '"first\\nsecond"'),
        INITIAL_YAML.replace("e2e-header-fixture", '"\\ne2e-secret-rejection"'),
        INITIAL_YAML.replace("e2e-header-fixture", '"测试"'),
      ]) {
        await chooseConfig(invalidConfig);
        await expectImportFeedback(/字段|fields/i);
        expect(await $("#zcode-toast-host").getText()).not.toContain("e2e-secret-rejection");
        expect((await readFile(configFile)).equals(beforeInvalidImport)).toBe(true);
      }
      await expectSelectedProvider(providerId, NEW_BASE_URL, [
        "e2e-yaml-recommended",
        "e2e-yaml-override",
        "e2e-yaml-manual",
      ]);

      await captureStaleProviderSave(providerId);
      // 在当前详情保留一个待保存的 Key，覆盖导入完成后旧字段也不能留在编辑器内。
      await $(sel(TID_MODEL_PROVIDER_API_KEY_INPUT)).setValue("e2e-unsubmitted-key");
      await chooseConfig(
        REPLACEMENT_YAML.replace("E2E yAmL template", "e2e yAmL iMport") +
          `apiKey: ${REPLACEMENT_API_KEY}\n`,
      );
      await expectImportFeedback(/已覆盖同名供应商|Replaced the provider with the same name/i);
      await expectSelectedProvider(providerId, REPLACEMENT_BASE_URL, ["e2e-yaml-replacement"]);
      expect(
        await browser.execute(async () => {
          const testWindow = window as StaleSaveWindow;
          const submit = testWindow.submitPreImportProviderDraft!;
          delete testWindow.submitPreImportProviderDraft;
          return submit();
        }),
      ).toMatch(/revision conflict/i);
      await expect($(sel(TID_MODEL_PROVIDER_API_KEY_INPUT))).toHaveValue(REPLACEMENT_API_KEY);
      expect((await repository.read()).providers.get(providerId)?.toJSON()).toMatchObject({
        api: { baseUrl: REPLACEMENT_BASE_URL },
        access: { apiKey: REPLACEMENT_API_KEY },
      });

      await chooseConfig(REPLACEMENT_YAML);
      await expectImportFeedback(/已覆盖同名供应商|Replaced the provider with the same name/i);
      await expectSelectedProvider(TEMPLATE_PROVIDER_ID, REPLACEMENT_BASE_URL, [
        "e2e-yaml-replacement",
      ]);
      const replaced = await repository.read();
      expect(replaced.providerOrder).toEqual(imported.providerOrder);
      expect(replaced.providers.keys()).toEqual(imported.providers.keys());
      expect(replaced.defaultModelSelection).toEqual(DEFAULT_SELECTION);
      expect(replaced.providers.getRule(TEMPLATE_PROVIDER_ID)).toMatchObject({
        providerName: "E2E yAmL template",
        enabled: false,
      });
      expect(replaced.providers.getRule(TEMPLATE_PROVIDER_ID)?.templateId).toBeUndefined();
      expect(replaced.providers.get(TEMPLATE_PROVIDER_ID)?.access?.toJSON()).toEqual({
        type: "api-key",
      });
      expect(
        replaced.models.getExact(TEMPLATE_PROVIDER_ID, DEFAULT_SELECTION.modelId),
      ).toBeUndefined();
      expect(
        replaced.models.getExact(TEMPLATE_PROVIDER_ID, "e2e-yaml-old-unlisted"),
      ).toBeUndefined();

      const savedFile = await readFile(configFile);
      for (const [invalidYaml, message, fileName] of [
        ["", /文件为空|file is empty/i],
        [REPLACEMENT_YAML, /请选择 \.yaml|Select a \.yaml/i, "provider.txt"],
        [`${REPLACEMENT_YAML}\n---\n${INITIAL_YAML}`, /一个供应商|one provider/i],
        ["providers: [{ name: one }, { name: two }]", /一个供应商|one provider/i],
        ["[{ name: one }]", /一个供应商|one provider/i],
        ["apiKey: [e2e-secret-rejection", /YAML 格式|Invalid YAML/i],
        [`${REPLACEMENT_YAML}\napiKeyManagementUrl: not-a-url`, /字段|fields/i],
        [`${REPLACEMENT_YAML}  - ' e2e-yaml-replacement '\n`, /模型 ID 重复|Duplicate model IDs/i],
        [REPLACEMENT_YAML.replace(/name:.*/, 'name: "  sTaRt PlAn  "'), /内置|built-in/i],
      ] as const) {
        await chooseConfig(invalidYaml, fileName);
        await expectImportFeedback(message);
        expect(await $("#zcode-toast-host").getText()).not.toContain("e2e-secret-rejection");
        expect((await readFile(configFile)).equals(savedFile)).toBe(true);
      }
      await expectSelectedProvider(TEMPLATE_PROVIDER_ID, REPLACEMENT_BASE_URL, [
        "e2e-yaml-replacement",
      ]);
      const editedBaseUrl = "https://e2e.invalid/edited-after-import/v1";
      await setInputValueByTestIdDom(TID_MODEL_PROVIDER_BASE_URL_INPUT, editedBaseUrl);
      await browser.waitUntil(
        async () =>
          (await repository.read()).providers.get(TEMPLATE_PROVIDER_ID)?.api?.baseUrl ===
          editedBaseUrl,
        { timeoutMsg: "导入后使用最新视图编辑的 Base URL 未能持久化" },
      );
    } finally {
      repository.dispose();
    }
  });
});
