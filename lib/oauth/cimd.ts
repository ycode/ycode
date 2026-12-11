/**
 * OAuth Client ID Metadata Documents (CIMD)
 *
 * Implements the authorization-server side of
 * draft-ietf-oauth-client-id-metadata-document as adopted by the MCP
 * authorization spec (2025-11-25): a client may identify itself with an HTTPS
 * URL as its `client_id`, and that URL serves a JSON document describing the
 * client (name, redirect URIs). This lets clients such as Claude connect
 * without a Dynamic Client Registration call on every fresh connection.
 *
 * Validation rules implemented here:
 *  - client_id URL: https, non-empty path, no fragment / credentials / dot
 *    segments, host must not be a loopback, private, or special-use address
 *  - fetch: no redirects followed, 200 only, JSON, size and time limited
 *  - document: `client_id` must equal the URL exactly; `client_name` and a
 *    non-empty `redirect_uris` array are required
 *  - cache: only valid documents, TTL from Cache-Control max-age clamped to
 *    [1 min, 24 h], default 1 h
 */

import { isAllowedHostname, safeFetch } from '@/lib/safe-fetch';

import type { McpOAuthClient } from '@/lib/repositories/mcpOAuthClientRepository';
import type { SafeFetchResponse } from '@/lib/safe-fetch';

const FETCH_TIMEOUT_MS = 5_000;
const MAX_DOCUMENT_BYTES = 64 * 1024;
const MIN_CACHE_MS = 60 * 1000;
const MAX_CACHE_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CACHE_MS = 60 * 60 * 1000;

interface CacheEntry {
  client: McpOAuthClient;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

/** True when the string looks like a CIMD client identifier (an https URL). */
export function isClientIdUrl(clientId: string): boolean {
  return clientId.startsWith('https://');
}

/**
 * Validate the shape of a CIMD client_id URL. Returns the parsed URL or null.
 */
export function parseClientIdUrl(clientId: string): URL | null {
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:') return null;
  if (url.pathname === '' || url.pathname === '/') return null;
  if (url.hash !== '' || url.username !== '' || url.password !== '') return null;
  if (url.pathname.split('/').some((seg) => seg === '.' || seg === '..')) return null;
  if (!isAllowedHostname(url.hostname)) return null;
  // The identifier must round-trip unchanged so the document's client_id can
  // match it with simple string comparison.
  if (url.toString() !== clientId) return null;

  return url;
}

function cacheTtlFromHeaders(headers: Headers): number {
  const cacheControl = headers.get('cache-control') || '';
  if (/no-store|no-cache/i.test(cacheControl)) return MIN_CACHE_MS;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) return DEFAULT_CACHE_MS;
  const seconds = Number(match[1]);
  return Math.min(MAX_CACHE_MS, Math.max(MIN_CACHE_MS, seconds * 1000));
}

interface ClientMetadataDocument {
  client_id?: unknown;
  client_name?: unknown;
  redirect_uris?: unknown;
}

function toClient(clientId: string, doc: ClientMetadataDocument): McpOAuthClient | null {
  if (doc.client_id !== clientId) return null;
  if (typeof doc.client_name !== 'string' || doc.client_name.trim() === '') return null;
  if (!Array.isArray(doc.redirect_uris)) return null;

  const redirectUris = doc.redirect_uris.filter(
    (u): u is string => typeof u === 'string' && u.length > 0,
  );
  if (redirectUris.length === 0) return null;

  for (const uri of redirectUris) {
    try {
      new URL(uri);
    } catch {
      return null;
    }
  }

  return {
    id: clientId,
    client_id: clientId,
    client_name: doc.client_name.trim(),
    redirect_uris: redirectUris,
    created_at: new Date().toISOString(),
  };
}

/**
 * Fetch and validate a Client ID Metadata Document.
 *
 * Returns null for any invalid identifier, unreachable or non-200 document,
 * oversized or malformed JSON, or a document whose `client_id` does not match
 * the URL. Never throws.
 */
export async function fetchClientMetadataDocument(clientId: string): Promise<McpOAuthClient | null> {
  const url = parseClientIdUrl(clientId);
  if (!url) return null;

  const cached = cache.get(clientId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.client;
  }

  let response: SafeFetchResponse;
  try {
    response = await safeFetch(url, {
      headers: { Accept: 'application/json' },
      maxRedirects: 0,
      timeoutMs: FETCH_TIMEOUT_MS,
      maxBytes: MAX_DOCUMENT_BYTES,
    });
  } catch (error) {
    console.warn('[oauth/cimd] Fetch failed for', clientId, error instanceof Error ? error.message : error);
    return null;
  }

  if (response.status !== 200) {
    return null;
  }

  const text = response.text();

  let doc: ClientMetadataDocument;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  if (!doc || typeof doc !== 'object') return null;

  const client = toClient(clientId, doc);
  if (!client) return null;

  cache.set(clientId, { client, expiresAt: Date.now() + cacheTtlFromHeaders(response.headers) });
  return client;
}

/** Test hook: drop cached documents. */
export function clearClientMetadataCache(): void {
  cache.clear();
}
