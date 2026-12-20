// Google sign-in for the Pages Functions (functions/api/auth/*, sync, export).
// Lives outside functions/ because every file there is a route.
//
// Off unless GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and SESSION_SECRET are all
// set: until then the app and /api/sync behave exactly as before (sync key).
//
// Web Crypto only, no auth library. The session is a signed cookie
// (HMAC-SHA256 with SESSION_SECRET); the server never trusts a client-supplied
// user id.
//
// Tenancy without a schema migration: the owner (OWNER_EMAIL) keeps the plain
// record kinds ("sessions", …) that already hold their data, so nothing has to
// be re-keyed and the export keeps reading exactly what it read before. Every
// other user's rows are stored under "u:<google sub>:<kind>", so the existing
// (kind, id) primary key keeps users apart even when two users share an id
// (the seed data's ids are the same for everyone).

export interface AuthEnv {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  /** The owner: always allowed, and owns the pre-sign-in data. */
  OWNER_EMAIL?: string;
  /** Comma-separated emails allowed to sign in (trimmed, case-insensitive). */
  ALLOWED_EMAILS?: string;
}

export interface SessionUser {
  sub: string;
  email: string;
  name?: string;
}

export const SESSION_COOKIE = 'fb_session';
export const OAUTH_COOKIE = 'fb_oauth';
export const SESSION_TTL_SEC = 30 * 24 * 3600;
const OAUTH_TTL_SEC = 10 * 60;

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

export function authEnabled(env: AuthEnv): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.SESSION_SECRET);
}

const norm = (email: string) => email.trim().toLowerCase();

export function isOwner(email: string, env: AuthEnv): boolean {
  return Boolean(env.OWNER_EMAIL) && norm(email) === norm(env.OWNER_EMAIL!);
}

export function isAllowed(email: string, env: AuthEnv): boolean {
  if (!email) return false;
  if (isOwner(email, env)) return true;
  return (env.ALLOWED_EMAILS ?? '')
    .split(',')
    .map(norm)
    .filter(Boolean)
    .includes(norm(email));
}

// ---- the in-app allowlist (the owner manages it on the Backup & Sync screen) ----
//
// Stored in the same generic records table under its own kind, which sync and
// export never read, so it needs no migration. ALLOWED_EMAILS (env) still
// works alongside it; the app list adds to it.

export interface AllowDb {
  prepare(query: string): {
    bind(...values: unknown[]): {
      all<T = unknown>(): Promise<{ results: T[] }>;
      run(): Promise<unknown>;
    };
  };
}

export const ALLOWLIST_KIND = 'admin:allowlist';
const ALLOWLIST_ID = 'emails';

export function envAllowlist(env: AuthEnv): string[] {
  return (env.ALLOWED_EMAILS ?? '').split(',').map(norm).filter(Boolean);
}

export async function readAppAllowlist(db: AllowDb | undefined): Promise<string[]> {
  if (!db) return [];
  try {
    const { results } = await db
      .prepare('SELECT json FROM records WHERE kind = ? AND id = ?')
      .bind(ALLOWLIST_KIND, ALLOWLIST_ID)
      .all<{ json: string }>();
    const emails = results[0] ? (JSON.parse(results[0].json) as { emails?: unknown }).emails : [];
    return Array.isArray(emails) ? emails.filter((e): e is string => typeof e === 'string').map(norm) : [];
  } catch {
    return [];
  }
}

