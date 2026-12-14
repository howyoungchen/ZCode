import {
  createModelInputAuthorization,
  createRootTraceContext,
  createSessionId,
  runWithModelInvocationContext,
} from "@zcode/contracts";
import { ModelConfigRules, ProviderConfigMap, ProviderConfigResolver } from "@zcode/provider";
import { CHATGPT_PLAN_API } from "@zcode/shared/chatgpt-plan";
import {
  LOCAL_LLM_RELAY_CHATGPT_SENTINEL_API_KEY,
  LOCAL_LLM_RELAY_CHUNK_BYTES,
  LOCAL_LLM_RELAY_ENV_TOKEN,
  LOCAL_LLM_RELAY_ENV_URL,
  LOCAL_LLM_RELAY_ERROR_HEADER,
  LOCAL_LLM_RELAY_GRANT_HEADER,
  LOCAL_LLM_RELAY_META_HEADER,
  LOCAL_LLM_RELAY_TOKEN_HEADER,
  localLlmRelayMessages,
  localLlmRelayRequestMetaSchema,
} from "@zcode/shared/local-llm-relay";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalLlmRelayFetch } from "../src/model/local-llm-relay/local-llm-relay-fetch.js";
import { AiSdkModelAdapter } from "../src/model/runner.js";

const UPSTREAM = "https://example.test/v1/complete";
const BRIDGE = "http://127.0.0.1:9999/api/local-llm-relay";
const TOKEN = "fixture-core-token";
const GRANT = "1".repeat(64);
const ENV = { [LOCAL_LLM_RELAY_ENV_URL]: BRIDGE, [LOCAL_LLM_RELAY_ENV_TOKEN]: TOKEN };
const MODEL = {
  providerId: "fixture",
  modelId: "model-a",
  chatGptPlan: false,
  chatGptPlanSentinel: false,
};

function traceContext() {
  return {
    ...createRootTraceContext(),
    ...createModelInputAuthorization({
      localLlmRelayGrant: {
        grant: GRANT,
        workspaceIdentity: "fixture-workspace",
        remoteSessionId: "fixture-session",
      },
    }),
  };
}

function trusted<T>(action: () => T): T {
  return runWithModelInvocationContext({ traceContext: traceContext() }, action);
}

function requestMeta(init?: RequestInit) {
  const encoded = new Headers(init?.headers).get(LOCAL_LLM_RELAY_META_HEADER) ?? "";
  return localLlmRelayRequestMetaSchema.parse(
    JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")),
  );
}

afterEach(() => vi.restoreAllMocks());

