import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  CancellationTokenSource,
  Emitter,
  VSBuffer,
  type IChannel,
  type IDisposable,
} from "@zcode/rpc";
import type { ChatGptPlanCatalog } from "@zcode/shared/chatgpt-plan";
import {
  isChatGptPlanRelayProvider,
  isProviderLocalLlmRelayEnabled,
  LOCAL_LLM_RELAY_CHUNK_BYTES,
  LOCAL_LLM_RELAY_ENV_TOKEN,
  LOCAL_LLM_RELAY_ENV_URL,
  LOCAL_LLM_RELAY_ERROR_HEADER,
  LOCAL_LLM_RELAY_GRANT_HEADER,
  LOCAL_LLM_RELAY_MAX_BODY_BYTES,
  LOCAL_LLM_RELAY_META_HEADER,
  LOCAL_LLM_RELAY_PATH,
  LOCAL_LLM_RELAY_TOKEN_HEADER,
  localLlmRelayErrorSchema,
  localLlmRelayGrantSchema,
  localLlmRelayMessages,
  localLlmRelayProviderIdSchema,
  localLlmRelayRequestMetaSchema,
  localLlmRelayResponseHeadersSchema,
  localLlmRelayStateSnapshotSchema,
  type LocalLlmRelayError,
  type LocalLlmRelayPolicy,
  type LocalLlmRelayRequestMeta,
  type LocalLlmRelayStateSnapshot,
  type LocalLlmRelayStreamEvent,
} from "@zcode/shared/local-llm-relay";
import type { RemoteLocalLlmRelayHub } from "./contract.js";

interface Peer {
  channel: IChannel;
  grant: string;
  lifetime: AbortController;
  state?: LocalLlmRelayStateSnapshot;
}

type RelayErrorCode = LocalLlmRelayError["code"];

class RelayError extends Error {
  constructor(readonly code: RelayErrorCode) {
    super(localLlmRelayMessages[code]);
  }
}

function errorResponse(code: RelayErrorCode, status = 502): Response {
  return Response.json(
    { code, message: localLlmRelayMessages[code] },
    {
      status,
      headers: { [LOCAL_LLM_RELAY_ERROR_HEADER]: "1", "cache-control": "no-store" },
    },
  );
}

function parseRequestMeta(request: Request): LocalLlmRelayRequestMeta {
  const encoded = request.headers.get(LOCAL_LLM_RELAY_META_HEADER);
  try {
    if (!encoded) throw new RelayError("invalid");
    const meta = localLlmRelayRequestMetaSchema.parse(
      JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")),
    );
    if (meta.uploadId !== undefined) throw new RelayError("invalid");
    return meta;
  } catch {
    throw new RelayError("invalid");
  }
}

