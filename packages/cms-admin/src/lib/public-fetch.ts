/**
 * Security W52 H6 — fetch for a URL a user (or a model) chose. The server must not be a way into
 * its own network: every address the name resolves to has to be public, the check runs inside the
 * socket's own DNS lookup (so a rebinding name cannot swap the address after the check), and each
 * redirect hop is checked again.
 */
import http from "node:http";
import https from "node:https";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(net, bits, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (!family) return false;
  return !blocked.check(address, family === 4 ? "ipv4" : "ipv6");
}

export class BlockedAddressError extends Error {
  constructor() {
    super("Address is not public"); // i18n-ignore: internal guard; callers answer with their own text
    this.name = "BlockedAddressError";
  }
}

const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, result) => {
    if (err) return callback(err, "", 4);
    const addresses = result as LookupAddress[];
    if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address))) {
      return callback(new BlockedAddressError(), "", 4);
    }
    if (options.all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

export interface PublicResponse {
  status: number;
  ok: boolean;
  body: Buffer;
  contentType: string;
  text(): string;
}

export interface PublicFetchOptions {
  method?: "GET" | "HEAD" | "POST";
  body?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
}

export async function publicFetch(url: string, opts: PublicFetchOptions = {}): Promise<PublicResponse> {
  const { method = "GET", body: payload, headers = {}, timeoutMs = 8000, maxBytes = 10 * 1024 * 1024 } = opts;
  const signal = AbortSignal.timeout(timeoutMs);
  let current = new URL(url);
  for (let hop = 0; hop <= 5; hop++) {
    if (current.protocol !== "http:" && current.protocol !== "https:") throw new BlockedAddressError();
    // A literal address never reaches the lookup, so it is checked here.
    const host = current.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && !isPublicAddress(host)) throw new BlockedAddressError();

    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const request = (current.protocol === "https:" ? https : http).request(
        current,
        { method, headers, signal, lookup: publicLookup },
        resolve,
      );
      request.on("error", reject);
      request.end(payload);
    });

    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      // A POST is never replayed at a redirect target.
      if (method === "POST") return { status, ok: false, body: Buffer.alloc(0), contentType: "", text: () => "" };
      current = new URL(res.headers.location, current);
      continue;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res) {
      size += (chunk as Buffer).length;
      if (size > maxBytes) { res.destroy(); throw new Error("Response too large"); } // i18n-ignore: internal guard
      chunks.push(chunk as Buffer);
    }
    const body = Buffer.concat(chunks);
    return { status, ok: status >= 200 && status < 300, body, contentType: res.headers["content-type"] ?? "", text: () => body.toString("utf-8") };
  }
  throw new Error("Too many redirects"); // i18n-ignore: internal guard
}

/**
 * Security W53 M8 — a webhook address is configured by a site, so in production it must be public.
 * Development keeps plain fetch: local receivers are the normal case there.
 */
export async function webhookPost(url: string, headers: Record<string, string>, body: string, timeoutMs = 15000): Promise<{ status: number; ok: boolean }> {
  if (process.env.NODE_ENV !== "production") {
    return fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(timeoutMs) });
  }
  return publicFetch(url, { method: "POST", headers, body, timeoutMs });
}
