import { ApiError, ApiRequestError } from '../types/api';

/**
 * localStorage key under which the JWT auth token is persisted.
 * Kept in sync with lib/auth.tsx.
 */
export const TOKEN_STORAGE_KEY = 'korean_app_token';

/** Base path for all API calls — Vite dev server proxies /api → :3001. */
const API_BASE = '/api';

/**
 * Read the current JWT from localStorage. Returns null when absent.
 * Centralised so both apiFetch and AuthProvider share one source of truth.
 */
export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    // localStorage may be unavailable (private mode / SSR safety) — degrade gracefully.
    return null;
  }
}

/** Persist or clear the JWT in localStorage. */
export function setToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    /* no-op: storage unavailable */
  }
}

/**
 * Event dispatched on `window` whenever apiFetch receives a 401, so the
 * AuthProvider can clear its state and redirect to /login without a hard
 * import cycle (api.ts → auth.tsx would be circular otherwise).
 */
export const AUTH_LOGOUT_EVENT = 'korean_app:auth-logout';

export interface ApiFetchOptions extends Omit<RequestInit, 'body'> {
  /** Request body — automatically JSON.stringified and sets content-type. */
  body?: unknown;
  /**
   * When true (default), a valid token from localStorage is attached as
   * `Authorization: Bearer <token>`. Set to false for explicitly public
   * endpoints where you never want to send credentials.
   */
  auth?: boolean;
  /**
   * When true (default) and the server returns 401, a window event is
   * dispatched so AuthProvider can log the user out. Disable for the
   * /auth/me bootstrap call which expects 401 for anonymous users.
   */
  logoutOn401?: boolean;
}

/**
 * Centralised fetch wrapper for the /api surface.
 *
 * - Prepends the /api base path.
 * - Injects `Authorization: Bearer <token>` from localStorage when available.
 * - Serialises JSON bodies and parses JSON responses.
 * - On non-2xx responses, throws an {@link ApiRequestError} carrying the
 *   server's `error` message.
 * - On 401 (when logoutOn401 is enabled), clears the token and emits
 *   {@link AUTH_LOGOUT_EVENT} so the AuthProvider can react.
 *
 * @returns the parsed JSON body (typed by the caller via `apiFetch<T>`).
 */
export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const { body, auth = true, logoutOn401 = true, headers, ...rest } = options;

  const finalHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...(headers as Record<string, string> | undefined),
  };

  if (body !== undefined) {
    finalHeaders['Content-Type'] = 'application/json';
  }

  if (auth) {
    const token = getToken();
    if (token) {
      finalHeaders.Authorization = `Bearer ${token}`;
    }
  }

  const url = path.startsWith('http') ? path : `${API_BASE}${path}`;

  let response: Response;
  try {
    response = await fetch(url, {
      ...rest,
      headers: finalHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    // Network failure / server unreachable.
    throw new ApiRequestError(
      err instanceof Error ? `Сетевая ошибка: ${err.message}` : 'Не удалось связаться с сервером',
      0,
    );
  }

  // 204 No Content — nothing to parse.
  if (response.status === 204) {
    return undefined as T;
  }

  // Attempt to parse JSON regardless of status (errors are JSON too).
  let payload: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && logoutOn401) {
      setToken(null);
      window.dispatchEvent(new CustomEvent(AUTH_LOGOUT_EVENT));
    }

    const apiError = payload as ApiError | null;
    const message = apiError?.error || `Ошибка запроса (${response.status})`;
    throw new ApiRequestError(message, response.status, apiError?.details);
  }

  return payload as T;
}
