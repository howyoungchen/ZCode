import {
  Emitter,
  VSBuffer,
  type CancellationToken,
  type Event,
  type IServerChannel,
} from "@zcode/rpc";
import { createHostApiNetworkTransport } from "@zcode/services/node";
import { projectAccessTokenFingerprint, type AppSettings } from "@zcode/shared";
import { CHATGPT_PLAN_API } from "@zcode/shared/chatgpt-plan";
import {
  isChatGptPlanRelayProvider,
  isProviderLocalLlmRelayEnabled,
  LOCAL_LLM_RELAY_CHUNK_BYTES,
  LOCAL_LLM_RELAY_ERROR_HEADER,
  LOCAL_LLM_RELAY_MAX_BODY_BYTES,
  localLlmRelayMessages,
  localLlmRelayRequestMetaSchema,
  type LocalLlmRelayError,
  type LocalLlmRelayRequestMeta,
  type LocalLlmRelayStateSnapshot,
  type LocalLlmRelayStreamEvent,
} from "@zcode/shared/local-llm-relay";
import type {
  DesktopLocalLlmRelay,
  DesktopLocalLlmRelayChannel,
  DesktopLocalLlmRelayOptions,
} from "./contract.js";

const UPLOAD_IDLE_MS = 60_000;
const MAX_PENDING_UPLOADS = 16;
const MAX_PENDING_UPLOAD_BYTES = 2 * LOCAL_LLM_RELAY_MAX_BODY_BYTES;
const NETWORK_KEYS = ["httpProxy", "httpProxyNoProxy", "httpProxyCaCertPath"] as const;
const HOP_BY_HOP_HEADERS = [
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

class RelayError extends Error {
  constructor(readonly code: LocalLlmRelayError["code"]) {
    super(localLlmRelayMessages[code]);
  }
}

function removeHopByHopHeaders(headers: Headers): Headers {
  for (const name of headers.get("connection")?.split(",") ?? []) {
    try {
      if (name.trim()) headers.delete(name.trim());
    } catch {
      // 忽略无效的 Connection token，仍清理固定的逐跳标头。
    }
  }
  for (const name of HOP_BY_HOP_HEADERS) headers.delete(name);
  return headers;
}

interface Upload {
  chunks: VSBuffer[];
  bytes: number;
  expiry: ReturnType<typeof setTimeout>;
}

export function createDesktopLocalLlmRelay(
  options: DesktopLocalLlmRelayOptions,
): DesktopLocalLlmRelay {
  const stateChanged = new Emitter<LocalLlmRelayStateSnapshot>();
  let current: AppSettings | undefined;
  let transport: ReturnType<typeof createHostApiNetworkTransport> | undefined;
  let refreshing: Promise<void> | undefined;
  let settingsValid = false;
  let disposed = false;
  const channels = new Set<DesktopLocalLlmRelayChannel>();

  const getState = (): LocalLlmRelayStateSnapshot => {
    const providers = current?.localLlmRelayProviders ?? {};
    const catalog = options.chatGptPlan?.getCatalog();
    return catalog && isProviderLocalLlmRelayEnabled(catalog.providerId, providers)
      ? { providers, chatGptPlanCatalog: catalog }
      : { providers };
  };

  const refreshSettings = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    const flight = options.settings
      .get()
      .then((settings) => {
        // 活跃窗口和跨窗口通知可以交错，旧读取不能覆盖后来提交的设置。
        if (disposed || refreshing !== flight) return;
        if (current && NETWORK_KEYS.some((key) => settings[key] !== current?.[key])) {
          void transport?.disposeAndWait();
          transport = undefined;
        }
        const changed =
          JSON.stringify(current?.localLlmRelayProviders) !==
          JSON.stringify(settings.localLlmRelayProviders);
        const firstRead = !current;
        current = settings;
        settingsValid = true;
        if (firstRead || changed) stateChanged.fire(getState());
      })
      .catch((error: unknown) => {
        if (refreshing === flight) settingsValid = false;
        throw error;
      })
      .finally(() => {
        if (refreshing === flight) refreshing = undefined;
      });
    refreshing = flight;
    return flight;
  };

  const ensureSettings = async () => {
    if (!refreshing && !settingsValid) await refreshSettings();
    while (refreshing) await refreshing;
    if (disposed || !current) throw new RelayError("unavailable");
    return current;
  };

  const disposeSettingListener = options.settings.onDidUpdate?.(({ keys }) => {
    if (keys.includes("localLlmRelayProviders") || NETWORK_KEYS.some((key) => keys.includes(key))) {
      void refreshSettings().catch(() => {});
    }
  });
  const disposeCatalogListener = options.chatGptPlan?.onDidChange(() => {
    if (current) stateChanged.fire(getState());
  });

  async function requestEndpoint(meta: LocalLlmRelayRequestMeta): Promise<URL> {
    const settings = await ensureSettings();
    if (!isProviderLocalLlmRelayEnabled(meta.providerId, settings.localLlmRelayProviders)) {
      throw new RelayError("disabled");
    }
    const url = new URL(meta.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new RelayError("invalid");
    }
    if (
      isChatGptPlanRelayProvider(meta.providerId) &&
      (url.href !== `${CHATGPT_PLAN_API}/responses` ||
        meta.method !== "POST" ||
        !meta.chatGptPlanInput ||
        !options.chatGptPlan ||
        !meta.modelId)
    )
      throw new RelayError("chatGptPlan");
    return url;
  }

  async function fetchUpstream(
    meta: LocalLlmRelayRequestMeta,
    body: VSBuffer | undefined,
    signal: AbortSignal,
  ): Promise<Response> {
    const url = await requestEndpoint(meta);
    const settings = current!;
    const fetchImpl =
      options.fetch ??
      (transport ??= createHostApiNetworkTransport(async () => ({
        httpProxy: settings.httpProxy,
        noProxy: settings.httpProxyNoProxy,
        caCertPath: settings.httpProxyCaCertPath,
      }))).fetch;
    const headers = removeHopByHopHeaders(new Headers(meta.headers));
    const chatGptPlan = isChatGptPlanRelayProvider(meta.providerId);
    const send = () => {
      signal.throwIfAborted();
      return fetchImpl(url.href, {
        method: meta.method,
        headers,
        body: body?.buffer,
        signal,
        redirect: chatGptPlan ? "manual" : undefined,
      });
    };
    if (!chatGptPlan) return send();

    const authorize = async (fingerprint?: string) => {
      signal.throwIfAborted();
      const token = await options
        .chatGptPlan!.authorize(meta.providerId, meta.modelId!, fingerprint)
        .catch(() => {
          throw new RelayError("chatGptPlan");
        });
      headers.set("authorization", `Bearer ${token}`);
      return token;
    };
    headers.delete("cookie");
    headers.delete("x-api-key");
    headers.delete("x-goog-api-key");
    const token = await authorize();
    const response = await send();
    if (response.status !== 401) return response;
    await response.body?.cancel();
    // 首次 401 尚未向 Core 发布任何帧。指纹与新 token 都留在本机。
    await authorize(await projectAccessTokenFingerprint(token));
    return send();
  }

  function createChannel(): DesktopLocalLlmRelayChannel {
    const uploads = new Map<string, Upload>();
    const active = new Set<AbortController>();
    let uploadBytes = 0;
    let closed = false;

    const removeUpload = (id: string): Upload | undefined => {
      const upload = uploads.get(id);
      if (upload) {
        clearTimeout(upload.expiry);
        uploadBytes -= upload.bytes;
        uploads.delete(id);
      }
      return upload;
    };

    const startStream =
      (argument: unknown): Event<LocalLlmRelayStreamEvent<VSBuffer>> =>
      (listener) => {
        const controller = new AbortController();
        active.add(controller);
        const stream = async () => {
          if (closed || !Array.isArray(argument)) throw new RelayError("invalid");
          const [value, inline] = argument;
          const meta = localLlmRelayRequestMetaSchema.parse(value);
          let body: VSBuffer | undefined;
          if (meta.uploadId) {
            const upload = removeUpload(meta.uploadId);
            if (
              !meta.hasBody ||
              meta.uploadId !== meta.requestId ||
              !upload ||
              inline !== undefined
            ) {
              throw new RelayError("invalid");
            }
            body = VSBuffer.concat(upload.chunks, upload.bytes);
          } else if (meta.hasBody) {
            if (!(inline instanceof VSBuffer) || inline.byteLength > LOCAL_LLM_RELAY_CHUNK_BYTES) {
              throw new RelayError("invalid");
            }
            body = inline;
          } else if (inline !== undefined) {
            throw new RelayError("invalid");
          }

          const response = await fetchUpstream(meta, body, controller.signal);
          controller.signal.throwIfAborted();
          const headers = removeHopByHopHeaders(new Headers(response.headers));
          // fetch 已解压正文。转发原始压缩标头会导致远端再解码一次。
          headers.delete("content-encoding");
          headers.delete("set-cookie");
          headers.delete(LOCAL_LLM_RELAY_ERROR_HEADER);
          listener([
            0,
            {
              status: response.status,
              statusText: response.statusText,
              headers: Object.fromEntries(headers),
            },
          ]);
          if (response.body) {
            const reader = response.body.getReader();
            try {
              while (true) {
                const chunk = await reader.read();
                if (chunk.done) break;
                controller.signal.throwIfAborted();
                for (
                  let offset = 0;
                  offset < chunk.value.byteLength;
                  offset += LOCAL_LLM_RELAY_CHUNK_BYTES
                ) {
                  listener([
                    1,
                    VSBuffer.wrap(
                      chunk.value.subarray(offset, offset + LOCAL_LLM_RELAY_CHUNK_BYTES),
                    ),
                  ]);
                }
              }
            } finally {
              reader.releaseLock();
            }
          }
          listener([2]);
        };
        void Promise.resolve()
          .then(stream)
          .catch((error: unknown) => {
            if (controller.signal.aborted) return;
            const code = error instanceof RelayError ? error.code : "upstream";
            listener([3, { code, message: localLlmRelayMessages[code] }]);
          })
          .finally(() => {
            active.delete(controller);
          });
        return { dispose: () => controller.abort() };
      };

    const channel: IServerChannel = {
      async call<T>(
        _context: string,
        command: string,
        value: unknown,
        token?: CancellationToken,
      ): Promise<T> {
        if (closed) throw new RelayError("disconnected");
        switch (command) {
          case "getState":
            await ensureSettings();
            return getState() as T;
          case "uploadBegin": {
            const meta = localLlmRelayRequestMetaSchema.parse(value);
            await requestEndpoint(meta);
            // uploadAbort 可能在异步设置读取完成前到达。取消后不能再登记已撤销的上传。
            if (closed || token?.isCancellationRequested) throw new RelayError("disconnected");
            if (
              !meta.hasBody ||
              meta.uploadId !== meta.requestId ||
              uploads.has(meta.requestId) ||
              uploads.size >= MAX_PENDING_UPLOADS
            )
              throw new RelayError("invalid");
            const expiry = setTimeout(() => removeUpload(meta.requestId), UPLOAD_IDLE_MS);
            expiry.unref();
            uploads.set(meta.requestId, { chunks: [], bytes: 0, expiry });
            break;
          }
          case "uploadChunk": {
            if (
              !Array.isArray(value) ||
              typeof value[0] !== "string" ||
              !(value[1] instanceof VSBuffer)
            ) {
              throw new RelayError("invalid");
            }
            const [id, chunk] = value as [string, VSBuffer];
            const upload = uploads.get(id);
            if (
              !upload ||
              chunk.byteLength > LOCAL_LLM_RELAY_CHUNK_BYTES ||
              chunk.byteLength === 0
            ) {
              throw new RelayError("invalid");
            }
            if (
              upload.bytes + chunk.byteLength > LOCAL_LLM_RELAY_MAX_BODY_BYTES ||
              uploadBytes + chunk.byteLength > MAX_PENDING_UPLOAD_BYTES
            ) {
              removeUpload(id);
              throw new RelayError("bodyTooLarge");
            }
            upload.chunks.push(chunk);
            upload.bytes += chunk.byteLength;
            uploadBytes += chunk.byteLength;
            upload.expiry.refresh();
            break;
          }
          case "uploadAbort":
            if (typeof value === "string") removeUpload(value);
            break;
          default:
            throw new RelayError("invalid");
        }
        return undefined as T;
      },
      listen<T>(_context: string, event: string, value: unknown): Event<T> {
        if (event === "onDidChangeState") return stateChanged.event as Event<T>;
        if (event === "streamRequest") return startStream(value) as Event<T>;
        throw new RelayError("invalid");
      },
    };
    const peer = {
      channel,
      dispose() {
        closed = true;
        for (const id of uploads.keys()) removeUpload(id);
        for (const controller of active) controller.abort();
        active.clear();
        channels.delete(peer);
      },
    };
    channels.add(peer);
    return peer;
  }

  return {
    createChannel,
    refreshSettings,
    dispose() {
      disposed = true;
      for (const channel of channels) channel.dispose();
      disposeSettingListener?.();
      disposeCatalogListener?.();
      stateChanged.dispose();
      transport?.dispose();
    },
  };
}
