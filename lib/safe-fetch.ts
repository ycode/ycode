/**
 * Outbound HTTP for user-supplied URLs (imports, webhooks, site lookups).
 *
 * Only http(s) URLs whose host resolves exclusively to public addresses are
 * fetched. The connection is pinned to the address that was validated, every
 * redirect hop is re-validated, and each request is bounded in time and size.
 * Server-only: depends on Node's `dns`, `http`, `https` and `zlib`.
 */

import { lookup } from 'dns/promises';
import http from 'http';
import https from 'https';
import { BlockList, isIP } from 'net';
import { pipeline, type Readable } from 'stream';
import zlib from 'zlib';

import type { LookupAddress } from 'dns';
import type { IncomingHttpHeaders, IncomingMessage } from 'http';
import type { LookupFunction } from 'net';

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const BLOCKED_IPV4_SUBNETS: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

const BLOCKED_IPV6_SUBNETS: Array<[string, number]> = [
  ['::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
];

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.intranet', '.lan', '.home.arpa'];

const blockList = new BlockList();
for (const [network, prefix] of BLOCKED_IPV4_SUBNETS) blockList.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of BLOCKED_IPV6_SUBNETS) blockList.addSubnet(network, prefix, 'ipv6');

/** Thrown when a URL or one of its redirects points at a disallowed target. */
export class BlockedUrlError extends Error {
  constructor(message = 'Requests to this address are not allowed') {
    super(message);
    this.name = 'BlockedUrlError';
  }
}

export interface SafeFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  /** Budget for the whole request, redirects included. */
  timeoutMs?: number;
  /** Maximum decoded body size. */
  maxBytes?: number;
  /** Redirects to follow; once exhausted the redirect response is returned. */
  maxRedirects?: number;
  /** Return the first `maxBytes` of an oversized body instead of failing. */
  truncate?: boolean;
  /** Also reach private, loopback and LAN addresses (explicit operator opt-in only). */
  allowPrivateNetwork?: boolean;
}

export interface SafeFetchResponse {
  /** Final URL after redirects. */
  url: string;
  status: number;
  ok: boolean;
  headers: Headers;
  body: Buffer;
  text(): string;
}

/** Strip IPv6 brackets and a trailing root dot, lowercase. */
function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

