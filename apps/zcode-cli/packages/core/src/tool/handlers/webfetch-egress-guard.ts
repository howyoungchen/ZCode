import {
  getIpAddressVersion,
  getPublicEgressIpBlockReason,
  normalizeIpAddressLiteral,
} from "@zcode/contracts";
import { webFetchError } from "./webfetch-errors.js";

export function assertWebFetchLiteralEgress(url: URL): void {
  const hostname = normalizeIpAddressLiteral(url.hostname);
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw webFetchError("EgressBlocked", "WebFetch cannot access private or local hostnames", {
      hostname,
      url: url.toString(),
    });
  }

  // IP 字面量与 adapter 的 DNS 结果使用相同规则。
  if (getIpAddressVersion(hostname) === 0 || !getPublicEgressIpBlockReason(hostname)) return;
  throw webFetchError("EgressBlocked", "WebFetch cannot access private or local IP addresses", {
    address: hostname,
    hostname,
    url: url.toString(),
  });
}
