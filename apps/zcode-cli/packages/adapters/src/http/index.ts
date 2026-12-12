// ============================================================
// Node HTTP Client Adapter
// ============================================================

import { isIP } from "node:net";
import { checkServerIdentity } from "node:tls";
import http from "node:http";
import https from "node:https";
import { ProxyAgent } from "proxy-agent";
import {
  createHttpClientError,
  isHttpClientPortError,
  type HttpClientEgressInfo,
  type HttpClientPort,
  type HttpClientRequest,
  type HttpClientResponse,
  type HttpClientRunOptions,
} from "@zcode/contracts";
import {
  loadTlsCaCertificates,
  resolveProxyForRequest,
  resolveWebFetchProxyForRequest,
} from "../network/http-config.js";
import {
  createPublicEgressLookup,
  createProxyDnsLookup,
  defaultPublicDnsLookup,
  resolvePublicEgressAddresses,
  type DnsLookup,
  type DnsLookupAddress,
} from "./public-egress-policy.js";
import { readIncomingResponse } from "../network/incoming-response.js";
import { readResponseBody, type ResponseLike } from "./response-body.js";

const TRACE_HEADER = "x-zcode-trace-id";
const DEFAULT_TIMEOUT_MS = 180_000;
const DEFAULT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

export interface NodeHttpClientAdapterOptions {
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  maxResponseBytes?: number;
  proxyUrl?: string;
  noProxy?: string;
  caCertFile?: string;
  dnsLookup?: DnsLookup;
  capturedUserProxyEnvFallback?: boolean;
}

export class NodeHttpClientAdapter implements HttpClientPort {
  private tlsCaCertificates: Buffer | undefined;
  private tlsCaLoaded = false;

  constructor(
    private readonly options: NodeHttpClientAdapterOptions = {},
    private readonly webFetch = false,
  ) {}

