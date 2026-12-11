import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { duplexPair } from "node:stream";
import { test, type TestContext } from "node:test";
import { ChannelClient, ChannelServer, Emitter, VSBuffer, type IServerChannel } from "@zcode/rpc";
import {
  createZCodeAgentConnectionScope,
  ISettingService,
  readTrustedZCodeAgentV4Connection,
  ServiceCollection,
  type IZCodeAgentService,
} from "@zcode/services";
import {
  createRemoteLocalLlmRelayHub,
  createSettingServiceWithMigrations,
} from "@zcode/services/node";
import { appSettingsSchema, projectAccessTokenFingerprint, type AppSettings } from "@zcode/shared";
import {
  CHATGPT_PLAN_API,
  type ChatGptPlanCatalog,
  type ChatGptPlanHostPort,
} from "@zcode/shared/chatgpt-plan";
import {
  CHATGPT_PLAN_PROVIDER_ID,
  LOCAL_LLM_RELAY_CHANNEL,
  LOCAL_LLM_RELAY_CHUNK_BYTES,
  LOCAL_LLM_RELAY_ENV_TOKEN,
  LOCAL_LLM_RELAY_ERROR_HEADER,
  LOCAL_LLM_RELAY_GRANT_HEADER,
  LOCAL_LLM_RELAY_META_HEADER,
  LOCAL_LLM_RELAY_PATH,
  LOCAL_LLM_RELAY_TOKEN_HEADER,
  localLlmRelayMessages,
  type LocalLlmRelayRequestMeta,
} from "@zcode/shared/local-llm-relay";
import { createDesktopLocalLlmRelay } from "../../desktop/src/host/local-llm-relay/index.js";
import {
  connectServerRemote,
  connectServerRemoteOverDuplex,
} from "../../desktop/src/host/serverRemoteConnection.js";
import { exposeWindowHostAttachmentServices } from "../../desktop/src/host/windowHostAttachmentRpcPolicy.js";
import { createCoreHttpApp, createCoreHttpServer } from "../src/server-core/http.js";

const PROVIDER = "custom-fixture";
const UPSTREAM_URL = "http://127.0.0.1:11434/v1/chat/completions";
const PEER = "desk";
const PLAN_PROVIDER = "chatgpt-plan-fixture";
const PLAN_URL = `${CHATGPT_PLAN_API}/responses`;
const PLAN_CATALOG = {
  providerId: PLAN_PROVIDER,
  revision: randomUUID(),
  models: [{ id: "test-model", name: "Test model" }],
};

function settingsFixture(initial: Record<string, boolean>) {
  const changes = new Emitter<{ keys: readonly (keyof AppSettings)[] }>();
  let providers = initial;
  return {
    port: {
      get: async () => appSettingsSchema.parse({ localLlmRelayProviders: providers }),
      onDidUpdate(listener: (event: { keys: readonly (keyof AppSettings)[] }) => void) {
        const subscription = changes.event(listener);
        return () => subscription.dispose();
      },
    },
    set(next: Record<string, boolean>) {
      providers = next;
      changes.fire({ keys: ["localLlmRelayProviders"] });
    },
  };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test("persists independent provider toggles across concurrent settings writers", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "zcode-relay-settings-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const previous = process.env.ZCODE_DESKTOP_HOME_DIR;
  process.env.ZCODE_DESKTOP_HOME_DIR = directory;
  const makeSettings = () => createSettingServiceWithMigrations().service;
  try {
    await Promise.all([
      makeSettings().update({ localLlmRelayProviders: { [PROVIDER]: true } }),
      makeSettings().update({ localLlmRelayProviders: { [CHATGPT_PLAN_PROVIDER_ID]: false } }),
    ]);
    assert.deepEqual((await makeSettings().get()).localLlmRelayProviders, {
      [PROVIDER]: true,
      [CHATGPT_PLAN_PROVIDER_ID]: false,
    });
    const channels = new Map<string, IServerChannel>();
    const settings = makeSettings();
    exposeWindowHostAttachmentServices({
      server: { registerChannel: (name, channel) => channels.set(name, channel) },
      services: new ServiceCollection().register(ISettingService, settings),
      clientMode: "web-remote-replayable",
      attachmentScope: { kind: "local" },
    });
    const mobile = channels.get(ISettingService.channelName)!;
    await assert.rejects(
      mobile.call("phone", "update", [{ localLlmRelayProviders: { [PROVIDER]: false } }]),
      /ZCode 桌面/,
    );
    await mobile.call("phone", "update", [{ keepAwakeWhileRunning: true }]);
    const persisted = await settings.get();
    assert.equal(persisted.localLlmRelayProviders?.[PROVIDER], true);
    assert.equal(persisted.keepAwakeWhileRunning, true);
  } finally {
    if (previous === undefined) delete process.env.ZCODE_DESKTOP_HOME_DIR;
    else process.env.ZCODE_DESKTOP_HOME_DIR = previous;
  }
});