export function createRemoteLocalLlmRelayHub(): RemoteLocalLlmRelayHub {
  const token = randomBytes(32).toString("hex");
  const expectedToken = Buffer.from(token);
  const agentEnv = Promise.withResolvers<Readonly<Record<string, string>>>();
  const peersByConnection = new Map<string, Peer>();
  const peersByGrant = new Map<string, Peer>();
  const retiredOptIns = new Set<string>();
  const onDidChangeCatalog = new Emitter<void>();
  let lastProviders: Record<string, boolean> = {};
  let catalog: ChatGptPlanCatalog | undefined;

  const publishCatalog = () => {
    let next: ChatGptPlanCatalog | undefined;
    for (const peer of peersByConnection.values()) {
      const candidate = peer.state?.chatGptPlanCatalog;
      if (
        candidate &&
        isProviderLocalLlmRelayEnabled(candidate.providerId, peer.state?.providers)
      ) {
        next = candidate;
      }
    }
    if (next?.revision === catalog?.revision) return;
    catalog = next;
    onDidChangeCatalog.fire();
  };

  function authenticated(request: Request): boolean {
    const supplied = Buffer.from(request.headers.get(LOCAL_LLM_RELAY_TOKEN_HEADER) ?? "");
    return supplied.length === expectedToken.length && timingSafeEqual(supplied, expectedToken);
  }

  function policy(providerId: string, grant: string | null): LocalLlmRelayPolicy {
    const peer = grant ? peersByGrant.get(grant) : undefined;
    if (peer) {
      return peer.state
        ? {
            relay: isProviderLocalLlmRelayEnabled(providerId, peer.state.providers),
            connected: true,
          }
        : { relay: true, connected: false };
    }
    // 断连的输入仍可请求策略。保留它曾开启的供应商，防止另一台桌面的关闭快照使旧输入直连。
    const retiredGrant = localLlmRelayGrantSchema.safeParse(grant).success;
    return {
      relay:
        isProviderLocalLlmRelayEnabled(providerId, lastProviders) ||
        (retiredGrant && retiredOptIns.has(providerId)) ||
        [...peersByConnection.values()].some(
          (item) => !item.state || isProviderLocalLlmRelayEnabled(providerId, item.state.providers),
        ),
      connected: false,
    };
  }

  return {
    attach(connectionId, channel) {
      const peer: Peer = {
        channel,
        grant: randomBytes(32).toString("hex"),
        lifetime: new AbortController(),
      };
      peersByConnection.set(connectionId, peer);
      peersByGrant.set(peer.grant, peer);
      let eventReceived = false;
      const accept = (value: unknown) => {
        if (peer.lifetime.signal.aborted) return;
        const parsed = localLlmRelayStateSnapshotSchema.safeParse(value);
        if (!parsed.success) return;
        peer.state = parsed.data;
        lastProviders = parsed.data.providers;
        publishCatalog();
      };
      const subscription = channel.listen<unknown>("onDidChangeState")((value) => {
        eventReceived = true;
        accept(value);
      });
      void channel.call<unknown>("getState").then(
        (state) => {
          if (!eventReceived) accept(state);
        },
        () => {},
      );
      return {
        dispose() {
          if (peer.lifetime.signal.aborted) return;
          peer.lifetime.abort();
          subscription.dispose();
          peersByGrant.delete(peer.grant);
          if (peersByConnection.get(connectionId) === peer) peersByConnection.delete(connectionId);
          for (const [id, enabled] of Object.entries(peer.state?.providers ?? {})) {
            if (enabled) retiredOptIns.add(id);
          }
          publishCatalog();
        },
      };
    },
    getCommandGrant: (connectionId) => peersByConnection.get(connectionId)?.grant,
    isChatGptPlanActive(grant, providerId) {
      const state = peersByGrant.get(grant)?.state;
      const found = state?.chatGptPlanCatalog;
      return (
        !!found &&
        (providerId === undefined || found.providerId === providerId) &&
        isProviderLocalLlmRelayEnabled(found.providerId, state.providers)
      );
    },
    getCatalog: () => catalog,
    onDidChange: (listener) => {
      const subscription = onDidChangeCatalog.event(listener);
      return () => subscription.dispose();
    },
    setLoopbackPort(port) {
      agentEnv.resolve({
        [LOCAL_LLM_RELAY_ENV_URL]: `http://127.0.0.1:${port}${LOCAL_LLM_RELAY_PATH}`,
        [LOCAL_LLM_RELAY_ENV_TOKEN]: token,
      });
    },
    getAgentEnv: () => agentEnv.promise,
    handlePolicyRequest(request) {
      if (!authenticated(request)) return errorResponse("untrusted", 401);
      const parsed = localLlmRelayProviderIdSchema.safeParse(
        new URL(request.url).searchParams.get("providerId"),
      );
      if (!parsed.success) return errorResponse("invalid", 400);
      return Response.json(policy(parsed.data, request.headers.get(LOCAL_LLM_RELAY_GRANT_HEADER)), {
        headers: { "cache-control": "no-store" },
      });
    },
    async handleFetchRequest(request) {
      if (!authenticated(request)) return errorResponse("untrusted", 401);
      const grant = request.headers.get(LOCAL_LLM_RELAY_GRANT_HEADER);
      if (!grant) return errorResponse("untrusted", 403);
      const peer = peersByGrant.get(grant);
      if (!peer?.state) return errorResponse("disconnected");

      try {
        const meta = parseRequestMeta(request);
        if (!isProviderLocalLlmRelayEnabled(meta.providerId, peer.state.providers)) {
          return errorResponse("disabled");
        }
        if (
          isChatGptPlanRelayProvider(meta.providerId) &&
          (!meta.chatGptPlanInput || peer.state.chatGptPlanCatalog?.providerId !== meta.providerId)
        )
          return errorResponse("chatGptPlan");
        return await relayHttpRequest(peer, request, meta);
      } catch (error) {
        if (peer.lifetime.signal.aborted) return errorResponse("disconnected");
        if (error instanceof RelayError)
          return errorResponse(error.code, error.code === "bodyTooLarge" ? 413 : 502);
        const parsed = localLlmRelayErrorSchema.safeParse({
          code: (error as Partial<LocalLlmRelayError> | undefined)?.code,
          message: (error as Partial<LocalLlmRelayError> | undefined)?.message,
        });
        return errorResponse(parsed.success ? parsed.data.code : "unavailable");
      }
    },
  };
}

