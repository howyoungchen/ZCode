import { generateText } from "ai";
import { describe, expect, it } from "vitest";
import {
  createQueryId,
  createRootTraceContext,
  createSessionId,
  createTurnId,
  runWithModelInvocationContext,
  traceContextToLogContext,
  type LogContext,
  type Logger,
} from "@zcode/contracts";
import {
  createRegistryProviderConfig,
  ModelConfigRules,
  parseProviderConfig,
  ProviderConfigMap,
  ProviderConfigResolver,
} from "@zcode/provider";
import { mergeModelRequestHeaders } from "../src/model/model-request-headers.js";
import { AiSdkModelExecution } from "../src/model/model-execution.js";
import { AiSdkModelAdapter } from "../src/model/runner.js";

describe("模型 Header 合并与绑定边界", () => {
  it("默认值、用户值、鉴权值依次覆盖，保留其他字段且不改变输入", () => {
    const defaults = { "X-Title": "Z Code@cli", "X-ZCode-App-Version": "3.12.0" };
    const personal = { "x-title": "User", authorization: "old" };
    const auth = { Authorization: "Bearer fresh", "X-Once": "once" };
    expect(mergeModelRequestHeaders(defaults, personal, auth)).toEqual({
      "X-ZCode-App-Version": "3.12.0",
      "x-title": "User",
      Authorization: "Bearer fresh",
      "X-Once": "once",
    });
    expect(defaults["X-Title"]).toBe("Z Code@cli");
    expect(personal.authorization).toBe("old");
  });

  it("绑定后默认值/Provider 修改不影响旧 Model，鉴权只覆盖本次请求", async () => {
    const defaults = { "X-Title": "Z Code@electron", "X-ZCode-App-Version": "3.12.0" };
    const requests: Request[] = [];
    const execution = new AiSdkModelExecution(
      { defaultHeaders: defaults, env: {} },
      {
        transport: async (input, init) => {
          requests.push(new Request(input, init));
          return Response.json({
            id: "msg_headers",
            type: "message",
            role: "assistant",
            model: "model-a",
            content: [{ type: "text", text: "ok" }],
            stop_reason: "end_turn",
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          });
        },
      },
    );
    const providerFor = (title: string) => {
      const provider = createRegistryProviderConfig(
        parseProviderConfig({
          group: "standard-personal",
          access: { type: "api-key", apiKey: "key" },
          api: {
            type: "anthropic-messages",
            baseUrl: "https://openrouter.ai/api",
            headers: { "x-title": title, "x-once": "stale" },
          },
        }),
      );
      if (!provider.ok) throw new Error("invalid header fixture");
      return { providerId: "fixture", modelId: "model-a", providerConfig: provider.config };
    };
    const bind = (title: string) =>
      execution.bindModel({
        ...providerFor(title),
        supportsJsonSchemaOutput: false,
        optionSpecs: { reasoningLevel: { map: "{}" }, maxOutputTokens: { map: "{}" } },
      });
    const old = bind("Personal");
    defaults["X-ZCode-App-Version"] = "changed";
    const next = bind("New Personal");
    const options = { reasoningLevel: "disabled", maxOutputTokens: 1024 };
    const resolved = [
      old.resolveRequest({
        options,
        requestAuth: { apiKey: "fresh-key", headers: { "X-Once": "fresh" } },
      }),
      old.resolveRequest({ options }),
      next.resolveRequest({ options }),
    ];
    for (const model of resolved)
      await generateText({ model: model.model, prompt: "hello", maxRetries: 0 });
    expect(requests.map((r) => r.headers.get("x-title"))).toEqual([
      "Personal",
      "Personal",
      "New Personal",
    ]);
    expect(requests.map((r) => r.headers.get("x-zcode-app-version"))).toEqual([
      "3.12.0",
      "3.12.0",
      "3.12.0",
    ]);
    expect(requests.map((r) => r.headers.get("x-once"))).toEqual(["fresh", "stale", "stale"]);
    expect(requests.map((r) => r.headers.get("authorization"))).toEqual([
      "Bearer fresh-key",
      "Bearer key",
      "Bearer key",
    ]);
    expect(requests.every((r) => r.headers.get("x-openrouter-title") === "ZCode")).toBe(true);
  });
});

const TURN_STATE = "x-codex-turn-state";