function throughRpc(channel: IServerChannel) {
  const requests = new Emitter<VSBuffer>();
  const responses = new Emitter<VSBuffer>();
  const frames: VSBuffer[] = [];
  const send = (target: Emitter<VSBuffer>) => (frame: VSBuffer) => {
    frames.push(frame);
    queueMicrotask(() => target.fire(frame));
  };
  const client = new ChannelClient({ onMessage: responses.event, send: send(requests) });
  const server = new ChannelServer({ onMessage: requests.event, send: send(responses) }, "fixture");
  server.registerChannel(LOCAL_LLM_RELAY_CHANNEL, channel);
  return { client, server, frames };
}

function meta(overrides: Partial<LocalLlmRelayRequestMeta> = {}): LocalLlmRelayRequestMeta {
  return {
    requestId: randomUUID(),
    providerId: PROVIDER,
    modelId: "test-model",
    url: UPSTREAM_URL,
    method: "POST",
    headers: {
      authorization: "Bearer fixture-key",
      connection: "x-test-hop",
      "x-test-hop": "remove-me",
    },
    hasBody: true,
    ...overrides,
  };
}

async function setup(
  t: TestContext,
  fetch: typeof globalThis.fetch,
  plan?: ChatGptPlanHostPort,
  decorate = (channel: IServerChannel) => channel,
) {
  const settings = settingsFixture({ [PROVIDER]: true });
  const desktop = createDesktopLocalLlmRelay({ settings: settings.port, fetch, chatGptPlan: plan });
  const channel = desktop.createChannel();
  const rpc = throughRpc(decorate(channel.channel));
  const hub = createRemoteLocalLlmRelayHub();
  const peer = hub.attach(PEER, rpc.client.getChannel(LOCAL_LLM_RELAY_CHANNEL));
  const { app } = createCoreHttpApp(new ServiceCollection(), {
    ingressToken: "fixture-ingress",
    remoteLocalLlmRelay: hub,
  });
  t.after(() => {
    peer.dispose();
    rpc.client.dispose();
    rpc.server.dispose();
    desktop.dispose();
  });
  hub.setLoopbackPort(12345);
  const token = (await hub.getAgentEnv())[LOCAL_LLM_RELAY_ENV_TOKEN]!;
  await settle();
  const grant = hub.getCommandGrant(PEER)!;
  const headers = {
    [LOCAL_LLM_RELAY_TOKEN_HEADER]: token,
    [LOCAL_LLM_RELAY_GRANT_HEADER]: grant,
  };
  return {
    settings,
    hub,
    frames: rpc.frames,
    disconnect() {
      peer.dispose();
      rpc.server.dispose();
      channel.dispose();
    },
    policy: (providerId = PROVIDER, withGrant = true) =>
      app.request(`${LOCAL_LLM_RELAY_PATH}/policy?providerId=${providerId}`, {
        headers: withGrant ? headers : { [LOCAL_LLM_RELAY_TOKEN_HEADER]: token },
      }),
    request: (metadata: LocalLlmRelayRequestMeta, init: RequestInit = {}, withGrant = true) =>
      app.request(`${LOCAL_LLM_RELAY_PATH}/fetch`, {
        ...init,
        ...({ duplex: "half" } as const),
        method: "POST",
        headers: {
          ...(withGrant ? headers : { [LOCAL_LLM_RELAY_TOKEN_HEADER]: token }),
          [LOCAL_LLM_RELAY_META_HEADER]: Buffer.from(JSON.stringify(metadata)).toString(
            "base64url",
          ),
        },
      }),
    incorrectSecret: () =>
      app.request(`${LOCAL_LLM_RELAY_PATH}/policy?providerId=${PROVIDER}`, {
        headers: {
          authorization: "Bearer fixture-ingress",
          [LOCAL_LLM_RELAY_TOKEN_HEADER]: "0".repeat(token.length),
        },
      }),
  };
}

