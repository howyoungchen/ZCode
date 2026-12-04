import { BlockList, isIP } from "node:net";

export type IpAddressVersion = 0 | 4 | 6;

export interface PublicEgressIpBlockReason {
  reason: string;
  version: IpAddressVersion;
}

interface BlockedIpRange {
  address: string;
  family: "ipv4" | "ipv6";
  prefix: number;
  reason: string;
}

const BLOCKED_IP_RANGES: BlockedIpRange[] = [
  { address: "0.0.0.0", family: "ipv4", prefix: 8, reason: "unspecified IPv4 address" },
  { address: "10.0.0.0", family: "ipv4", prefix: 8, reason: "private IPv4 address" },
  { address: "127.0.0.0", family: "ipv4", prefix: 8, reason: "loopback IPv4 address" },
  {
    address: "100.64.0.0",
    family: "ipv4",
    prefix: 10,
    reason: "carrier-grade NAT IPv4 address",
  },
  { address: "169.254.0.0", family: "ipv4", prefix: 16, reason: "link-local IPv4 address" },
  { address: "172.16.0.0", family: "ipv4", prefix: 12, reason: "private IPv4 address" },
  { address: "192.168.0.0", family: "ipv4", prefix: 16, reason: "private IPv4 address" },
  {
    address: "192.0.0.0",
    family: "ipv4",
    prefix: 24,
    reason: "IETF protocol assignment IPv4 address",
  },
  { address: "198.18.0.0", family: "ipv4", prefix: 15, reason: "benchmark IPv4 address" },
  { address: "192.0.2.0", family: "ipv4", prefix: 24, reason: "documentation IPv4 address" },
  { address: "198.51.100.0", family: "ipv4", prefix: 24, reason: "documentation IPv4 address" },
  { address: "203.0.113.0", family: "ipv4", prefix: 24, reason: "documentation IPv4 address" },
  {
    address: "192.88.99.0",
    family: "ipv4",
    prefix: 24,
    reason: "deprecated 6to4 relay IPv4 address",
  },
  { address: "224.0.0.0", family: "ipv4", prefix: 4, reason: "multicast IPv4 address" },
  { address: "240.0.0.0", family: "ipv4", prefix: 4, reason: "reserved IPv4 address" },
  { address: "::", family: "ipv6", prefix: 128, reason: "unspecified IPv6 address" },
  { address: "::1", family: "ipv6", prefix: 128, reason: "loopback IPv6 address" },
  // DNS 与字面量走同一份特殊用途范围，拒绝通过 IPv6 过渡机制转发到不可验证的 IPv4 目标。
  { address: "::", family: "ipv6", prefix: 96, reason: "IPv4-compatible IPv6 address" },
  { address: "::ffff:0:0:0", family: "ipv6", prefix: 96, reason: "IPv4-translated IPv6 address" },
  { address: "64:ff9b::", family: "ipv6", prefix: 96, reason: "IPv4/IPv6 translation address" },
  {
    address: "64:ff9b:1::",
    family: "ipv6",
    prefix: 48,
    reason: "local-use IPv4/IPv6 translation address",
  },
  { address: "100::", family: "ipv6", prefix: 64, reason: "discard-only IPv6 address" },
  { address: "2001::", family: "ipv6", prefix: 32, reason: "Teredo IPv6 address" },
  { address: "2001:2::", family: "ipv6", prefix: 48, reason: "benchmark IPv6 address" },
  { address: "2001:10::", family: "ipv6", prefix: 28, reason: "ORCHID IPv6 address" },
  { address: "2001:20::", family: "ipv6", prefix: 28, reason: "ORCHIDv2 IPv6 address" },
  { address: "2001:db8::", family: "ipv6", prefix: 32, reason: "documentation IPv6 address" },
  { address: "2002::", family: "ipv6", prefix: 16, reason: "6to4 IPv6 address" },
  { address: "fc00::", family: "ipv6", prefix: 7, reason: "unique-local IPv6 address" },
  { address: "fe80::", family: "ipv6", prefix: 10, reason: "link-local IPv6 address" },
  { address: "fec0::", family: "ipv6", prefix: 10, reason: "site-local IPv6 address" },
  { address: "ff00::", family: "ipv6", prefix: 8, reason: "multicast IPv6 address" },
];

const BLOCKED_PUBLIC_EGRESS_RANGES = BLOCKED_IP_RANGES.map((range) => {
  const blockList = new BlockList();
  blockList.addSubnet(range.address, range.prefix, range.family);
  return { ...range, blockList };
});

export function normalizeIpAddressLiteral(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "")
    .replace(/^\[|\]$/g, "");
}

export function getIpAddressVersion(value: string): IpAddressVersion {
  return isIP(normalizeIpAddressLiteral(value)) as IpAddressVersion;
}

export function getPublicEgressIpBlockReason(value: string): PublicEgressIpBlockReason | undefined {
  const normalized = normalizeIpAddressLiteral(value);
  const version = isIP(normalized) as IpAddressVersion;
  if (version === 0) {
    return { reason: "not an IP address", version };
  }

  const family = version === 4 ? "ipv4" : "ipv6";
  // BlockList 按 CIDR 匹配时能覆盖 IPv4-mapped IPv6，
  // 避免手写正则漏掉 ::ffff:7f00:1 这类标准化后的 loopback 表示。
  for (const range of BLOCKED_PUBLIC_EGRESS_RANGES) {
    if (range.blockList.check(normalized, family)) {
      return { reason: range.reason, version };
    }
  }

  return undefined;
}
