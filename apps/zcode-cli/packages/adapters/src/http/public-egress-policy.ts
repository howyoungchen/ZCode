import type { LookupOptions } from "node:dns";
import { lookup as defaultDnsLookup } from "node:dns/promises";
import {
  createHttpClientError,
  getIpAddressVersion,
  getPublicEgressIpBlockReason,
  normalizeIpAddressLiteral,
} from "@zcode/contracts";

export type DnsLookupAddress = { address: string; family: number };
export type DnsLookup = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<DnsLookupAddress[]>;

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | DnsLookupAddress[],
  family?: number,
) => void;

interface PublicEgressLookupOptions {
  signal?: AbortSignal;
}

export function defaultPublicDnsLookup(): DnsLookup {
  return defaultDnsLookup;
}

export function createPublicEgressLookup(
  url: string,
  addresses: DnsLookupAddress[],
): {
  (hostname: string, callback: LookupCallback): void;
  (hostname: string, options: LookupOptions | number, callback: LookupCallback): void;
} {
  return (
    _hostname,
    options: LookupOptions | number | LookupCallback,
    callback?: LookupCallback,
  ) => {
    const done = typeof options === "function" ? options : callback;
    if (!done) return;
    const requestedFamily = typeof options === "object" ? options.family : options;
    const family =
      requestedFamily === "IPv4" ? 4 : requestedFamily === "IPv6" ? 6 : requestedFamily;
    // 只交付已校验的同一批地址，避免第二次解析更换真正的连接目标。
    const eligible =
      family === 4 || family === 6
        ? addresses.filter((record) => record.family === family)
        : addresses;
    const first = eligible[0];
    if (!first) {
      done(
        createEgressBlockedError(url, "HTTP public egress DNS lookup returned no addresses"),
        "",
        0,
      );
    } else if (typeof options === "object" && options.all === true) {
      done(null, eligible);
    } else {
      done(null, first.address, first.family);
    }
  };
}
export async function resolvePublicEgressAddresses(
  url: URL,
  dnsLookup: DnsLookup,
  options: PublicEgressLookupOptions = {},
): Promise<DnsLookupAddress[]> {
  const hostname = normalizeIpAddressLiteral(url.hostname);
  if (hostname.length === 0) {
    throw createEgressBlockedError(url.toString(), "HTTP public egress requires a hostname");
  }

  const hostReason = getBlockedHostnameReason(hostname);
  if (hostReason) {
    throw createEgressBlockedError(url.toString(), hostReason);
  }

  const ipVersion = getIpAddressVersion(hostname);
  const addresses =
    ipVersion === 0
      ? await lookupDnsAddresses(hostname, dnsLookup, options.signal)
      : [{ address: hostname, family: ipVersion }];

  if (addresses.length === 0) {
    throw createEgressBlockedError(
      url.toString(),
      `HTTP public egress DNS lookup returned no addresses for ${hostname}`,
    );
  }

  for (const address of addresses) {
    const blockedAddress = getPublicEgressIpBlockReason(address.address);
    if (blockedAddress) {
      throw createEgressBlockedError(
        url.toString(),
        `HTTP public egress blocked ${hostname} because it resolved to a non-public address`,
      );
    }
  }

  return addresses;
}

function getBlockedHostnameReason(hostname: string): string | undefined {
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    return `HTTP public egress blocked local hostname ${hostname}`;
  }

  if (getIpAddressVersion(hostname) === 0 && hostname.split(".").length < 2) {
    return "HTTP public egress requires a public hostname";
  }

  return undefined;
}

function lookupDnsAddresses(
  hostname: string,
  dnsLookup: DnsLookup,
  signal: AbortSignal | undefined,
): Promise<DnsLookupAddress[]> {
  throwIfAborted(signal);
  const lookup = dnsLookup(hostname, { all: true, verbatim: true });
  if (!signal) return lookup;
  throwIfAborted(signal);

  // public egress 的 DNS 预检在真正建连前执行，也必须继承同一个请求超时/取消边界。
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    lookup.then(
      (addresses) => {
        signal.removeEventListener("abort", onAbort);
        resolve(addresses);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw abortReason(signal);
  }
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error("HTTP request was cancelled");
}

function createEgressBlockedError(url: string, message: string): Error {
  return createHttpClientError({
    code: "egress_blocked",
    url,
    message,
  });
}