test(
  "relays binary inline and chunked bodies through actual RPC frames and releases upstream on abort",
  { timeout: 10_000 },
  async (t) => {
    const firstChunk = new Uint8Array([0xff, 0x00, 0x09, 0x91]);
    const observed: Buffer[] = [];
    const uploadSizes: number[] = [];
    const upstreamAborted = Promise.withResolvers<void>();
    const relay = await setup(
      t,
      async (_url, init) => {
        observed.push(Buffer.from((init?.body as Uint8Array) ?? []));
        assert.equal(new Headers(init?.headers).get("authorization"), "Bearer fixture-key");
        assert.equal(new Headers(init?.headers).has("x-test-hop"), false);
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(firstChunk);
            if (observed.length === 1) controller.close();
            else
              init?.signal?.addEventListener(
                "abort",
                () => {
                  upstreamAborted.resolve();
                  controller.error(init.signal?.reason);
                },
                { once: true },
              );
          },
        });
        return new Response(stream, {
          headers: { "content-type": "text/event-stream", "content-encoding": "gzip" },
        });
      },
      undefined,
      (channel) => ({
        ...channel,
        call(context, command, arg, token) {
          if (command === "uploadChunk") {
            assert.ok(Array.isArray(arg) && arg[1] instanceof VSBuffer);
            uploadSizes.push(arg[1].byteLength);
          }
          return channel.call(context, command, arg, token);
        },
      }),
    );
    const oneFrame = Buffer.alloc(LOCAL_LLM_RELAY_CHUNK_BYTES, 0xee);
    const inline = await relay.request(meta(), { body: oneFrame });
    assert.equal(inline.headers.get("content-encoding"), null);
    assert.deepEqual(new Uint8Array(await inline.arrayBuffer()), firstChunk);
    assert.deepEqual(observed[0], oneFrame);
    assert.deepEqual(uploadSizes, []);

    const large = Buffer.alloc(LOCAL_LLM_RELAY_CHUNK_BYTES * 4 + 19, 0x9a);
    const abort = new AbortController();
    const response = await relay.request(meta(), { body: large, signal: abort.signal });
    const reader = response.body!.getReader();
    const first = await reader.read();
    assert.deepEqual(Uint8Array.from(first.value ?? []), firstChunk);
    assert.deepEqual(observed[1], large);
    assert.deepEqual(uploadSizes, [
      LOCAL_LLM_RELAY_CHUNK_BYTES,
      LOCAL_LLM_RELAY_CHUNK_BYTES,
      LOCAL_LLM_RELAY_CHUNK_BYTES,
      LOCAL_LLM_RELAY_CHUNK_BYTES,
      19,
    ]);
    assert.ok(
      Math.max(...relay.frames.map((frame) => frame.byteLength)) <
        LOCAL_LLM_RELAY_CHUNK_BYTES + 2048,
    );
    abort.abort();
    await upstreamAborted.promise;
    await assert.rejects(reader.read());
  },
);