describe("remote model transport", () => {
  it("returns the original fetch outside Core and runs direct fetch only with an OFF policy", async () => {
    const direct = vi.fn<typeof fetch>(async () => new Response("direct"));
    expect(createLocalLlmRelayFetch(direct, MODEL, {})).toBe(direct);
    const loopback = vi.fn<typeof fetch>(async () =>
      Response.json({ relay: false, connected: false }),
    );
    const fetch = createLocalLlmRelayFetch(direct, MODEL, ENV, loopback);
    const input = new Request(UPSTREAM, { method: "POST", body: "original" });
    expect(await (await trusted(() => fetch(input))).text()).toBe("direct");
    expect(direct).toHaveBeenCalledWith(input, undefined);
    expect(loopback).toHaveBeenCalledTimes(1);
    expect(String(loopback.mock.calls[0]?.[0])).toBe(`${BRIDGE}/policy?providerId=fixture`);
    expect(
      new Headers(loopback.mock.calls[0]?.[1]?.headers).get(LOCAL_LLM_RELAY_TOKEN_HEADER),
    ).toBe(TOKEN);
  });

  it("checks live policy and delivers SSE bytes before end, then propagates abort", async () => {
    const cancelled = Promise.withResolvers<unknown>();
    const firstChunk = new TextEncoder().encode("data: 你好\n\n");
    let relay = false;
    const loopback = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).includes("/policy")) return Response.json({ relay, connected: true });
      expect(new Headers(init?.headers).get(LOCAL_LLM_RELAY_GRANT_HEADER)).toBe(GRANT);
      expect(requestMeta(init)).toMatchObject({
        url: UPSTREAM,
        method: "POST",
        workspaceIdentity: "fixture-workspace",
        remoteSessionId: "fixture-session",
        headers: { authorization: "Bearer test-key" },
      });
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(firstChunk);
          init?.signal?.addEventListener(
            "abort",
            () => {
              cancelled.resolve(init.signal?.reason);
              controller.error(init.signal?.reason);
            },
            { once: true },
          );
        },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    });
    const direct = vi.fn<typeof fetch>(async () => new Response("direct"));
    const fetch = createLocalLlmRelayFetch(direct, MODEL, ENV, loopback);
    await trusted(() => fetch(UPSTREAM));
    relay = true;
    const abort = new AbortController();
    const response = await trusted(() =>
      fetch(UPSTREAM, {
        method: "POST",
        headers: { authorization: "Bearer test-key" },
        body: "{}",
        signal: abort.signal,
      }),
    );
    const reader = response.body!.getReader();
    expect(await reader.read()).toEqual({ value: firstChunk, done: false });
    abort.abort();
    await expect(cancelled.promise).resolves.toMatchObject({ name: "AbortError" });
    await expect(reader.read()).rejects.toMatchObject({ name: "AbortError" });
    expect(direct).toHaveBeenCalledTimes(1);
    expect(loopback).toHaveBeenCalledTimes(3);
  });

  it("fails closed for disconnected, untrusted, and unavailable bridge requests", async () => {
    const direct = vi.fn<typeof fetch>();
    const unreachable = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("loopback error"));
    const disconnected = vi.fn<typeof fetch>(async () =>
      Response.json({ relay: true, connected: false }),
    );
    const fetch = createLocalLlmRelayFetch(direct, MODEL, ENV, disconnected);
    await expect(trusted(() => fetch(UPSTREAM))).rejects.toThrow(
      localLlmRelayMessages.disconnected,
    );
    await expect(fetch(UPSTREAM)).rejects.toThrow(localLlmRelayMessages.untrusted);
    await expect(
      createLocalLlmRelayFetch(direct, MODEL, ENV, unreachable)(UPSTREAM),
    ).rejects.toThrow(localLlmRelayMessages.unavailable);
    expect(disconnected).toHaveBeenCalledTimes(2);
    expect(direct).not.toHaveBeenCalled();
  });

  it("preserves a large binary request and surfaces structured errors from a race after policy", async () => {
    const bytes = Buffer.alloc(LOCAL_LLM_RELAY_CHUNK_BYTES * 2 + 13, 0xfe);
    const loopback = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).includes("/policy")) return Response.json({ relay: true, connected: true });
      expect(requestMeta(init).hasBody).toBe(true);
      const received = new Response(init?.body);
      expect(Buffer.from(await received.arrayBuffer())).toEqual(bytes);
      return Response.json(
        { code: "disabled", message: localLlmRelayMessages.disabled },
        {
          status: 502,
          headers: { [LOCAL_LLM_RELAY_ERROR_HEADER]: "1" },
        },
      );
    });
    const direct = vi.fn<typeof fetch>();
    const fetch = createLocalLlmRelayFetch(direct, MODEL, ENV, loopback);
    await expect(trusted(() => fetch(UPSTREAM, { method: "POST", body: bytes }))).rejects.toThrow(
      localLlmRelayMessages.disabled,
    );
    expect(direct).not.toHaveBeenCalled();
  });

  it("uses the sentinel through the AI SDK and leaves a second 401 to the original error path", async () => {
    const providerId = "chatgpt-plan-fixture";
    const modelId = "model-a";
    const sessionId = createSessionId();
    const {
      registryProviders: [provider],
    } = new ProviderConfigResolver().resolve({
      accountProviders: ProviderConfigMap.empty(),
      personalProviders: ProviderConfigMap.empty(),
      personalModels: new ModelConfigRules([]),
      zcodeBuiltinProviders: ProviderConfigMap.empty(),
      zcodeBuiltinModelRules: new ModelConfigRules([]),
      chatGptPlan: { providerId, revision: "fixture", models: [{ id: modelId, name: "Fixture" }] },
    });
    const direct = vi.fn<typeof fetch>();
    const loopback = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url).includes("/policy")) return Response.json({ relay: true, connected: true });
      expect(requestMeta(init)).toMatchObject({
        providerId,
        modelId,
        url: `${CHATGPT_PLAN_API}/responses`,
        chatGptPlanInput: true,
      });
      expect(requestMeta(init).headers.authorization).toBeUndefined();
      expect(requestMeta(init).headers["session-id"]).toBe(sessionId.slice("sess_".length));
      expect(await new Response(init?.body).json()).toMatchObject({ stream: true, store: false });
      return Response.json(
        { error: { message: "fixture refreshed token rejected" } },
        { status: 401 },
      );
    });
    const model = new AiSdkModelAdapter({ env: ENV, transport: direct }).createModel({
      providerId,
      modelId,
      providerConfig: provider!.config,
      modelConfig: provider!.models[0]!.config,
      options: { reasoningLevel: "default", maxOutputTokens: 1_000 },
    });
    const refresh = vi.fn().mockResolvedValue({
      headersApplied: true,
      requestAuth: { apiKey: LOCAL_LLM_RELAY_CHATGPT_SENTINEL_API_KEY },
    });
    await expect(
      runWithModelInvocationContext(
        {
          traceContext: { ...traceContext(), sessionId },
          refreshRuntimeHeadersBeforeAttempt: refresh,
        },
        () => Array.fromAsync(model.streamText({ messages: [{ role: "user", content: "test" }] })),
      ),
    ).rejects.toThrow(/Provider authentication failed/i);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(loopback).toHaveBeenCalledTimes(2);
    expect(direct).not.toHaveBeenCalled();
  });
});