  async request(
    request: HttpClientRequest,
    options: HttpClientRunOptions = {},
  ): Promise<HttpClientResponse> {
    const startedAt = Date.now();
    const url = normalizeUrl(request.url);
    const timeoutMs = request.timeoutMs ?? this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const maxResponseBytes =
      request.maxResponseBytes ?? this.options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    const publicEgress = request.egressPolicy === "public";
    // 捕获的 shell 代理由外部决定 DNS。公网请求只采纳显式网络设置，不沿用该回退。
    const proxyResolver =
      this.options.capturedUserProxyEnvFallback && !publicEgress
        ? resolveWebFetchProxyForRequest
        : resolveProxyForRequest;
    const proxy = proxyResolver(url, {
      env: this.options.env,
      httpProxy: this.options.proxyUrl,
      noProxy: this.options.noProxy,
    });
    const tlsCaCertificates = this.resolveTlsCaCertificates();
    const egress = buildEgressInfo(proxy, tlsCaCertificates);
    const abortController = new AbortController();
    const abortState = linkAbortSignals(options.signal, abortController);
    let timeout: ReturnType<typeof setTimeout> | undefined;

    if (timeoutMs > 0) {
      timeout = setTimeout(() => {
        abortState.timedOut = true;
        abortController.abort(new Error(`HTTP request timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    }

    try {
      let publicAddresses: DnsLookupAddress[] | undefined;
      if (publicEgress) {
        const proxyUrl = proxy.proxyUrl;
        if (
          this.webFetch &&
          !proxyUrl &&
          !proxy.noProxyMatched &&
          (this.options.proxyUrl?.trim() || this.options.env?.ZCODE_HTTP_PROXY?.trim())
        ) {
          throw new Error("Invalid WebFetch proxy configuration");
        }
        assertPublicEgressProxyBoundary(url, proxyUrl, this.webFetch);
        const lookup =
          this.options.dnsLookup ??
          (proxyUrl
            ? createProxyDnsLookup(async (resolver) => {
                const signal = abortController.signal;
                const response = await fetchHttpResponse(
                  resolver,
                  { url: resolver.href },
                  signal,
                  proxyUrl,
                  tlsCaCertificates,
                  undefined,
                );
                if (response.status !== 200) {
                  await response.body?.cancel();
                  throw new Error("WebFetch DNS request failed");
                }
                return readResponseBody(response, 65536, signal, url.href);
              })
            : defaultPublicDnsLookup());
        publicAddresses = await resolvePublicEgressAddresses(url, lookup, {
          signal: abortController.signal,
        });
      }
      const response = await fetchHttpResponse(
        url,
        request,
        abortController.signal,
        proxy.proxyUrl,
        tlsCaCertificates,
        publicAddresses,
      );
      const responseUrl = response.url || url.toString();
      const body = await readResponseBody(
        response,
        maxResponseBytes,
        abortController.signal,
        responseUrl,
      );

      return {
        url: responseUrl,
        status: response.status,
        statusText: response.statusText,
        headers: headersToRecord(response.headers),
        body,
        bytes: body.byteLength,
        durationMs: Math.max(0, Date.now() - startedAt),
        egress,
      };
    } catch (error) {
      const failure = toHttpClientError(error, {
        cancelled: abortController.signal.aborted && !abortState.timedOut,
        proxied: Boolean(proxy.proxyUrl),
        timedOut: abortState.timedOut,
        url: url.toString(),
      });
      // 并发查询任一失败时终止另一条代理连接。
      if (publicEgress && proxy.proxyUrl) abortController.abort();
      throw failure;
    } finally {
      if (timeout) clearTimeout(timeout);
      abortState.unlink();
    }
  }

  private resolveTlsCaCertificates(): Buffer | undefined {
    if (!this.tlsCaLoaded) {
      this.tlsCaCertificates = loadTlsCaCertificates({
        caCertFile: this.options.caCertFile,
        env: this.options.env,
      });
      this.tlsCaLoaded = true;
    }
    return this.tlsCaCertificates;
  }
}

export function createNodeHttpClientAdapter(
  options: NodeHttpClientAdapterOptions = {},
): HttpClientPort {
  return new NodeHttpClientAdapter(options);
}

export function createNodeWebFetchHttpClientAdapter(
  options: NodeHttpClientAdapterOptions = {},
): HttpClientPort {
  return new NodeHttpClientAdapter(
    {
      ...options,
      capturedUserProxyEnvFallback: true,
    },
    true,
  );
}

function fetchHttpResponse(
  url: URL,
  request: HttpClientRequest,
  signal: AbortSignal,
  proxyUrl: string | undefined,
  tlsCaCertificates: Buffer | undefined,
  publicAddresses: DnsLookupAddress[] | undefined,
): Promise<ResponseLike & { statusText: string; url?: string }> {
  const useCustomTlsAgent = url.protocol === "https:" && tlsCaCertificates !== undefined;
  if (!proxyUrl && !useCustomTlsAgent && !publicAddresses) {
    return fetch(url.toString(), {
      body: request.body ? Buffer.from(request.body) : undefined,
      method: request.method ?? "GET",
      headers: buildHeaders(request),
      redirect: request.redirect ?? "manual",
      signal,
    });
  }

  const headers = buildHeaders(request);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  // CONNECT 必须固定到已经校验的 IP，不能让代理再次解析目标域名。TLS 和 Host 仍绑定原站。
  const pinned = proxyUrl && publicAddresses ? publicAddresses[0]!.address : undefined;
  if (pinned) headers.set("host", url.host);
  const transport = url.protocol === "https:" ? https : http;
  const agent = createRequestAgent(url, proxyUrl, tlsCaCertificates, signal);
  const lookup = publicAddresses
    ? createPublicEgressLookup(url.toString(), publicAddresses)
    : undefined;

  return new Promise((resolve, reject) => {
    const requestOptions: https.RequestOptions = {
      // 公网请求不能复用普通请求的连接，否则会跳过本次地址校验。
      agent: agent ?? (publicAddresses ? false : undefined),
      headers: headersToOutgoing(headers),
      hostname: pinned ?? hostname,
      ...(proxyUrl && useCustomTlsAgent ? { ca: tlsCaCertificates } : {}),
      ...(pinned
        ? {
            servername: isIP(hostname) ? "" : hostname,
            checkServerIdentity: (_host, cert) => checkServerIdentity(hostname, cert),
          }
        : {}),
      method: request.method ?? "GET",
      path: `${url.pathname}${url.search}`,
      port: url.port || undefined,
      protocol: url.protocol,
      signal,
    };
    const clientRequest = transport.request(
      {
        ...requestOptions,
        lookup: proxyUrl ? undefined : lookup,
      },
      (message) => {
        // 不包成 `Response`：它表示不了 999 之类的状态码，而这里只要状态、头与正文（与原生 fetch 一样原样带回）。
        // 回调里抛出的东西没人接得住、会打死整个 agent 进程，所以一律转成这一次请求的 reject。
        try {
          resolve(readIncomingResponse(message));
        } catch (error) {
          message.destroy();
          reject(error);
        }
      },
    );

    if (pinned) {
      clientRequest.once("proxyConnect", ({ statusCode }: { statusCode: number }) => {
        if (statusCode !== 200) clientRequest.destroy(new Error("WebFetch proxy CONNECT failed"));
      });
    }
    clientRequest.once("error", reject);
    clientRequest.end(request.body ? Buffer.from(request.body) : undefined);
  });
}

function normalizeUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch (error) {
    throw createHttpClientError({
      code: "invalid_url",
      url: value,
      message: `Invalid URL: ${value}`,
      cause: error,
    });
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw createHttpClientError({
      code: "unsupported_protocol",
      url: value,
      message: `Unsupported URL protocol for HTTP request: ${url.protocol}`,
    });
  }

  return url;
}

function createRequestAgent(
  url: URL,
  proxyUrl: string | undefined,
  tlsCaCertificates: Buffer | undefined,
  signal: AbortSignal,
): http.Agent | undefined {
  if (proxyUrl) {
    return new ProxyAgent({
      ca: tlsCaCertificates,
      // CONNECT 返回前 ClientRequest.destroy 不持有 socket；让取消同时关闭代理连接。
      signal,
      getProxyForUrl: () => proxyUrl,
      httpsAgent: tlsCaCertificates ? new https.Agent({ ca: tlsCaCertificates }) : undefined,
    }) as unknown as http.Agent;
  }

  if (url.protocol === "https:" && tlsCaCertificates) {
    return new https.Agent({ ca: tlsCaCertificates });
  }

  return undefined;
}

function assertPublicEgressProxyBoundary(
  url: URL,
  proxyUrl: string | undefined,
  webFetch: boolean,
): void {
  if (!proxyUrl) return;
  if (
    webFetch &&
    url.protocol === "https:" &&
    ["http:", "https:"].includes(new URL(proxyUrl).protocol)
  )
    return;
  // 普通代理会在代理侧解析目标域名，本地 DNS 校验无法证明最终 IP 仍是公网地址。
  throw createHttpClientError({
    code: "egress_blocked",
    url: url.toString(),
    message:
      "HTTP public egress cannot use a proxy because proxy-side DNS resolution cannot be verified",
  });
}

function buildEgressInfo(
  proxy: ReturnType<typeof resolveProxyForRequest>,
  tlsCaCertificates: Buffer | undefined,
): HttpClientEgressInfo {
  return {
    customCa: tlsCaCertificates !== undefined,
    noProxyMatched: proxy.noProxyMatched || undefined,
    proxied: proxy.proxyUrl !== undefined,
    proxyHost: proxy.proxyUrl ? safeProxyHost(proxy.proxyUrl) : undefined,
    proxySource: proxy.proxySource,
  };
}

function safeProxyHost(proxyUrl: string): string | undefined {
  try {
    const url = new URL(proxyUrl);
    return url.port ? `${url.hostname}:${url.port}` : url.hostname;
  } catch {
    return undefined;
  }
}

function buildHeaders(request: HttpClientRequest): Headers {
  const headers = new Headers(request.headers);
  if (request.trace?.traceId && !headers.has(TRACE_HEADER)) {
    headers.set(TRACE_HEADER, request.trace.traceId);
  }
  return headers;
}

function headersToOutgoing(headers: Headers): http.OutgoingHttpHeaders {
  const outgoing: http.OutgoingHttpHeaders = {};
  headers.forEach((value, key) => {
    outgoing[key] = value;
  });
  return outgoing;
}

function headersToRecord(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  headers.forEach((value, key) => {
    result[key.toLowerCase()] = value;
  });
  return result;
}

function linkAbortSignals(
  parent: AbortSignal | undefined,
  controller: AbortController,
): { timedOut: boolean; unlink: () => void } {
  const state: { timedOut: boolean; unlink: () => void } = {
    timedOut: false,
    unlink: () => undefined,
  };

  if (!parent) return state;

  if (parent.aborted) {
    controller.abort(parent.reason);
    return state;
  }

  const onAbort = () => controller.abort(parent.reason);
  parent.addEventListener("abort", onAbort, { once: true });
  state.unlink = () => parent.removeEventListener("abort", onAbort);
  return state;
}

function toHttpClientError(
  error: unknown,
  context: { cancelled: boolean; proxied: boolean; timedOut: boolean; url: string },
): Error {
  if (isHttpClientPortError(error)) {
    return error;
  }

  if (context.timedOut) {
    return createHttpClientError({
      code: "timeout",
      url: context.url,
      message: error instanceof Error ? error.message : "HTTP request timed out",
      cause: error,
    });
  }

  if (context.cancelled) {
    return createHttpClientError({
      code: "cancelled",
      url: context.url,
      message: error instanceof Error ? error.message : "HTTP request was cancelled",
      cause: error,
    });
  }

  if (error instanceof DOMException && error.name === "AbortError") {
    return createHttpClientError({
      code: "cancelled",
      url: context.url,
      message: "HTTP request was cancelled",
      cause: error,
    });
  }

  return createHttpClientError({
    code: context.proxied ? "proxy_error" : "network_error",
    url: context.url,
    message: error instanceof Error ? error.message : "HTTP request failed",
    cause: error,
  });
}