test(
  "clears an incomplete upload when the HTTP caller aborts before opening the upstream",
  { timeout: 10_000 },
  async (t) => {
    const firstUpload = Promise.withResolvers<void>();
    const uploadAborted = Promise.withResolvers<void>();
    let fetchCount = 0;
    const relay = await setup(
      t,
      async () => {
        fetchCount++;
        return new Response();
      },
      undefined,
      (channel) => ({
        ...channel,
        async call(context, command, arg, token) {
          const result = await channel.call(context, command, arg, token);
          if (command === "uploadChunk") firstUpload.resolve();
          if (command === "uploadAbort") uploadAborted.resolve();
          return result;
        },
      }),
    );
    const abort = new AbortController();
    const requestBodyCancelled = Promise.withResolvers<void>();
    const response = relay.request(meta(), {
      signal: abort.signal,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(LOCAL_LLM_RELAY_CHUNK_BYTES + 1));
        },
        cancel() {
          requestBodyCancelled.resolve();
        },
      }),
    });
    await firstUpload.promise;
    abort.abort();
    await Promise.all([uploadAborted.promise, requestBodyCancelled.promise, response]);
    assert.equal(fetchCount, 0);
  },
);

test("applies live policy, rejects unauthenticated or untrusted calls and remembers opt-ins after disconnect", async (t) => {
  const relay = await setup(t, async () => assert.fail("unexpected upstream request"));
  assert.equal((await relay.incorrectSecret()).status, 401);
  assert.deepEqual(await (await relay.policy()).json(), { relay: true, connected: true });
  assert.deepEqual(await (await relay.policy(PROVIDER, false)).json(), {
    relay: true,
    connected: false,
  });
  assert.equal((await relay.request(meta(), { body: "{}" }, false)).status, 403);
  relay.settings.set({ [PROVIDER]: false });
  await settle();
  assert.deepEqual(await (await relay.policy()).json(), { relay: false, connected: true });
  relay.settings.set({ [PROVIDER]: true });
  await settle();
  relay.disconnect();
  assert.deepEqual(await (await relay.policy()).json(), { relay: true, connected: false });
  const disconnected = await relay.request(meta(), { body: "{}" });
  assert.equal(disconnected.status, 502);
  assert.equal(disconnected.headers.get(LOCAL_LLM_RELAY_ERROR_HEADER), "1");
  assert.deepEqual(await disconnected.json(), {
    code: "disconnected",
    message: localLlmRelayMessages.disconnected,
  });
});

test(
  "projects only the active Plan catalog and rotates the OAuth token on Desktop exactly once",
  { timeout: 10_000 },
  async (t) => {
    const changes = new Emitter<void>();
    let catalog: ChatGptPlanCatalog | undefined = PLAN_CATALOG;
    const fingerprints: (string | undefined)[] = [];
    const tokens = ["test-expired-oauth", "test-fresh-oauth"];
    const upstream: { url: string; redirect?: RequestRedirect; auth: string | null }[] = [];
    let returnUnauthorized = false;
    const relay = await setup(
      t,
      async (url, init) => {
        upstream.push({
          url: String(url),
          redirect: init?.redirect,
          auth: new Headers(init?.headers).get("authorization"),
        });
        if (returnUnauthorized || upstream.length === 1)
          return new Response("unauthorized", { status: 401 });
        return new Response("data: first\n\n", {
          headers: { "content-type": "text/event-stream" },
        });
      },
      {
        getCatalog: () => catalog,
        onDidChange(listener) {
          const subscription = changes.event(listener);
          return () => subscription.dispose();
        },
        async authorize(providerId, modelId, fingerprint) {
          assert.equal(providerId, PLAN_PROVIDER);
          assert.equal(modelId, "test-model");
          fingerprints.push(fingerprint);
          return tokens[fingerprint === undefined ? 0 : 1]!;
        },
      },
    );
    assert.deepEqual(relay.hub.getCatalog(), PLAN_CATALOG);
    const planMeta = { providerId: PLAN_PROVIDER, url: PLAN_URL, chatGptPlanInput: true };
    const spoofed = await relay.request(
      meta({ ...planMeta, url: "https://example.test/v1/responses" }),
      { body: "{}" },
    );
    assert.equal(spoofed.status, 502);
    const reservedProvider = await relay.request(meta({ providerId: CHATGPT_PLAN_PROVIDER_ID }), {
      body: "{}",
    });
    assert.equal(reservedProvider.status, 502);
    assert.equal(upstream.length, 0);
    const response = await relay.request(meta(planMeta), { body: "{}" });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "data: first\n\n");
    assert.deepEqual(
      upstream,
      tokens.map((token) => ({ url: PLAN_URL, redirect: "manual", auth: `Bearer ${token}` })),
    );
    assert.deepEqual(fingerprints, [undefined, await projectAccessTokenFingerprint(tokens[0]!)]);
    for (const frame of relay.frames)
      for (const token of tokens) assert.ok(!frame.toString().includes(token));

    returnUnauthorized = true;
    const rejected = await relay.request(meta(planMeta), { body: "{}" });
    assert.equal(rejected.status, 401);
    assert.equal(rejected.headers.get(LOCAL_LLM_RELAY_ERROR_HEADER), null);
    assert.equal(await rejected.text(), "unauthorized");
    assert.equal(upstream.length, 4);

    relay.settings.set({ [CHATGPT_PLAN_PROVIDER_ID]: false });
    await settle();
    assert.equal(relay.hub.getCatalog(), undefined);
    assert.equal((await relay.request(meta(planMeta), { body: "{}" })).status, 502);
    relay.settings.set({});
    await settle();
    assert.deepEqual(relay.hub.getCatalog(), PLAN_CATALOG);
    catalog = undefined;
    changes.fire();
    await settle();
    assert.equal(relay.hub.getCatalog(), undefined);
    catalog = PLAN_CATALOG;
    changes.fire();
    await settle();
    relay.disconnect();
    assert.equal(relay.hub.getCatalog(), undefined);
  },
);