export async function writeAppAllowlist(db: AllowDb, emails: string[]): Promise<void> {
  const unique = [...new Set(emails.map(norm).filter(Boolean))].sort();
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO records (kind, id, updated_at, json) VALUES (?, ?, ?, ?)
       ON CONFLICT (kind, id) DO UPDATE SET updated_at = excluded.updated_at, json = excluded.json`,
    )
    .bind(ALLOWLIST_KIND, ALLOWLIST_ID, now, JSON.stringify({ id: ALLOWLIST_ID, updatedAt: now, emails: unique }))
    .run();
}

/** Allowed by the owner rule, ALLOWED_EMAILS, or the in-app list. */
export async function isAllowedNow(email: string, env: AuthEnv & { DB?: AllowDb }): Promise<boolean> {
  if (isAllowed(email, env)) return true;
  if (!email) return false;
  return (await readAppAllowlist(env.DB)).includes(norm(email));
}

/** Prefix for this user's record kinds: '' for the owner (their existing rows). */
export function tenantPrefix(user: SessionUser, env: AuthEnv): string {
  return isOwner(user.email, env) ? '' : `u:${user.sub}:`;
}

// ---- encoding ----

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const padded = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

// ---- signed values (session + OAuth state cookies) ----

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

/** payload JSON (with exp, seconds) → "<b64 payload>.<b64 hmac>" */
export async function sign(payload: Record<string, unknown>, secret: string): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body));
  return `${body}.${b64url(mac)}`;
}

/** The payload if the signature is valid and it has not expired, else null.
 *  crypto.subtle.verify compares in constant time. */
export async function verify<T extends { exp: number }>(
  token: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<T | null> {
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64url(mac), enc.encode(body));
  } catch {
    return null;
  }
  if (!ok) return null;
  try {
    const payload = JSON.parse(dec.decode(fromB64url(body))) as T;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---- cookies ----

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('Cookie') ?? '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function cookie(
  request: Request,
  name: string,
  value: string,
  { maxAge, path = '/' }: { maxAge: number; path?: string },
): string {
  // Secure everywhere except plain-http localhost (wrangler pages dev).
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

// ---- session ----

export async function createSessionCookie(request: Request, user: SessionUser, env: AuthEnv): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const token = await sign({ sub: user.sub, email: user.email, name: user.name, exp }, env.SESSION_SECRET!);
  return cookie(request, SESSION_COOKIE, token, { maxAge: SESSION_TTL_SEC });
}

export function clearSessionCookie(request: Request): string {
  return cookie(request, SESSION_COOKIE, '', { maxAge: 0 });
}

export type SessionCheck =
  | { status: 'ok'; user: SessionUser; exp: number }
  | { status: 'none' }
  | { status: 'not-approved'; email: string };

/** The signed-in user, re-checked against the allowlist on every request so
 *  removing an email revokes access at once. */
export async function getSession(request: Request, env: AuthEnv & { DB?: AllowDb }): Promise<SessionCheck> {
  if (!authEnabled(env)) return { status: 'none' };
  const raw = readCookie(request, SESSION_COOKIE);
  if (!raw) return { status: 'none' };
  const payload = await verify<SessionUser & { exp: number }>(raw, env.SESSION_SECRET!);
  if (!payload || !payload.sub || !payload.email) return { status: 'none' };
  if (!(await isAllowedNow(payload.email, env))) return { status: 'not-approved', email: payload.email };
  return { status: 'ok', user: { sub: payload.sub, email: payload.email, name: payload.name }, exp: payload.exp };
}

// ---- OAuth (authorization code + PKCE) ----

export function redirectUri(request: Request): string {
  return `${new URL(request.url).origin}/api/auth/callback`;
}

/** Start sign-in: the Google URL plus a short-lived signed cookie holding the
 *  CSRF state and PKCE verifier. */
export async function startLogin(
  request: Request,
  env: AuthEnv,
  { selectAccount = false }: { selectAccount?: boolean } = {},
): Promise<{ url: string; setCookie: string }> {
  const state = randomToken(16);
  const verifier = randomToken(32);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
  const exp = Math.floor(Date.now() / 1000) + OAUTH_TTL_SEC;
  const signed = await sign({ state, verifier, exp }, env.SESSION_SECRET!);
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(request),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...(selectAccount ? { prompt: 'select_account' } : {}),
  });
  return {
    url: `${GOOGLE_AUTH_URL}?${params}`,
    setCookie: cookie(request, OAUTH_COOKIE, signed, { maxAge: OAUTH_TTL_SEC, path: '/api/auth' }),
  };
}

interface IdClaims {
  iss: string;
  aud: string;
  exp: number;
  sub: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
}

let jwksCache: { keys: (JsonWebKey & { kid?: string })[]; at: number } | null = null;

async function googleKeys(fetchImpl: typeof fetch): Promise<(JsonWebKey & { kid?: string })[]> {
  if (jwksCache && Date.now() - jwksCache.at < 3600_000) return jwksCache.keys;
  const res = await fetchImpl(GOOGLE_JWKS_URL);
  if (!res.ok) throw new Error(`JWKS fetch failed (${res.status})`);
  const body = (await res.json()) as { keys: (JsonWebKey & { kid?: string })[] };
  jwksCache = { keys: body.keys, at: Date.now() };
  return body.keys;
}

/** Test hook: forget cached Google keys. */
export function resetJwksCache(): void {
  jwksCache = null;
}

/** Verify a Google ID token: RS256 signature against Google's keys, issuer,
 *  audience, expiry and a verified email. Returns the user or throws. */
export async function verifyIdToken(
  idToken: string,
  clientId: string,
  fetchImpl: typeof fetch = fetch,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<SessionUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed ID token');
  const [h, p, s] = parts;
  const header = JSON.parse(dec.decode(fromB64url(h))) as { alg: string; kid?: string };
  if (header.alg !== 'RS256') throw new Error('Unexpected ID token algorithm');
  const jwk = (await googleKeys(fetchImpl)).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Unknown ID token key');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, [
    'verify',
  ]);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64url(s), enc.encode(`${h}.${p}`));
  if (!ok) throw new Error('Bad ID token signature');
  const claims = JSON.parse(dec.decode(fromB64url(p))) as IdClaims;
  if (!GOOGLE_ISSUERS.includes(claims.iss)) throw new Error('Bad ID token issuer');
  if (claims.aud !== clientId) throw new Error('Bad ID token audience');
  if (typeof claims.exp !== 'number' || claims.exp <= nowSec) throw new Error('ID token expired');
  if (!claims.email || !(claims.email_verified === true || claims.email_verified === 'true')) {
    throw new Error('Google account email is not verified');
  }
  return { sub: claims.sub, email: claims.email, name: claims.name };
}

/** Finish sign-in: check state, swap the code for tokens, verify the ID token. */
export async function finishLogin(
  request: Request,
  env: AuthEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<SessionUser> {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const raw = readCookie(request, OAUTH_COOKIE);
  if (!code || !state || !raw) throw new Error('Sign-in expired — try again.');
  const saved = await verify<{ state: string; verifier: string; exp: number }>(raw, env.SESSION_SECRET!);
  if (!saved || saved.state !== state) throw new Error('Sign-in expired — try again.');

  const res = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(request),
      grant_type: 'authorization_code',
      code_verifier: saved.verifier,
    }),
  });
  if (!res.ok) throw new Error(`Google sign-in failed (${res.status}).`);
  const tokens = (await res.json()) as { id_token?: string };
  if (!tokens.id_token) throw new Error('Google returned no ID token.');
  return verifyIdToken(tokens.id_token, env.GOOGLE_CLIENT_ID!, fetchImpl);
}