async function relayHttpRequest(
  peer: Peer,
  request: Request,
  meta: LocalLlmRelayRequestMeta,
): Promise<Response> {
  const signal = AbortSignal.any([request.signal, peer.lifetime.signal]);
  const cancellation = new CancellationTokenSource();
  let uploadId: string | undefined;
  const abortUpload = () => {
    if (uploadId && !peer.lifetime.signal.aborted) {
      void peer.channel.call("uploadAbort", uploadId).catch(() => {});
    }
    uploadId = undefined;
  };
  const cancelCalls = () => cancellation.cancel();
  signal.addEventListener("abort", cancelCalls, { once: true });
  try {
    signal.throwIfAborted();
    const inline = !meta.hasBody
      ? undefined
      : await uploadBody(
          request,
          async (chunk) => {
            if (!uploadId) {
              uploadId = meta.requestId;
              await peer.channel.call("uploadBegin", { ...meta, uploadId }, cancellation.token);
            }
            await peer.channel.call("uploadChunk", [uploadId, chunk], cancellation.token);
          },
          signal,
        );
    signal.throwIfAborted();
    return await readResponse(peer.channel, { ...meta, uploadId }, inline, signal, abortUpload);
  } catch (error) {
    abortUpload();
    throw error;
  } finally {
    signal.removeEventListener("abort", cancelCalls);
    cancellation.dispose();
  }
}

async function uploadBody(
  request: Request,
  upload: (chunk: VSBuffer) => Promise<void>,
  signal: AbortSignal,
): Promise<VSBuffer | undefined> {
  const reader = request.body?.getReader();
  if (!reader) throw new RelayError("invalid");
  let bytes = 0;
  let sent = false;
  let frame = VSBuffer.alloc(LOCAL_LLM_RELAY_CHUNK_BYTES);
  let filled = 0;
  let done = false;
  const cancelRead = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancelRead, { once: true });
  try {
    while (!done) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      done = chunk.done;
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > LOCAL_LLM_RELAY_MAX_BODY_BYTES) throw new RelayError("bodyTooLarge");
      for (let offset = 0; offset < chunk.value.byteLength; ) {
        if (filled === LOCAL_LLM_RELAY_CHUNK_BYTES) {
          // 保留第一个满帧，直到知道还有正文。每次等待 RPC 回执给同一 WS 上的其它流让出发送机会。
          await upload(frame);
          sent = true;
          frame = VSBuffer.alloc(LOCAL_LLM_RELAY_CHUNK_BYTES);
          filled = 0;
        }
        const end = Math.min(chunk.value.byteLength, offset + LOCAL_LLM_RELAY_CHUNK_BYTES - filled);
        frame.buffer.set(chunk.value.subarray(offset, end), filled);
        filled += end - offset;
        offset = end;
      }
    }
    const tail = frame.slice(0, filled);
    if (!sent) return tail;
    if (filled) await upload(tail);
    return undefined;
  } finally {
    signal.removeEventListener("abort", cancelRead);
    if (!done) cancelRead();
    reader.releaseLock();
  }
}

function readResponse(
  channel: IChannel,
  meta: LocalLlmRelayRequestMeta,
  inline: VSBuffer | undefined,
  signal: AbortSignal,
  abortUpload: () => void,
): Promise<Response> {
  const ready = Promise.withResolvers<Response>();
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let subscription: IDisposable | undefined;
  let receivedHeaders = false;
  let finished = false;
  const stop = () => {
    finished = true;
    signal.removeEventListener("abort", abort);
    subscription?.dispose();
    // 收到响应头时 Host 已取走上传，只需结束本次事件订阅。
    if (!receivedHeaders) abortUpload();
  };
  const fail = (error: Error) => {
    if (finished) return;
    if (receivedHeaders) controller.error(error);
    else ready.reject(error);
    stop();
  };
  const abort = () => fail(new RelayError("disconnected"));
  const body = new ReadableStream<Uint8Array>({
    start: (target) => {
      controller = target;
    },
    cancel: stop,
  });

  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    subscription = channel.listen<LocalLlmRelayStreamEvent<VSBuffer>>("streamRequest", [
      meta,
      inline,
    ])((event) => {
      if (finished) return;
      try {
        switch (event[0]) {
          case 0: {
            const headers = localLlmRelayResponseHeadersSchema.parse(event[1]);
            if (receivedHeaders) throw new RelayError("invalid");
            const emptyBody = meta.method === "HEAD" || [204, 205, 304].includes(headers.status);
            const response = new Response(emptyBody ? null : body, headers);
            receivedHeaders = true;
            ready.resolve(response);
            break;
          }
          case 1:
            if (!receivedHeaders || !(event[1] instanceof VSBuffer))
              throw new RelayError("invalid");
            controller.enqueue(event[1].buffer);
            break;
          case 2:
            if (!receivedHeaders) throw new RelayError("invalid");
            controller.close();
            stop();
            break;
          case 3:
            fail(new RelayError(localLlmRelayErrorSchema.parse(event[1]).code));
            break;
          default:
            throw new RelayError("invalid");
        }
      } catch {
        fail(new RelayError("invalid"));
      }
    });
    if (finished) subscription?.dispose();
  } catch {
    fail(new RelayError("disconnected"));
  }
  return ready.promise;
}