/** Expand a valid IPv6 literal into its eight 16-bit groups. */
function ipv6ToGroups(ip: string): number[] {
  let address = ip.toLowerCase();
  const v4Tail = address.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4Tail) {
    const [a, b, c, d] = v4Tail.slice(1).map(Number);
    address = `${address.slice(0, -v4Tail[0].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = address.split('::');
  const parse = (part: string | undefined) => (part ? part.split(':').map((group) => parseInt(group, 16)) : []);
  const headGroups = parse(head);
  const tailGroups = parse(tail);
  const fill = tail === undefined ? 0 : 8 - headGroups.length - tailGroups.length;
  return [...headGroups, ...new Array<number>(fill).fill(0), ...tailGroups];
}

function groupsToIpv4(high: number, low: number): string {
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
}

/** IPv4 address carried inside an IPv4-mapped, translated, NAT64 or 6to4 IPv6 address. */
function embeddedIpv4(groups: number[]): string | null {
  const zerosUntil = (end: number) => groups.slice(0, end).every((group) => group === 0);
  if (zerosUntil(5) && groups[5] === 0xffff) return groupsToIpv4(groups[6], groups[7]);
  if (zerosUntil(4) && groups[4] === 0xffff && groups[5] === 0) return groupsToIpv4(groups[6], groups[7]);
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) {
    return groupsToIpv4(groups[6], groups[7]);
  }
  if (groups[0] === 0x2002) return groupsToIpv4(groups[1], groups[2]);
  return null;
}

/**
 * True for any address that is not publicly routable: loopback, private,
 * link-local (incl. cloud metadata), CGNAT, multicast, documentation and other
 * special-use ranges. IPv6 forms that embed an IPv4 address are judged by it.
 * Non-IP input counts as special-use.
 */
export function isSpecialUseIp(ip: string): boolean {
  const address = normalizeHost(ip);
  if (address.includes('%')) return true;
  const version = isIP(address);
  if (version === 4) return blockList.check(address, 'ipv4');
  if (version !== 6) return true;

  const v4 = embeddedIpv4(ipv6ToGroups(address));
  if (v4) return blockList.check(v4, 'ipv4');
  return blockList.check(address, 'ipv6');
}

/**
 * True when a URL hostname may be fetched before DNS: a public IP literal, or
 * a multi-label name outside local-only suffixes. Single-label names are
 * rejected because they resolve through local search domains.
 */
export function isAllowedHostname(hostname: string): boolean {
  const host = normalizeHost(hostname);
  if (!host) return false;
  if (isIP(host)) return !isSpecialUseIp(host);
  if (host === 'localhost' || !host.includes('.')) return false;
  return !BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Parse a URL that may be fetched: http(s) only, no embedded credentials and
 * an allowed hostname (see {@link isAllowedHostname}) unless
 * `allowPrivateNetwork` is set. Returns null otherwise.
 */
export function parsePublicUrl(input: string | URL, allowPrivateNetwork = false): URL | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (!allowPrivateNetwork && !isAllowedHostname(url.hostname)) return null;
  return url;
}

function rejectOnAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** Resolve a hostname and require every address to be public; returns the one to connect to. */
async function resolvePublicAddress(
  hostname: string,
  signal: AbortSignal,
  allowPrivateNetwork: boolean
): Promise<LookupAddress> {
  const host = normalizeHost(hostname);
  const family = isIP(host);
  if (family) {
    if (!allowPrivateNetwork && isSpecialUseIp(host)) throw new BlockedUrlError();
    return { address: host, family };
  }

  let addresses: LookupAddress[];
  try {
    addresses = await rejectOnAbort(lookup(host, { all: true }), signal);
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(`Could not resolve ${host}`);
  }
  if (addresses.length === 0 || (!allowPrivateNetwork && addresses.some(({ address }) => isSpecialUseIp(address)))) {
    throw new BlockedUrlError();
  }
  return addresses[0];
}

/** Connect to the already-validated address instead of resolving the hostname again. */
function pinnedLookup(target: LookupAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) {
      callback(null, [target]);
    } else {
      callback(null, target.address, target.family);
    }
  };
}

function createDecoder(contentEncoding: string | undefined): zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress | null {
  switch ((contentEncoding || '').trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return zlib.createGunzip();
    case 'deflate':
      return zlib.createInflate();
    case 'br':
      return zlib.createBrotliDecompress();
    default:
      return null;
  }
}

function decodeBody(res: IncomingMessage): Readable {
  const decoder = createDecoder(res.headers['content-encoding']);
  if (!decoder) return res;
  return pipeline(res, decoder, () => {});
}

async function readBody(res: IncomingMessage, maxBytes: number, truncate: boolean): Promise<Buffer> {
  const declared = Number(res.headers['content-length'] || 0);
  if (!truncate && !res.headers['content-encoding'] && declared > maxBytes) {
    res.destroy();
    throw new Error('Response too large');
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of decodeBody(res)) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (total + buffer.length > maxBytes) {
      if (!truncate) throw new Error('Response too large');
      chunks.push(buffer.subarray(0, maxBytes - total));
      total = maxBytes;
      break;
    }
    chunks.push(buffer);
    total += buffer.length;
  }
  return Buffer.concat(chunks, total);
}

interface RawResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

interface HopOptions {
  method: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
  maxBytes: number;
  truncate: boolean;
  canRedirect: boolean;
  signal: AbortSignal;
}

function sendRequest(url: URL, target: LookupAddress, options: HopOptions): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const headers: Record<string, string | number> = { ...options.headers };
    if (options.body !== undefined) headers['content-length'] = Buffer.byteLength(options.body);

    const req = client.request(url, {
      method: options.method,
      headers,
      agent: false,
      lookup: pinnedLookup(target),
      signal: options.signal,
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (options.canRedirect && REDIRECT_STATUSES.has(status) && res.headers.location) {
        res.destroy();
        resolve({ status, headers: res.headers, body: Buffer.alloc(0) });
        return;
      }
      readBody(res, options.maxBytes, options.truncate)
        .then((body) => resolve({ status, headers: res.headers, body }))
        .catch(reject);
    });

    req.on('error', reject);
    req.end(options.body);
  });
}

function toHeaders(raw: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
  }
  return headers;
}

/**
 * Fetch a user-supplied URL with SSRF protection (see module docs).
 * Throws {@link BlockedUrlError} for disallowed targets, and a plain Error on
 * timeouts, oversized bodies and network failures. Does not throw on HTTP
 * error statuses; check `ok`.
 */
export async function safeFetch(input: string | URL, options: SafeFetchOptions = {}): Promise<SafeFetchResponse> {
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const signal = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  const allowPrivateNetwork = options.allowPrivateNetwork ?? false;
  let url = parsePublicUrl(input, allowPrivateNetwork);
  if (!url) throw new BlockedUrlError();

  let method = (options.method || 'GET').toUpperCase();
  let body = options.body;
  const headers: Record<string, string> = { 'user-agent': 'Ycode/1.0', 'accept-encoding': 'gzip, deflate, br' };
  for (const [name, value] of Object.entries(options.headers ?? {})) headers[name.toLowerCase()] = value;

  try {
    for (let hop = 0; ; hop++) {
      const target = await resolvePublicAddress(url.hostname, signal, allowPrivateNetwork);
      const res = await sendRequest(url, target, {
        method,
        headers,
        body,
        maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
        truncate: options.truncate ?? false,
        canRedirect: hop < maxRedirects,
        signal,
      });

      const location = res.headers.location;
      if (hop < maxRedirects && REDIRECT_STATUSES.has(res.status) && location) {
        let next: URL | null = null;
        try {
          next = parsePublicUrl(new URL(location, url), allowPrivateNetwork);
        } catch {
          next = null;
        }
        if (!next) throw new BlockedUrlError();

        if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
          method = 'GET';
          body = undefined;
          delete headers['content-type'];
        }
        if (next.origin !== url.origin) {
          delete headers.authorization;
          delete headers.cookie;
        }
        url = next;
        continue;
      }

      const responseBody = res.body;
      return {
        url: url.toString(),
        status: res.status,
        ok: res.status >= 200 && res.status < 300,
        headers: toHeaders(res.headers),
        body: responseBody,
        text: () => responseBody.toString('utf8'),
      };
    }
  } catch (error) {
    if (signal.aborted && !(error instanceof BlockedUrlError)) {
      throw new Error('Request timed out');
    }
    throw error;
  }
}
