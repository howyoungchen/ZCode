import { writeE2EJsonFileAtomically } from "#e2e/helpers/e2e-atomic-json-file";
import { mkdtemp, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { MutableAccountProviderConfigSource } from "@zcode/provider";
import {
  createNodeModelSelectionFacade,
  NodeModelSelectionConfigRepository,
  NodeProviderRegistryRuntime,
} from "@zcode/provider-node";
import { createModelSelectionService } from "@zcode/services/node";
import { withFileLock } from "@zcode/shared/node";
import { encodeCustomModelValue } from "@zcode/shared";
import { resolveAutomationSubmissionModelSelection } from "#src/host/automationModelSelection.js";
import { CHATGPT_PLAN_USAGE_URL, type ChatGptPlanPlatformPort } from "@zcode/shared/chatgpt-plan";
import {
  TID_AUTOMATIONS_OPEN,
  TID_AUTOMATION_CREATE_MANUALLY,
  TID_AUTOMATION_FORM_PROMPT,
  TID_AUTOMATION_FORM_SUBMIT,
  TID_AUTOMATION_FORM_TITLE,
  TID_AUTOMATION_FREQUENCY_OPTION,
  TID_AUTOMATION_SCHEDULE_ADD,
  TID_CHAT_MODEL_SELECT_GROUP,
  TID_CHAT_MODEL_SELECT_TRIGGER,
  TID_CHAT_THOUGHT_LEVEL_SELECT_TRIGGER,
  TID_SETTINGS_SECTION_NAV,
  TID_SUBAGENT_ROW,
  TID_TASK_SETTINGS_BUTTON,
  TID_MODEL_PROVIDER_ADD_PROVIDER_BUTTON,
  TID_MODEL_PROVIDER_NAV_ITEM,
  TID_MODEL_PROVIDER_TEMPLATE_BACK_BUTTON,
  TID_MODEL_PROVIDER_TEMPLATE_ITEM,
  TID_MODEL_PROVIDER_TEMPLATE_PICKER,
  TID_SETTINGS_BACK_BUTTON,
  TID_V4_MODEL_CONFIG,
  testId,
} from "@zcode/shared/test-ids";
import {
  clickTestIdByDom,
  clickTestIdByWebDriver,
  getE2EAppDataPaths,
  setInputValueByTestIdDom,
  waitForTestIdByDom,
} from "#e2e/helpers/desktop-app";
import { startNewTask } from "#e2e/helpers/conversation-session";
import { removeCustomProviderFromPersonalConfig } from "#e2e/helpers/custom-openai-provider-store";
import { seedPersonalProviderConfig } from "#e2e/helpers/model-provider-restart-config";
import type { E2ENetworkCaptureArtifact } from "#e2e/helpers/network-capture-proxy";
import { openModelProviderSettings } from "#e2e/helpers/settings-model-provider-boundary";
import { sel } from "#e2e/helpers/selectors";
import {
  openComposerProviderList,
  selectRegistryProviderModelById,
} from "#e2e/helpers/upstream-provider";
import {
  saveRefreshProfile,
  setRefreshModelOverride,
} from "#e2e/helpers/subagent-refresh-settings";
import { sendV4Prompt, waitForV4AssistantMessageContaining } from "#e2e/helpers/v4-conversation";

const VISIBLE_MODEL = "e2e-visible-model";
const DEFAULT_MODEL = "e2e-alternate-model";
const DEFAULT_MODEL_NAME = "E2E Alternate Model";
const DEFAULT_EFFORT = "low";
const DEFAULT_MODEL_RADIO_TEST_ID = `chatgpt-plan-default-model-${DEFAULT_MODEL}`;
const DEFAULT_REASONING_TRIGGER_TEST_ID = "chatgpt-plan-default-reasoning";
const DEFAULT_REASONING_OPTION_TEST_ID = `chatgpt-plan-default-reasoning-${DEFAULT_EFFORT}`;
const PROMPT = "E2E_CHATGPT_PLAN_HELLO";
const PLAN_PICKER_ITEM = testId(TID_MODEL_PROVIDER_TEMPLATE_ITEM, "chatgpt-plan");
const PLAN_NAV_ITEM = testId(TID_MODEL_PROVIDER_NAV_ITEM, "chatgpt-plan");

const API_PROVIDER = "e2e-personal-api";
const API_MODEL = "e2e-api-model";

function seedApi(configFile: string) {
  return seedPersonalProviderConfig(configFile, {
    id: API_PROVIDER,
    label: "E2E API",
    apiFormat: "anthropic-messages",
    apiKey: "fixture",
    baseURL: "https://api.example.invalid",
    models: [{ id: API_MODEL, reasoningLevel: { values: ["low", "high"], map: "{}" } }],
  });
}

async function verifyMixedProviderDefaults(planProviderId: string) {
  await seedApi(getE2EAppDataPaths().configFile);
  try {
    // 只切换供应商，不点模型项，才能验证切回套餐时是否采用保存的模型与档位。
    const switchProvider = async (id: string, expected: string) => {
      if ((await $(sel(TID_CHAT_MODEL_SELECT_TRIGGER)).getAttribute("aria-expanded")) !== "true")
        await clickTestIdByWebDriver(TID_CHAT_MODEL_SELECT_TRIGGER);
      await openComposerProviderList();
      await clickTestIdByWebDriver(testId(TID_CHAT_MODEL_SELECT_GROUP, `registry-provider:${id}`));
      await expect($(sel(TID_V4_MODEL_CONFIG))).toHaveAttribute("data-model", expected);
    };
    await switchProvider(API_PROVIDER, API_MODEL);
    await switchProvider(planProviderId, DEFAULT_MODEL);
    await expect($(sel(TID_V4_MODEL_CONFIG))).toHaveAttribute("data-thought", DEFAULT_EFFORT);
    if ((await $(sel(TID_CHAT_MODEL_SELECT_TRIGGER)).getAttribute("aria-expanded")) === "true")
      await browser.keys("Escape");

    await clickTestIdByDom(TID_AUTOMATIONS_OPEN);
    await clickTestIdByDom(TID_AUTOMATION_CREATE_MANUALLY);
    await clickTestIdByWebDriver("automation-project-select");
    await $('//*[@role="option" and normalize-space(.)="ZCodeProject"]').click();
    await clickTestIdByWebDriver(TID_AUTOMATION_SCHEDULE_ADD);
    await clickTestIdByWebDriver(testId(TID_AUTOMATION_FREQUENCY_OPTION, "daily"));
    await setInputValueByTestIdDom(TID_AUTOMATION_FORM_TITLE, "E2E SIWC-10");
    await setInputValueByTestIdDom(TID_AUTOMATION_FORM_PROMPT, "E2E SIWC-10 prompt");
    await expect($(sel(TID_CHAT_MODEL_SELECT_TRIGGER))).toHaveAttribute(
      "data-model-current-value",
      encodeCustomModelValue(API_PROVIDER, API_MODEL),
    );
    await expect($(sel(TID_AUTOMATION_FORM_SUBMIT))).toBeEnabled();
    await clickTestIdByDom("settings-breadcrumb-section");
    await waitForTestIdByDom(TID_AUTOMATION_CREATE_MANUALLY);
  } finally {
    await removeCustomProviderFromPersonalConfig(API_PROVIDER);
  }
  await startNewTask();
}

describe("ChatGPT 套餐登录", () => {
  it("SIWC-01–03、SIWC-08–10 从桌面授权、设置默认模型、验证定时任务选模、发起推理、退出并复用自己的注册", async () => {
    const readPlan = () =>
      browser.execute(async () => {
        const { zcode } = window as typeof window & {
          zcode: { chatGptPlan: ChatGptPlanPlatformPort };
        };
        return zcode.chatGptPlan.call("read");
      });
    expect(await readPlan()).toMatchObject({ issue: "storageUnavailable", phase: "disconnected" });
    const credentialFile = process.env.ZCODE_E2E_CHATGPT_PLAN_CREDENTIAL_FILE;
    if (!credentialFile) throw new Error("Missing isolated ChatGPT plan storage fixture");
    await writeE2EJsonFileAtomically(credentialFile, {});
    const afterReset = await readPlan();
    expect(afterReset).toMatchObject({ phase: "disconnected", hasRegistration: false });
    expect(afterReset.issue).toBeUndefined();

    await browser.electron.execute(async (electron, usageUrl) => {
      const originalFetch = globalThis.fetch;
      const originalNetFetch = electron.net.fetch;
      const openExternal = electron.shell.openExternal;
      const issuer = "https://auth.openai.com";
      const api = "https://api.openai.com/v1";
      const issuedClient = "oaiapp_e2e_chatgpt_plan";
      await electron.session.defaultSession.cookies.set({
        url: api,
        name: "e2e_siwc_cookie",
        value: "fixture",
      });
      const key = await crypto.subtle.generateKey(
        {
          name: "RSASSA-PKCS1-v1_5",
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: "SHA-256",
        },
        true,
        ["sign", "verify"],
      );
      const jwk = await crypto.subtle.exportKey("jwk", key.publicKey);
      const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
      const clients: string[] = [];
      let nonce = "";
      let challenge = "";
      let redirect = "";
      let cancelled = false;
      let deny = false;
      let hold = false;
      let heldCallback: URL | undefined;
      let deniedCallbackBody = "";
      let rejectedModelTokens = 0;
      let invalidStateStatus = 0;
      let refreshes = 0;
      let revocations = 0;
      let usageOpens = 0;
      Reflect.set(globalThis, "__zcodeE2EChatGptPlan", {
        read: () => ({
          clients,
          invalidStateStatus,
          refreshes,
          revocations,
          usageOpens,
          deniedCallbackBody,
          rejectedModelTokens,
        }),
        cancelNext: () => {
          cancelled = true;
        },
        denyNext: () => {
          deny = true;
        },
        holdNext: () => {
          hold = true;
        },
        finishHeldCallback: async () => {
          if (!heldCallback) throw new Error("Expected a held ChatGPT callback");
          await originalFetch(heldCallback);
          heldCallback = undefined;
        },
        restore: () => {
          globalThis.fetch = originalFetch;
          electron.net.fetch = originalNetFetch;
          electron.shell.openExternal = openExternal;
        },
      });
      electron.shell.openExternal = async (raw, options) => {
        const auth = new URL(raw);
        if (auth.href === usageUrl) {
          usageOpens += 1;
          return;
        }
        if (auth.origin !== issuer || auth.pathname !== "/api/accounts/authorize") {
          return openExternal(raw, options);
        }
        const clientId = auth.searchParams.get("client_id") ?? "";
        clients.push(clientId);
        nonce = auth.searchParams.get("nonce") ?? "";
        challenge = auth.searchParams.get("code_challenge") ?? "";
        redirect = auth.searchParams.get("redirect_uri") ?? "";
        if (
          auth.searchParams.get("resource") !== api ||
          !auth.searchParams.get("scope")?.includes("chatgpt.tokens.use.direct")
        )
          throw new Error("Wrong plan grant");
        if (cancelled) {
          cancelled = false;
          return;
        }
        invalidStateStatus = (await originalFetch(`${redirect}?state=wrong&code=fixture`)).status;
        const callback = new URL(redirect);
        callback.searchParams.set("state", auth.searchParams.get("state") ?? "");
        if (deny) {
          deny = false;
          callback.searchParams.set("error", "access_denied");
          // 模拟系统浏览器与 Main 独立运行，验证回调端先发送完结果页。
          void originalFetch(callback)
            .then((response) => response.text())
            .then((body) => {
              deniedCallbackBody = body;
            })
            .catch(() => {});
          return;
        }
        if (clientId === "dynamic_agent_client")
          callback.searchParams.set("client_id", issuedClient);
        callback.searchParams.set("code", "e2e-code");
        if (hold) {
          hold = false;
          heldCallback = callback;
          return;
        }
        await originalFetch(callback);
      };
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.origin === issuer || url.href === `${api}/models`) {
          throw new Error("ChatGPT 套餐请求绕过了桌面 Session");
        }
        return originalFetch(input, init);
      };
      electron.net.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.href === `${issuer}/.well-known/jwks.json`) {
          return Response.json({ keys: [{ ...jwk, alg: "RS256", kid: "fixture" }] });
        }
        if (url.href === `${issuer}/.well-known/openid-configuration`) {
          return Response.json({
            issuer,
            revocation_endpoint: `${issuer}/api/accounts/oauth/revoke`,
          });
        }
        if (url.href === `${issuer}/api/accounts/oauth/revoke`) {
          const fields = new URLSearchParams(String(init?.body));
          if (fields.get("token") !== "e2e-refresh-rotated")
            return new Response(null, { status: 400 });
          revocations += 1;
          return new Response(null, { status: 200 });
        }
        if (url.href === `${issuer}/api/accounts/oauth/token`) {
          const fields = new URLSearchParams(String(init?.body));
          if (fields.get("grant_type") === "refresh_token") {
            if (
              fields.get("client_id") !== issuedClient ||
              fields.get("refresh_token") !== "e2e-refresh" ||
              fields.get("resource") !== api
            )
              return new Response(null, { status: 400 });
            refreshes += 1;
            return Response.json({
              access_token: "e2e-access-renewed",
              refresh_token: "e2e-refresh-rotated",
              token_type: "Bearer",
              expires_in: 3600,
            });
          }
          const verifier = new TextEncoder().encode(fields.get("code_verifier") ?? "");
          const pkce = Buffer.from(await crypto.subtle.digest("SHA-256", verifier)).toString(
            "base64url",
          );
          if (
            pkce !== challenge ||
            fields.get("redirect_uri") !== redirect ||
            fields.get("client_id") !== issuedClient
          )
            return new Response(null, { status: 400 });
          const signed = `${encode({ alg: "RS256", kid: "fixture" })}.${encode({ iss: issuer, aud: issuedClient, sub: "e2e-user", exp: Math.floor(Date.now() / 1000) + 300, nonce, email: "siwc@example.test" })}`;
          const signature = Buffer.from(
            await crypto.subtle.sign(
              "RSASSA-PKCS1-v1_5",
              key.privateKey,
              new TextEncoder().encode(signed),
            ),
          ).toString("base64url");
          return Response.json({
            access_token: "e2e-access",
            refresh_token: "e2e-refresh",
            token_type: "Bearer",
            id_token: `${signed}.${signature}`,
            expires_in: 3600,
            scope: "openid email resource.invoke chatgpt.tokens.use.direct",
          });
        }
        if (url.origin === issuer) throw new Error("缺少 ChatGPT 授权端点的合成响应");
        if (
          url.href === `${api}/models` &&
          new Headers(init?.headers).get("authorization") !== "Bearer e2e-access-renewed"
        ) {
          rejectedModelTokens += 1;
          return new Response(null, { status: 401 });
        }
        return originalNetFetch(input, init);
      };
    }, CHATGPT_PLAN_USAGE_URL);
    const action = (
      name: "read" | "cancelNext" | "denyNext" | "holdNext" | "finishHeldCallback" | "restore",
    ) =>
      browser.electron.execute(
        (_electron, key) => Reflect.get(globalThis, "__zcodeE2EChatGptPlan")[key](),
        name,
      );
    try {
      await browser.electron.execute(({ BrowserWindow }) => {
        BrowserWindow.getFocusedWindow()?.setSize(1200, 800);
      });
      await waitForTestIdByDom("generic-provider-open-settings");
      await clickTestIdByDom("generic-provider-open-settings");
      expect(await $(sel("chatgpt-plan-card")).isExisting()).toBe(false);
      await clickTestIdByDom(TID_MODEL_PROVIDER_ADD_PROVIDER_BUTTON);
      await waitForTestIdByDom(testId(TID_MODEL_PROVIDER_TEMPLATE_ITEM, "openai"));
      expect(await $(sel("chatgpt-plan-connect")).isExisting()).toBe(false);
      await clickTestIdByDom(PLAN_PICKER_ITEM);
      await waitForTestIdByDom("chatgpt-plan-connect");
      const relayToggle = $(sel("local-llm-relay-chatgpt-plan"));
      await expect(relayToggle).toHaveAttribute("aria-checked", "true");
      await relayToggle.click();
      await expect(relayToggle).toHaveAttribute("aria-checked", "false");
      await relayToggle.click();
      await expect(relayToggle).toHaveAttribute("aria-checked", "true");
      expect((await action("read")).clients).toEqual([]);
      await clickTestIdByDom(TID_MODEL_PROVIDER_TEMPLATE_BACK_BUTTON);
      await waitForTestIdByDom(TID_MODEL_PROVIDER_TEMPLATE_PICKER);
      expect(await $(sel("chatgpt-plan-card")).isExisting()).toBe(false);
      await clickTestIdByDom(PLAN_PICKER_ITEM);
      await waitForTestIdByDom("chatgpt-plan-connect");
      await action("cancelNext");
      await clickTestIdByDom("chatgpt-plan-connect");
      await browser.waitUntil(async () => (await action("read")).clients.length === 1);
      await clickTestIdByDom("chatgpt-plan-cancel");
      await action("denyNext");
      await clickTestIdByDom("chatgpt-plan-connect");
      await browser.waitUntil(async () =>
        (await action("read")).deniedCallbackBody.includes("Return to ZCode"),
      );
      await waitForTestIdByDom("chatgpt-plan-connect");
      await action("holdNext");
      await clickTestIdByDom("chatgpt-plan-connect");
      await waitForTestIdByDom("chatgpt-plan-cancel");
      await browser.waitUntil(async () => (await action("read")).clients.length === 3);
      await clickTestIdByDom(TID_MODEL_PROVIDER_TEMPLATE_BACK_BUTTON);
      await waitForTestIdByDom(TID_MODEL_PROVIDER_TEMPLATE_PICKER);
      await action("finishHeldCallback");
      await waitForTestIdByDom("chatgpt-plan-acknowledge");
      const welcomeWidth = await browser.execute(() => {
        const dialog = document
          .querySelector('[data-testid="chatgpt-plan-acknowledge"]')
          ?.closest('[role="dialog"]');
        const rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
        return dialog ? dialog.getBoundingClientRect().width / rootFontSize : null;
      });
      expect(welcomeWidth).not.toBeNull();
      expect(welcomeWidth).toBeLessThanOrEqual(28);
      await clickTestIdByDom("chatgpt-plan-acknowledge");
      await clickTestIdByDom(TID_MODEL_PROVIDER_TEMPLATE_BACK_BUTTON);
      await waitForTestIdByDom("chatgpt-plan-card");
      await clickTestIdByDom(PLAN_NAV_ITEM);
      expect(await $(sel(TID_MODEL_PROVIDER_TEMPLATE_BACK_BUTTON)).isExisting()).toBe(false);
      await expect($(sel("chatgpt-plan-card"))).toHaveText(
        expect.stringContaining("siwc@example.test"),
      );
      await clickTestIdByDom("chatgpt-plan-models");
      await expect($(sel("chatgpt-plan-card"))).toHaveText(
        expect.stringContaining("E2E Visible Model"),
      );
      await expect($(sel("chatgpt-plan-card"))).not.toHaveText(
        expect.stringContaining("E2E Hidden Model"),
      );
      await expect($(sel("chatgpt-plan-card"))).toHaveText(
        expect.stringContaining(DEFAULT_MODEL_NAME),
      );
      await waitForTestIdByDom(DEFAULT_MODEL_RADIO_TEST_ID, {
        timeout: 15000,
        timeoutMsg: "ChatGPT 套餐可用模型没有同步为 Host Registry 的默认模型选项",
      });
      const defaultModelRadio = $(sel(DEFAULT_MODEL_RADIO_TEST_ID));
      await defaultModelRadio.waitForClickable({ timeout: 15000 });
      await defaultModelRadio.click();
      await waitForTestIdByDom(DEFAULT_REASONING_TRIGGER_TEST_ID, {
        timeout: 15000,
        timeoutMsg: "选择默认模型后没有出现默认思考强度控件",
      });
      const reasoningTrigger = $(sel(DEFAULT_REASONING_TRIGGER_TEST_ID));
      await reasoningTrigger.waitForClickable({ timeout: 15000 });
      await expect(reasoningTrigger).toHaveAttribute("aria-label", "Default reasoning");
      await reasoningTrigger.click();
      const reasoningOption = $(sel(DEFAULT_REASONING_OPTION_TEST_ID));
      await reasoningOption.waitForClickable({ timeout: 15000 });
      await expect(reasoningOption).toHaveText("Low");
      await reasoningOption.click();
      await browser.waitUntil(
        async () =>
          (await $(sel(DEFAULT_REASONING_TRIGGER_TEST_ID)).getAttribute(
            "data-selected-reasoning",
          )) === DEFAULT_EFFORT,
        { timeout: 15000, timeoutMsg: "ChatGPT 套餐默认思考强度没有保存" },
      );

      // 重开设置验证持久化，再新建任务验证 Host preferred 实际驱动新草稿。
      await clickTestIdByDom(TID_SETTINGS_BACK_BUTTON);
      await openModelProviderSettings();
      await waitForTestIdByDom("chatgpt-plan-card");
      await clickTestIdByDom("chatgpt-plan-models");
      await waitForTestIdByDom(DEFAULT_MODEL_RADIO_TEST_ID);
      await expect($(sel(DEFAULT_MODEL_RADIO_TEST_ID))).toHaveAttribute("aria-checked", "true");
      await waitForTestIdByDom(DEFAULT_REASONING_TRIGGER_TEST_ID);
      await expect($(sel(DEFAULT_REASONING_TRIGGER_TEST_ID))).toHaveAttribute(
        "data-selected-reasoning",
        DEFAULT_EFFORT,
      );
      const providerId = await browser.execute(async () => {
        const { chatGptPlan } = Reflect.get(window, "zcode") as {
          chatGptPlan: ChatGptPlanPlatformPort;
        };
        return (await chatGptPlan.call("read")).catalog?.providerId;
      });
      if (!providerId) throw new Error("ChatGPT 套餐目录缺少连接身份");
      await clickTestIdByDom(TID_SETTINGS_BACK_BUTTON);
      await startNewTask();
      await browser.waitUntil(
        async () => {
          const modelConfig = $(sel(TID_V4_MODEL_CONFIG));
          return (
            (await modelConfig.getAttribute("data-model")) === DEFAULT_MODEL &&
            (await modelConfig.getAttribute("data-thought")) === DEFAULT_EFFORT
          );
        },
        {
          timeout: 15000,
          timeoutMsg: "新任务没有采用 ChatGPT 套餐设置的默认模型与思考强度",
        },
      );
      await verifyMixedProviderDefaults(providerId);
      const selection = { provider: providerId, model: VISIBLE_MODEL, effort: "high" };
      await setRefreshModelOverride("Explore", "Explore", selection);
      await saveRefreshProfile({
        ...selection,
        name: "plan-review",
        description: "Review with the selected plan",
        prompt: "Review the provided text.",
        tools: ["Read"],
      });
      await clickTestIdByDom(TID_TASK_SETTINGS_BUTTON);
      await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "subagents"));
      const savedValue = encodeCustomModelValue(providerId, VISIBLE_MODEL);
      const expectSelection = async (scope: string) => {
        await expect($(scope).$(sel(TID_CHAT_MODEL_SELECT_TRIGGER))).toHaveAttribute(
          "data-model-current-value",
          savedValue,
        );
        await expect($(scope).$(sel(TID_CHAT_THOUGHT_LEVEL_SELECT_TRIGGER))).toHaveAttribute(
          "aria-label",
          "High",
        );
      };
      await expectSelection(sel(testId(TID_SUBAGENT_ROW, "Explore")));
      await clickTestIdByDom(testId(TID_SUBAGENT_ROW, "plan-review"));
      await expectSelection(
        `form:has(input[type="text"]):has(${sel(TID_CHAT_MODEL_SELECT_TRIGGER)})`,
      );
      await clickTestIdByDom(TID_SETTINGS_BACK_BUTTON);
      await selectRegistryProviderModelById(VISIBLE_MODEL, {
        providerId,
        providerName: "ChatGPT",
        includePlainModelFallback: false,
      });
      const trigger = $(sel(TID_CHAT_MODEL_SELECT_TRIGGER));
      if ((await trigger.getAttribute("aria-expanded")) === "true") await browser.keys("Escape");
      await expect(trigger).toHaveAttribute(
        "aria-label",
        expect.stringContaining("E2E Visible Model"),
      );
      const usage = $(sel("chatgpt-plan-composer-usage"));
      await expect(usage).toBeDisplayed();
      await expect(usage).toHaveAttribute("aria-label", "Manage usage");
      const beforeUsage = (await action("read")).usageOpens;
      await browser.execute(() => {
        document
          .querySelector<HTMLButtonElement>('[data-testid="chatgpt-plan-composer-usage"]')
          ?.focus();
      });
      await expect(usage).toBeFocused();
      await browser.keys("Enter");
      await browser.waitUntil(async () => (await action("read")).usageOpens === beforeUsage + 1);
      await sendV4Prompt(PROMPT);
      await waitForV4AssistantMessageContaining("E2E_CHATGPT_PLAN_OK");
      const captureDir = dirname(process.env.E2E_PROVIDER_CAPTURE_PATH!);
      const capturePath = join(captureDir, "coding-plan-data-plane.json");
      await browser.waitUntil(async () => {
        const captured = JSON.parse(
          await readFile(capturePath, "utf8"),
        ) as E2ENetworkCaptureArtifact;
        const authorizedRequests = captured.records.filter(
          (record) =>
            record.status === "complete" &&
            record.statusCode === 200 &&
            Boolean(record.requestHeaders.authorization),
        );
        return (
          authorizedRequests.some(
            (record) =>
              record.url === "https://api.openai.com/v1/models" && !record.requestHeaders.cookie,
          ) &&
          authorizedRequests.some((record) => {
            const request = record.requestJson as
              | { input?: Array<{ type?: string; tools?: Array<{ name?: string }> }> }
              | undefined;
            const tools = request?.input
              ?.find((item) => item.type === "additional_tools")
              ?.tools?.map((tool) => tool.name);
            return (
              record.url === "https://api.openai.com/v1/responses" &&
              !record.responseHeaders["content-type"] &&
              JSON.stringify(record.requestJson)?.includes(PROMPT) &&
              tools?.includes("WebSearch") &&
              tools.includes("WebFetch")
            );
          })
        );
      });
      await openModelProviderSettings();
      await waitForTestIdByDom("chatgpt-plan-card");
      await clickTestIdByDom("chatgpt-plan-disconnect");
      await waitForTestIdByDom("chatgpt-plan-connect");
      await clickTestIdByDom("chatgpt-plan-connect");
      await expect($(sel("chatgpt-plan-card"))).toHaveText(
        expect.stringContaining("siwc@example.test"),
      );
      expect(await $(sel("chatgpt-plan-acknowledge")).isExisting()).toBe(false);
      expect(await action("read")).toEqual({
        clients: [
          "dynamic_agent_client",
          "dynamic_agent_client",
          "dynamic_agent_client",
          "oaiapp_e2e_chatgpt_plan",
        ],
        invalidStateStatus: 400,
        deniedCallbackBody: "Return to ZCode to view the connection status.",
        rejectedModelTokens: 2,
        refreshes: 2,
        revocations: 1,
        usageOpens: 1,
      });
      // 同一注册返登后 Provider ID 不变，持久化的默认模型与档位应重新成为有效默认。
      await waitForTestIdByDom("chatgpt-plan-models");
      await clickTestIdByDom("chatgpt-plan-models");
      await waitForTestIdByDom(DEFAULT_MODEL_RADIO_TEST_ID);
      await expect($(sel(DEFAULT_MODEL_RADIO_TEST_ID))).toHaveAttribute("aria-checked", "true");
      await waitForTestIdByDom(DEFAULT_REASONING_TRIGGER_TEST_ID);
      await expect($(sel(DEFAULT_REASONING_TRIGGER_TEST_ID))).toHaveAttribute(
        "data-selected-reasoning",
        DEFAULT_EFFORT,
      );
      await clickTestIdByDom("chatgpt-plan-disconnect");
      await waitForTestIdByDom("chatgpt-plan-connect");
      expect(await readPlan()).toMatchObject({ phase: "disconnected" });
      await clickTestIdByDom(TID_SETTINGS_BACK_BUTTON);
      const openSettingsId = "generic-provider-open-settings";
      await browser.waitUntil(
        async () => {
          return browser.execute(
            (welcomeSelector, triggerSelector) => {
              const welcome = document.querySelector(welcomeSelector);
              const modelButton = document.querySelector(triggerSelector);
              return (
                Boolean(welcome?.getClientRects().length) ||
                Boolean(
                  modelButton?.getClientRects().length &&
                  !modelButton.hasAttribute("aria-expanded") &&
                  !modelButton.hasAttribute("data-model-current-value"),
                )
              );
            },
            sel(openSettingsId),
            sel(TID_CHAT_MODEL_SELECT_TRIGGER),
          );
        },
        { timeout: 15000, timeoutMsg: "退出后对话仍在选择已撤下的套餐模型" },
      );
      // 当前夹具只有套餐。退出后欢迎页或工作区入口都会打开无供应商的设置页。
      await clickTestIdByDom(
        (await $(sel(openSettingsId)).isDisplayed())
          ? openSettingsId
          : TID_CHAT_MODEL_SELECT_TRIGGER,
      );
      await waitForTestIdByDom("model-provider-empty");
      expect(await $(sel(PLAN_NAV_ITEM)).isExisting()).toBe(false);
    } finally {
      await action("restore");
    }
  });

  it("SIWC-10–11 定时任务按可用范围派发，等待配置锁时撤下的模型或档位不能覆盖已保存默认", async () => {
    const home = await mkdtemp(join(getE2EAppDataPaths().homeDir, "plan-default-"));
    const personalFilePath = join(home, "provider_config.json");
    const accountSource = new MutableAccountProviderConfigSource();
    const runtime = new NodeProviderRegistryRuntime({
      personalFilePath,
      zcodeBuiltinFilePath: resolve("../../config/provider/zcode-builtin.json"),
      accountSource,
      watch: false,
      personalPollingIntervalMs: false,
    });
    const defaults = new NodeModelSelectionConfigRepository({
      personalRepository: runtime.personalRepository,
    });
    let notifyQueued: (() => void) | undefined;
    const modelSelectionService = createModelSelectionService(
      createNodeModelSelectionFacade(runtime.registryService),
      undefined,
      {
        read: () => defaults.read(),
        saveConfiguredDefault: (...args) => {
          const saving = defaults.saveConfiguredDefault(...args);
          notifyQueued?.();
          return saving;
        },
      },
    );
    try {
      await runtime.start();
      const providerId = "chatgpt-plan-default-fixture";
      const setCatalog = async (
        ids: string[],
        reasoningEfforts: ("low" | "high")[] = ["low", "high"],
      ) => {
        accountSource.replace({
          ...(await accountSource.read()),
          revision: crypto.randomUUID(),
          chatGptPlan: {
            revision: crypto.randomUUID(),
            providerId,
            models: ids.map((id) => ({ id, name: id, reasoningEfforts })),
          },
        });
        await runtime.registryService.refresh("plan-e2e-catalog");
      };
      await setCatalog([DEFAULT_MODEL, VISIBLE_MODEL]);
      const saved = {
        providerId,
        modelId: DEFAULT_MODEL,
        options: { reasoningLevel: DEFAULT_EFFORT },
      };
      await modelSelectionService.setDefault!(saved);
      const dispatch = { modelSelectionService, readSelection: async () => undefined };
      await expect(resolveAutomationSubmissionModelSelection(dispatch)).rejects.toThrow("首选模型");
      await seedApi(personalFilePath);
      await runtime.registryService.refresh("plan-e2e-api");
      expect(await resolveAutomationSubmissionModelSelection(dispatch)).toEqual({
        providerId: API_PROVIDER,
        modelId: API_MODEL,
        options: { reasoningLevel: "high" },
      });
      await expect(
        resolveAutomationSubmissionModelSelection({ modelSelectionService, selection: saved }),
      ).rejects.toThrow("模型选择不可用");
      expect(
        await resolveAutomationSubmissionModelSelection({ ...dispatch, fixedSelection: saved }),
      ).toEqual(saved);

      // 用真实文件锁固定顺序，等写入已发起再刷新目录，确保覆盖锁前校验通过的窗口。
      for (const { remaining, error } of [
        { remaining: [DEFAULT_MODEL], error: "unavailable" },
        { remaining: [DEFAULT_MODEL, VISIBLE_MODEL], error: "reasoning-level-not-supported" },
      ]) {
        await setCatalog([DEFAULT_MODEL, VISIBLE_MODEL]);
        const { pending } = await withFileLock(personalFilePath, async () => {
          const queued = Promise.withResolvers<void>();
          notifyQueued = queued.resolve;
          const pending = modelSelectionService.setDefault!({
            providerId,
            modelId: VISIBLE_MODEL,
            options: { reasoningLevel: "high" },
          });
          await Promise.race([queued.promise, pending]);
          await setCatalog(remaining, ["low"]);
          return { pending };
        });
        await expect(pending).rejects.toThrow(error);
        expect(await defaults.read()).toEqual(saved);
        expect((await modelSelectionService.getView()).configuredDefaultSelection).toEqual(saved);
      }
    } finally {
      modelSelectionService.dispose();
      defaults.dispose();
      runtime.dispose();
    }
  });
});