test("authenticates the downstream Renderer on a shared Desktop relay connection", async () => {
  const connections: ReturnType<typeof readTrustedZCodeAgentV4Connection>[] = [];
  const base = {
    sendConversationCommandV4: async (input: unknown) => {
      connections.push(readTrustedZCodeAgentV4Connection(input));
    },
  } as unknown as IZCodeAgentService;
  const relay = createZCodeAgentConnectionScope(base, {
    connectionId: PEER,
    clientMode: "desktop-continuous",
    role: "trusted-host-relay",
  });
  const request = {
    workspacePath: "/fixture",
    envelope: { type: "sendText", payload: { text: "hello" } },
  } as Parameters<IZCodeAgentService["sendConversationCommandV4"]>[0];
  const input = (clientMode: string) => ({
    ...request,
    __zcodeTrustedV4Connection: { connectionId: "renderer", clientMode },
  });
  await relay.service.sendConversationCommandV4(input("desktop-continuous"));
  await relay.service.sendConversationCommandV4(input("web-remote-replayable"));
  await relay.service.sendConversationCommandV4(request);
  assert.equal(connections[0]?.hostRelayConnectionId, PEER);
  assert.equal(connections[0]?.role, "trusted-host-relay");
  assert.equal(connections[1]?.hostRelayConnectionId, undefined);
  assert.equal(connections[2]?.hostRelayConnectionId, undefined);
  await relay.dispose();
});

