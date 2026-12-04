import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ChatGptPlanPlatformPort } from "@zcode/shared/chatgpt-plan";
import {
  TID_CHAT_MODEL_SELECT_GROUP,
  TID_CHAT_MODEL_SELECT_TRIGGER,
  TID_SETTINGS_BACK_BUTTON,
  testId,
} from "@zcode/shared/test-ids";
import { clickTestIdByDom, waitForTestIdByDom } from "#e2e/helpers/desktop-app";
import type { E2ENetworkCaptureArtifact } from "#e2e/helpers/network-capture-proxy";
import { openModelProviderSettings } from "#e2e/helpers/settings-model-provider-boundary";
import { sel } from "#e2e/helpers/selectors";
import {
  getUpstreamProviderModelValues,
  openComposerProviderList,
  selectRegistryProviderModelById,
} from "#e2e/helpers/upstream-provider";
import { sendV4Prompt, waitForV4AssistantMessageContaining } from "#e2e/helpers/v4-conversation";

const VISIBLE_MODEL = "e2e-visible-model";
const HIDDEN_MODEL = "e2e-hidden-model";
const PROMPT = "E2E_CHATGPT_PLAN_HELLO";

describe("ChatGPT 套餐登录", () => {
  it("SIWC-01–03 从桌面授权、选模发起推理、退出并复用自己的注册", async () => {
    await browser.electron.execute(
      async (electron, { visible, hidden }) => {
        const originalFetch = globalThis.fetch;
        const openExternal = electron.shell.openExternal;
        const issuer = "https://auth.openai.com";
        const api = "https://api.openai.com/v1";
        const issuedClient = "oaiapp_e2e_chatgpt_plan";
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
        let invalidStateStatus = 0;
        let refreshes = 0;
        let revocations = 0;
        Reflect.set(globalThis, "__zcodeE2EChatGptPlan", {
          read: () => ({ clients, invalidStateStatus, refreshes, revocations }),
          cancelNext: () => {
            cancelled = true;
          },
          restore: () => {
            globalThis.fetch = originalFetch;
            electron.shell.openExternal = openExternal;
          },
        });
        electron.shell.openExternal = async (raw, options) => {
          const auth = new URL(raw);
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
          if (clientId === "dynamic_agent_client")
            callback.searchParams.set("client_id", issuedClient);
          callback.searchParams.set("code", "e2e-code");
          await originalFetch(callback);
        };
        globalThis.fetch = async (input, init) => {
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
              expires_in: 1,
              scope: "openid email resource.invoke chatgpt.tokens.use.direct",
            });
          }
          if (url.href === `${api}/models`) {
            if (new Headers(init?.headers).get("authorization") !== "Bearer e2e-access-renewed")
              return new Response(null, { status: 401 });
            return Response.json({
              models: [
                { slug: visible, display_name: "E2E Visible Model", visibility: "list" },
                { slug: hidden, display_name: "E2E Hidden Model", visibility: "hidden" },
              ],
            });
          }
          return originalFetch(input, init);
        };
      },
      { visible: VISIBLE_MODEL, hidden: HIDDEN_MODEL },
    );
    const action = (name: "read" | "cancelNext" | "restore") =>
      browser.electron.execute(
        (_electron, key) => Reflect.get(globalThis, "__zcodeE2EChatGptPlan")[key](),
        name,
      );
    try {
      if (await $(sel("generic-provider-open-settings")).isExisting()) {
        await clickTestIdByDom("generic-provider-open-settings");
      } else {
        await openModelProviderSettings();
      }
      await waitForTestIdByDom("chatgpt-plan-connect");
      await action("cancelNext");
      await clickTestIdByDom("chatgpt-plan-connect");
      await browser.waitUntil(async () => (await action("read")).clients.length === 1);
      await clickTestIdByDom("chatgpt-plan-cancel");
      await clickTestIdByDom("chatgpt-plan-connect");
      await waitForTestIdByDom("chatgpt-plan-acknowledge");
      await clickTestIdByDom("chatgpt-plan-acknowledge");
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
      const providerId = await browser.execute(async () => {
        const { chatGptPlan } = Reflect.get(window, "zcode") as {
          chatGptPlan: ChatGptPlanPlatformPort;
        };
        return (await chatGptPlan.call("read")).catalog?.providerId;
      });
      if (!providerId) throw new Error("ChatGPT 套餐目录缺少连接身份");
      const planModelValues = getUpstreamProviderModelValues(VISIBLE_MODEL, {
        providerId,
        includePlainModelFallback: false,
      });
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
      await sendV4Prompt(PROMPT);
      await waitForV4AssistantMessageContaining("E2E_CHATGPT_PLAN_OK");
      const captureDir = dirname(process.env.E2E_PROVIDER_CAPTURE_PATH!);
      const capturePath = join(captureDir, "coding-plan-data-plane.json");
      await browser.waitUntil(async () => {
        const captured = JSON.parse(
          await readFile(capturePath, "utf8"),
        ) as E2ENetworkCaptureArtifact;
        return captured.records.some(
          (record) =>
            record.status === "complete" &&
            record.statusCode === 200 &&
            record.url === "https://api.openai.com/v1/responses" &&
            Boolean(record.requestHeaders.authorization) &&
            JSON.stringify(record.requestJson)?.includes(PROMPT),
        );
      });
      await openModelProviderSettings();
      await clickTestIdByDom("chatgpt-plan-disconnect");
      await waitForTestIdByDom("chatgpt-plan-connect");
      await clickTestIdByDom("chatgpt-plan-connect");
      await expect($(sel("chatgpt-plan-card"))).toHaveText(
        expect.stringContaining("siwc@example.test"),
      );
      expect(await $(sel("chatgpt-plan-acknowledge")).isExisting()).toBe(false);
      expect(await action("read")).toEqual({
        clients: ["dynamic_agent_client", "dynamic_agent_client", "oaiapp_e2e_chatgpt_plan"],
        invalidStateStatus: 400,
        refreshes: 2,
        revocations: 1,
      });
      await clickTestIdByDom("chatgpt-plan-disconnect");
      await waitForTestIdByDom("chatgpt-plan-connect");
      await clickTestIdByDom(TID_SETTINGS_BACK_BUTTON);
      await browser.waitUntil(
        async () => {
          if (await $(sel("generic-provider-setup")).isDisplayed()) return true;
          return (
            (await trigger.isDisplayed()) &&
            !planModelValues.includes(
              (await trigger.getAttribute("data-model-current-value")) ?? "",
            )
          );
        },
        { timeout: 15000, timeoutMsg: "退出后对话仍在选择已撤下的套餐模型" },
      );
      if (!(await $(sel("generic-provider-open-settings")).isDisplayed())) {
        await trigger.click();
        await openComposerProviderList();
        expect(
          await $(
            sel(testId(TID_CHAT_MODEL_SELECT_GROUP, `registry-provider:${providerId}`)),
          ).isExisting(),
        ).toBe(false);
      }
    } finally {
      await action("restore");
    }
  });
});