function planResponse(state?: string, details?: Record<string, number>, cacheKey?: string) {
  const headers = new Headers({ "content-type": "text/event-stream" });
  if (state) headers.set(TURN_STATE, state);
  const response = {
    id: "resp_fixture",
    created_at: 1,
    model: "model-a",
    status: "completed",
    prompt_cache_key: cacheKey,
    output: [
      {
        type: "message",
        role: "assistant",
        id: "msg_fixture",
        content: [{ type: "output_text", text: "done", annotations: [] }],
      },
    ],
    usage: { input_tokens: 24000, input_tokens_details: details, output_tokens: 10 },
  };
  const events = [
    { type: "response.created", response },
    { type: "response.output_item.added", output_index: 0, item: response.output[0] },
    { type: "response.output_text.delta", item_id: "msg_fixture", delta: "done" },
    { type: "response.output_item.done", output_index: 0, item: response.output[0] },
    { type: "response.completed", response },
  ];
  return new Response(events.map((event) => "data: " + JSON.stringify(event) + "\n\n").join(""), {
    headers,
  });
}

function planFixture(
  reply: (index: number, headers: Headers) => Response | Promise<Response>,
  defaultHeaders?: Record<string, string>,
) {
  const requests: Headers[] = [];
  const logs: LogContext[] = [];
  const statuses: unknown[] = [];
  const record: Logger["info"] = (_, context) => {
    if (context) logs.push(context);
  };
  const logger: Logger = {
    debug: record,
    info: record,
    warn: record,
    error: (_, _error, context) => record("", context),
    child: () => logger,
  };
  const adapter = new AiSdkModelAdapter({
    env: { ZCODE_RUNTIME_ENV: "test" },
    retry: { maxAttempts: 1 },
    logger,
    defaultHeaders,
    statusSink: {
      publish: async (event) => {
        statuses.push(event);
      },
    },
    transport: async (_, init) => {
      const headers = new Headers(init?.headers);
      requests.push(headers);
      return reply(requests.length, headers);
    },
  });
  const signal = new AbortController().signal;
  const sessionId = createSessionId();
  const turnId = createTurnId();
  function bind(providerId = "chatgpt-plan-a", modelId = "model-a") {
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
    const model = adapter.createModel({
      providerId,
      modelId,
      providerConfig: provider!.config,
      modelConfig: provider!.models[0]!.config,
      options: { reasoningLevel: "default", maxOutputTokens: 1000 },
    });
    return async (
      options: {
        session?: typeof sessionId | null;
        turn?: typeof turnId | null;
        signal?: AbortSignal;
        source?: string;
        generate?: boolean;
      } = {},
    ) => {
      const traceContext = createRootTraceContext({
        sessionId: options.session === null ? undefined : (options.session ?? sessionId),
        turnId: options.turn === null ? undefined : (options.turn ?? turnId),
        queryId: createQueryId(),
        attributes: { querySource: options.source ?? "main_turn" },
      });
      const request = {
        abortSignal: options.signal ?? signal,
        messages: [{ role: "user" as const, content: "fixture" }],
      };
      await runWithModelInvocationContext(
        {
          traceContext,
          metadata: traceContextToLogContext(traceContext),
          refreshRuntimeHeadersBeforeAttempt: async () => ({
            headersApplied: true,
            requestAuth: { apiKey: "fixture-" + requests.length },
          }),
        },
        async () => {
          if (options.generate) await model.generateText(request);
          else await Array.fromAsync(model.streamText(request));
        },
      );
    };
  }
  return {
    bind,
    requests,
    logs,
    statuses,
    states: () => requests.map((headers) => headers.get(TURN_STATE)),
  };
}