async function canBindLoopback(t: TestContext): Promise<boolean> {
  const probe = createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      probe.once("error", reject);
      probe.listen(0, "127.0.0.1", resolve);
    });
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    return true;
  } catch (error) {
    if (!["EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    t.skip("TCP loopback binding is disabled by the test environment");
    return false;
  }
}

test(
  "projects the Plan catalog through the Desktop duplex /ws/host handshake",
  { timeout: 5_000 },
  async (t) => {
    const settings = settingsFixture({ [PROVIDER]: true });
    const desktop = createDesktopLocalLlmRelay({
      settings: settings.port,
      chatGptPlan: {
        getCatalog: () => PLAN_CATALOG,
        onDidChange: () => () => {},
        authorize: async () => assert.fail("Catalog synchronization requires no token"),
      },
    });
    const hub = createRemoteLocalLlmRelayHub();
    const catalogReceived = Promise.withResolvers<ChatGptPlanCatalog>();
    const unsubscribe = hub.onDidChange(() => {
      const catalog = hub.getCatalog();
      if (catalog) catalogReceived.resolve(catalog);
    });
    const ingressToken = "fixture-ingress";
    const { app, injectWebSocket, wss } = createCoreHttpApp(new ServiceCollection(), {
      ingressToken,
      remoteLocalLlmRelay: hub,
    });
    // 用内存 Duplex 模拟 proxy-stdio，同时保留真实 HTTP upgrade、WebSocket 与双向 RPC 帧。
    const server = createHttpServer(async (request, response) => {
      const raw = await app.fetch(
        new Request(`http://source-server.invalid${request.url}`, {
          method: request.method,
          headers: new Headers(request.headers as Record<string, string>),
        }),
      );
      response.writeHead(raw.status, Object.fromEntries(raw.headers));
      response.end(Buffer.from(await raw.arrayBuffer()));
    });
    injectWebSocket(server);
    const [client, peer] = duplexPair();
    Object.assign(peer, { setTimeout: () => peer, setNoDelay: () => peer });
    t.after(() => {
      unsubscribe();
      desktop.dispose();
      for (const socket of wss.clients) socket.terminate();
      client.destroy();
      peer.destroy();
    });
    const connection = await connectServerRemoteOverDuplex({
      ingressToken,
      createConnection: () => {
        server.emit("connection", peer);
        return client;
      },
      createLocalLlmRelayChannel: desktop.createChannel,
    });
    t.after(() => connection.dispose());
    assert.deepEqual(await catalogReceived.promise, PLAN_CATALOG);
  },
);

test(
  "streams and cancels a request over actual loopback HTTP and /ws/host",
  { timeout: 10_000 },
  async (t) => {
    if (!(await canBindLoopback(t))) return;
    const settings = settingsFixture({ [PROVIDER]: true });
    const upstreamAborted = Promise.withResolvers<void>();
    const payload = Buffer.alloc(LOCAL_LLM_RELAY_CHUNK_BYTES + 1, 9);
    const desktop = createDesktopLocalLlmRelay({
      settings: settings.port,
      fetch: async (_url, init) => {
        assert.deepEqual(Buffer.from(init?.body as Uint8Array), payload);
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("data: first\n\n"));
              init?.signal?.addEventListener(
                "abort",
                () => {
                  controller.error(init.signal?.reason);
                  upstreamAborted.resolve();
                },
                { once: true },
              );
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      },
    });
    const hub = createRemoteLocalLlmRelayHub();
    const attached = Promise.withResolvers<string>();
    const core = await createCoreHttpServer(new ServiceCollection(), {
      ingressToken: "fixture-ingress",
      remoteLocalLlmRelay: {
        ...hub,
        attach(connectionId, channel) {
          const peer = hub.attach(connectionId, channel);
          attached.resolve(connectionId);
          return peer;
        },
      },
    });
    t.after(async () => {
      desktop.dispose();
      await core.close();
    });
    const connection = await connectServerRemote(
      { kind: "server", url: `http://127.0.0.1:${core.port}`, token: "fixture-ingress" },
      {
        createLocalLlmRelayChannel: desktop.createChannel,
      },
    );
    t.after(() => connection.dispose());
    const grant = hub.getCommandGrant(await attached.promise)!;
    const { [LOCAL_LLM_RELAY_ENV_TOKEN]: token } = await hub.getAgentEnv();
    const relayUrl = `http://127.0.0.1:${core.port}${LOCAL_LLM_RELAY_PATH}`;
    const headers = {
      [LOCAL_LLM_RELAY_TOKEN_HEADER]: token!,
      [LOCAL_LLM_RELAY_GRANT_HEADER]: grant,
    };
    const relayPolicy = async () => {
      const response = await fetch(`${relayUrl}/policy?providerId=${PROVIDER}`, { headers });
      assert.equal(response.status, 200);
      return (await response.json()) as { relay: boolean; connected: boolean };
    };
    while (!(await relayPolicy()).connected) await settle();
    const abort = new AbortController();
    const response = await fetch(`${relayUrl}/fetch`, {
      method: "POST",
      headers: {
        ...headers,
        [LOCAL_LLM_RELAY_META_HEADER]: Buffer.from(JSON.stringify(meta())).toString("base64url"),
      },
      body: payload,
      signal: abort.signal,
    });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), "data: first\n\n");
    abort.abort();
    await upstreamAborted.promise;
    await assert.rejects(reader.read());
  },
);
