const rawEnvUrl = (import.meta.env.VITE_API_URL || '').trim();

function normalizeApiBaseUrl(raw: string): string {
  if (!raw) return '';
  let clean = raw.replace(/\/+$/, '');
  if (clean.endsWith('/api')) {
    clean = clean.slice(0, -4);
  }
  return clean;
}

export const API_BASE_URL = normalizeApiBaseUrl(rawEnvUrl);

function isCrossOriginFrontendHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host.endsWith('.vercel.app');
}

export function getApiConfigError(): string | null {
  if (import.meta.env.PROD && !API_BASE_URL && isCrossOriginFrontendHost()) {
    return 'VITE_API_URL is required in production so the Vercel frontend can reach your Render backend.';
  }
  return null;
}

if (import.meta.env.PROD && !API_BASE_URL && isCrossOriginFrontendHost()) {
  console.error(
    '[Vidoclip Config] VITE_API_URL is not configured. Set VITE_API_URL in Vercel Environment Variables to your Render backend URL.'
  );
}

/**
 * Resolves any backend path (`/api/...`, `/health`) or relative asset path returned by the backend
 * against `VITE_API_URL` in production, while leaving `http(s)://`, `blob:`, and `data:` URLs intact.
 */
export function buildApiUrl(pathOrUrl: string): string {
  const clean = (pathOrUrl || '').trim();
  if (!clean) return API_BASE_URL || '';
  if (
    clean.startsWith('http://') ||
    clean.startsWith('https://') ||
    clean.startsWith('blob:') ||
    clean.startsWith('data:')
  ) {
    return clean;
  }
  const normalizedPath = clean.startsWith('/') ? clean : `/${clean}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalizedPath}` : normalizedPath;
}

let inMemoryCsrfToken: string | null = null;
let inMemoryAdminToken: string | null = null;

export function getCsrfToken(): string | null {
  return inMemoryCsrfToken;
}

export function setCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token && token.trim() ? token.trim() : null;
}

export function getAdminToken(): string | null {
  return inMemoryAdminToken;
}

export function setAdminToken(token: string | null): void {
  inMemoryAdminToken = token && token.trim() ? token.trim() : null;
}

export interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
}

/**
 * Centralized fetch wrapper for Vidoclip frontend -> backend requests.
 * - Routes relative `/api/...` paths to `VITE_API_URL` when configured.
 * - Always sends HTTP-only session cookies via `credentials: 'include'`.
 * - Attaches in-memory `Authorization: Bearer` token for `/api/admin/*` when available.
 * - Attaches in-memory `X-CSRF-Token` and `X-Requested-With` on mutating requests.
 * - Preserves `FormData` multipart boundaries (never forces `application/json`).
 * - Includes timeout handling and friendly cold-start / network error messages.
 */
export async function apiFetch(pathOrUrl: string, options: ApiFetchOptions = {}): Promise<Response> {
  const configErr = getApiConfigError();
  if (configErr) {
    throw new Error(configErr);
  }

  const { timeoutMs = 120_000, signal, headers, body, credentials, method, ...rest } = options;
  const resolvedHeaders = new Headers(headers);
  const upperMethod = (method || 'GET').toUpperCase();
  const cleanTarget = (pathOrUrl || '').trim();
  const isAdminRoute =
    cleanTarget.startsWith('/api/admin') || cleanTarget.includes('/api/admin/');

  if (body instanceof FormData) {
    resolvedHeaders.delete('Content-Type');
  }

  if (isAdminRoute && inMemoryAdminToken && !resolvedHeaders.has('Authorization')) {
    resolvedHeaders.set('Authorization', `Bearer ${inMemoryAdminToken}`);
  }

  if (upperMethod !== 'GET' && upperMethod !== 'HEAD' && upperMethod !== 'OPTIONS') {
    if (!resolvedHeaders.has('X-Requested-With')) {
      resolvedHeaders.set('X-Requested-With', 'XMLHttpRequest');
    }
    if (inMemoryCsrfToken && !resolvedHeaders.has('X-CSRF-Token')) {
      resolvedHeaders.set('X-CSRF-Token', inMemoryCsrfToken);
    }
  }

  const controller = !signal && timeoutMs > 0 ? new AbortController() : null;
  const timer =
    controller && timeoutMs > 0 ? window.setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    return await fetch(buildApiUrl(pathOrUrl), {
      ...rest,
      method,
      body,
      headers: resolvedHeaders,
      credentials: credentials ?? 'include',
      signal: signal || controller?.signal,
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Request timed out while waiting for the backend server. Please try again.');
    }
    if (err instanceof TypeError) {
      throw new Error(
        'Cannot reach the Vidoclip backend server. If hosted on Render Free, the server may be waking up (~30–50 seconds)—please retry shortly.'
      );
    }
    throw err;
  } finally {
    if (timer !== null) {
      window.clearTimeout(timer);
    }
  }
}

let platformConfigPromise: Promise<Record<string, any> | null> | null = null;
let platformConfigCachedAt = 0;
let platformConfigValue: Record<string, any> | null = null;

export async function fetchPlatformConfigCached(
  forceRefresh: boolean = false
): Promise<Record<string, any> | null> {
  const now = Date.now();
  if (!forceRefresh && platformConfigValue && now - platformConfigCachedAt < 10_000) {
    return platformConfigValue;
  }
  if (!forceRefresh && platformConfigPromise) {
    return platformConfigPromise;
  }

  const req = apiFetch('/api/platform/config')
    .then(async (res) => {
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (data) {
        platformConfigValue = data;
        platformConfigCachedAt = Date.now();
      }
      return data;
    })
    .catch(() => null)
    .finally(() => {
      if (platformConfigPromise === req) {
        platformConfigPromise = null;
      }
    });

  platformConfigPromise = req;
  return req;
}