describe("ChatGPT 套餐同轮路由", () => {
  it("跨轮复用当前会话的 session-id，缺少会话时不使用静态值", async () => {
    const { bind, requests, logs, statuses } = planFixture(
      (index, headers) =>
        planResponse(
          "route",
          { cached_tokens: 0 },
          index === 2 ? "different-server-key" : (headers.get("x-session-id") ?? undefined),
        ),
      { "Session-ID": "static", "X-Session-Id": "stale", session_id: "legacy" },
    );
    const run = bind();
    const session = createSessionId();
    const other = createSessionId();
    await run({ session });
    await run({ session, generate: true });
    await run({ session, turn: createTurnId(), signal: new AbortController().signal });
    await run({ session: other, source: "subagent" });
    await run({ session, turn: null });
    await run({ session: null, generate: true });
    const id = session.slice("sess_".length);
    const expected = [id, id, id, other.slice("sess_".length), id, null];
    expect(requests.map((h) => h.get("session-id"))).toEqual(expected);
    expect(requests.map((h) => h.get("x-session-id"))).toEqual(expected);
    expect(requests.some((h) => h.has("session_id"))).toBe(false);
    expect(requests.map((h) => h.get(TURN_STATE))).toEqual([null, "route", null, null, null, null]);
    expect(logs.filter((log) => log.planCache).map((log) => log.planCache)).toMatchObject(
      [true, false, true, true, true, null].map((cacheKeyMatchesSession) => ({
        cacheKeyMatchesSession,
        sessionIdSent: cacheKeyMatchesSession !== null,
      })),
    );
    expect(JSON.stringify({ logs, statuses })).not.toContain("different-server-key");
  });

  it("只采用首个有效响应头，续请求继续使用当前鉴权，原始缓存字段区分零和缺失", async () => {
    const usage: (Record<string, number> | undefined)[] = [
      undefined,
      { cached_tokens: 0 },
      { cached_tokens: 22784, cache_write_tokens: 512 },
    ];
    const { bind, states, requests, logs, statuses } = planFixture(
      (index) => planResponse("opaque-" + index, usage[index - 1]),
      { "X-Codex-Turn-State": "injected-static" },
    );
    const run = bind();
    await run();
    await run({ generate: true });
    await run();
    expect(states()).toEqual([null, "opaque-1", "opaque-1"]);
    expect(requests.map((h) => h.get("authorization"))).toEqual([
      "Bearer fixture-0",
      "Bearer fixture-1",
      "Bearer fixture-2",
    ]);
    expect(JSON.stringify({ logs, statuses })).not.toContain("opaque-");
    const session = { sessionIdSent: true, cacheKeyMatchesSession: null };
    expect(
      logs
        .filter((log) => log.event?.match(/^model\.sdk\.(generate|stream)\.completed$/))
        .map((log) => log.planCache),
    ).toEqual([
      {
        ...session,
        turnStateSent: false,
        turnStateReceived: true,
        cachedTokens: null,
        cacheWriteTokens: null,
      },
      {
        ...session,
        turnStateSent: true,
        turnStateReceived: true,
        cachedTokens: 0,
        cacheWriteTokens: null,
      },
      {
        ...session,
        turnStateSent: true,
        turnStateReceived: true,
        cachedTokens: 22784,
        cacheWriteTokens: 512,
      },
    ]);
  });

  it("隔离连接、模型、会话、来源、轮次和恢复后的新信号，旁路请求不污染主轮", async () => {
    const { bind, states } = planFixture((index) => planResponse("route-" + index));
    const run = bind();
    await run();
    await bind("chatgpt-plan-b")();
    await bind("chatgpt-plan-a", "model-b")();
    await run({ session: createSessionId() });
    await run({ turn: createTurnId() });
    await run({ signal: new AbortController().signal });
    await run({ source: "subagent" });
    expect(states().every((state) => state === null)).toBe(true);
    await run({ source: "subagent" });
    expect(states().at(-1)).toBe("route-7");
    await run({ source: "web_search_tool" });
    await run({ source: "web_search_tool" });
    await run({ turn: null });
    await run({ turn: null });
    expect(states().slice(-4)).toEqual([null, null, null, null]);
    await bind()();
    expect(states().at(-1)).toBe("route-1");
  });

  it("流中断时忽略该响应的路由头，下一次成功才建立同轮路由", async () => {
    const { bind, states } = planFixture((index) =>
      index === 1
        ? new Response('data: {"type":"response.created"}\n\n', {
            headers: { "content-type": "text/event-stream", [TURN_STATE]: "interrupted" },
          })
        : planResponse("completed"),
    );
    const run = bind();
    await expect(run({ generate: true })).rejects.toThrow();
    await run();
    await run();
    expect(states()).toEqual([null, null, "completed"]);
  });

  it("401 和无头响应不能占用首值，晚到的并发响应不能覆盖已接纳的路由", async () => {
    const late = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    const { bind, requests, states, statuses } = planFixture((index) => {
      if (index === 1)
        return Response.json(
          { error: { message: "expired" } },
          {
            status: 401,
            headers: { [TURN_STATE]: "opaque-rejected" },
          },
        );
      if (index === 2) return planResponse();
      if (index === 3) {
        started.resolve();
        return late.promise;
      }
      return planResponse("winner");
    });
    const run = bind();
    await run({ generate: true });
    const pending = run();
    await started.promise;
    await run();
    late.resolve(planResponse("late"));
    await pending;
    await run();
    expect(states()).toEqual([null, null, null, null, "winner"]);
    expect(requests[0]!.get("session-id")).toBeTruthy();
    expect(new Set(requests.map((h) => h.get("session-id"))).size).toBe(1);
    expect(JSON.stringify(statuses)).not.toContain("opaque-rejected");
  });
});
