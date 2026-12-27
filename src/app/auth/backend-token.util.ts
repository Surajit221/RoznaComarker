import { readStorage, removeStorage } from './safe-browser-storage';

export interface BackendJwtPayload {
  id?: string;
  sub?: string;
  role?: string;
  exp?: number;
  iat?: number;
  jti?: string;
}

export function decodeBackendJwt(token: string | null): BackendJwtPayload | null {
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const value: unknown = JSON.parse(atob(padded));
    return value && typeof value === 'object' ? value as BackendJwtPayload : null;
  } catch {
    return null;
  }
}

export function isBackendJwtUsable(token: string | null, nowMs = Date.now()): boolean {
  const payload = decodeBackendJwt(token);
  return Boolean(payload && typeof payload.exp === 'number' && payload.exp * 1000 > nowMs);
}

export function readUsableBackendJwt(): string | null {
  const token = readStorage('backend_jwt');
  if (isBackendJwtUsable(token)) return token;
  removeStorage('backend_jwt');
  return null;
}

/** The signed-in account's id from the stored backend token (`sub`, or `id` in tokens without it), or null without a usable token.
 *  The one place that says whose data this tab may show: cache keys, late-answer checks and AccountScope all read it. */
export function backendAccountId(): string | null {
  const token = readStorage('backend_jwt'); // read only: unlike readUsableBackendJwt, never removes the stored token
  if (!isBackendJwtUsable(token)) return null;
  const payload = decodeBackendJwt(token);
  const id = payload?.sub || payload?.id;
  return typeof id === 'string' && id.trim() ? id : null;
}

/** The signed-in account's role from the stored backend token, or null without a usable token. Read only, as backendAccountId. */
export function backendAccountRole(): string | null {
  const token = readStorage('backend_jwt');
  const role = isBackendJwtUsable(token) ? decodeBackendJwt(token)?.role : null;
  return typeof role === 'string' ? role : null;
}

export function clearPrivateAuthStorage(): void {
  for (const key of ['backend_jwt', 'token', 'authToken', 'role', 'intended_role', 'preferred_role']) removeStorage(key);
  for (const key of ['token', 'authToken']) removeStorage(key, 'sessionStorage');
}
