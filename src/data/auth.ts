// Client side of Google sign-in (server: src/server/auth.ts).
//
// The server decides whether sign-in is on (GET /api/auth/me). While it is off,
// or unreachable on a device that never signed in, nothing here changes how the
// app behaves. Once on: the signed-in user is cached locally so the app opens
// offline in the gym, and each user gets their own local database. The cache
// is for display and offline launch only — the server never trusts it.

const USER_KEY = 'fitbuddy.authUser';
const ENABLED_KEY = 'fitbuddy.authEnabled';
export const BASE_DB_NAME = 'fitness-training-buddy';

export interface AuthUser {
  sub: string;
  email: string;
  name?: string;
  /** The instance owner: keeps the original local database and server rows. */
  owner: boolean;
}

export type AuthState =
  | { kind: 'off' }
  | { kind: 'signed-in'; user: AuthUser; contact: string }
  | { kind: 'signed-out'; contact: string; message?: string }
  | { kind: 'not-approved'; email: string; contact: string }
  /** Offline, or no auth endpoint (dev server): decide from what is cached. */
  | { kind: 'unknown' };

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode etc.: the app still works, it just won't remember.
  }
}

export function cachedUser(): AuthUser | null {
  const raw = readStorage(USER_KEY);
  if (!raw) return null;
  try {
    const u = JSON.parse(raw) as AuthUser;
    return u && typeof u.sub === 'string' && typeof u.email === 'string' ? u : null;
  } catch {
    return null;
  }
}

export function setCachedUser(user: AuthUser | null): void {
  writeStorage(USER_KEY, user ? JSON.stringify(user) : null);
}

/** Sign-in was on the last time the server was reached from this device. */
export function authWasEnabled(): boolean {
  return readStorage(ENABLED_KEY) === '1';
}

export function setAuthWasEnabled(on: boolean): void {
  writeStorage(ENABLED_KEY, on ? '1' : null);
}

/** Owner (and signed-out / sign-in-off) use the original database, so no data
 *  moves on the owner's devices; anyone else gets their own. */
export function localDbName(user: AuthUser | null): string {
  if (!user || user.owner) return BASE_DB_NAME;
  return `${BASE_DB_NAME}-u-${user.sub.replace(/[^A-Za-z0-9_-]/g, '')}`;
}

export async function fetchAuthState(fetchImpl: typeof fetch = fetch): Promise<AuthState> {
  let res: Response;
  try {
    res = await fetchImpl('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
  } catch {
    return { kind: 'unknown' };
  }
  let body: {
    enabled?: boolean;
    user?: { sub: string; email: string; name?: string };
    owner?: boolean;
    notApproved?: boolean;
    email?: string;
    contact?: string;
  };
  try {
    body = await res.json();
  } catch {
    return { kind: 'unknown' }; // e.g. the dev server answers with index.html
  }
  if (body.enabled === false) return { kind: 'off' };
  if (body.enabled !== true) return { kind: 'unknown' };
  const contact = body.contact ?? '';
  if (res.status === 200 && body.user) {
    return { kind: 'signed-in', user: { ...body.user, owner: Boolean(body.owner) }, contact };
  }
  if (res.status === 403 && body.notApproved) {
    return { kind: 'not-approved', email: body.email ?? '', contact };
  }
  if (res.status === 401) return { kind: 'signed-out', contact };
  return { kind: 'unknown' };
}

export type Gate =
  | { show: 'app' }
  | { show: 'sign-in'; contact: string; message?: string }
  | { show: 'not-approved'; email: string; contact: string }
  /** Signed in as someone other than the cached user: cache them and reopen. */
  | { show: 'switch-user'; user: AuthUser };

/** What to show, given the server's answer and what this device remembers. */
export function gateFor(state: AuthState, cached: AuthUser | null, wasEnabled: boolean): Gate {
  switch (state.kind) {
    case 'off':
      return { show: 'app' };
    case 'signed-in':
      if (!cached || cached.sub !== state.user.sub || cached.owner !== state.user.owner) {
        return { show: 'switch-user', user: state.user };
      }
      return { show: 'app' };
    case 'signed-out':
      return { show: 'sign-in', contact: state.contact, message: state.message };
    case 'not-approved':
      return { show: 'not-approved', email: state.email, contact: state.contact };
    case 'unknown':
      // Offline in the gym: a device that was signed in keeps working; one
      // that never signed in on an instance with sign-in on shows nothing.
      return wasEnabled && !cached ? { show: 'sign-in', contact: '' } : { show: 'app' };
  }
}

/** mailto: link for the Request access button. */
export function requestAccessHref(contact: string, email?: string): string {
  const subject = 'FitBuddy access request';
  const body = `Please add ${email || '<your Google email>'} to FitBuddy's ALLOWED_EMAILS.`;
  return `mailto:${contact}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
