// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import {
  b64url,
  finishLogin,
  getSession,
  isAllowed,
  resetJwksCache,
  sign,
  startLogin,
  tenantPrefix,
  verify,
  verifyIdToken,
  createSessionCookie,
  type AuthEnv,
} from './auth';
import { onRequestPost as syncPost } from '../../functions/api/sync';
import { onRequestGet as exportGet } from '../../functions/api/export';
import { onRequestGet as meGet } from '../../functions/api/auth/me';
import { onRequestGet as callbackGet } from '../../functions/api/auth/callback';
import { onRequestGet as allowGet, onRequestPost as allowPost } from '../../functions/api/admin/allowlist';

const CLIENT_ID = 'client-123.apps.googleusercontent.com';
const ENV: AuthEnv = {
  GOOGLE_CLIENT_ID: CLIENT_ID,
  GOOGLE_CLIENT_SECRET: 'shh',
  SESSION_SECRET: 'a-very-long-session-secret-for-tests',
  OWNER_EMAIL: 'Owner@Example.com',
  ALLOWED_EMAILS: ' friend@example.com , ,Other@Example.com',
};
const OWNER = { sub: 'sub-owner', email: 'owner@example.com' };
const FRIEND = { sub: 'sub-friend', email: 'friend@example.com' };
const ORIGIN = 'https://app.example';

// ---- a tiny in-memory D1 that understands the statements sync/export use ----
function fakeD1() {
  const rows = new Map<string, { kind: string; id: string; updated_at: number; json: string }>();
  function stmt(query: string, args: unknown[] = []) {
    return {
      bind: (...a: unknown[]) => stmt(query, a),
      async run() {
        const [kind, id, updated, json] = args as [string, string, number, string];
        const key = `${kind}\u0000${id}`;
        const cur = rows.get(key);
        if (!cur || updated > cur.updated_at) rows.set(key, { kind, id, updated_at: updated, json });
      },
      async all<T>() {
        let list = [...rows.values()];
        if (/WHERE kind IN/.test(query)) list = list.filter((r) => (args as string[]).includes(r.kind));
        if (/WHERE kind = \? AND id = \?/.test(query)) list = list.filter((r) => r.kind === args[0] && r.id === args[1]);
        return { results: list.map((r) => ({ kind: r.kind, json: r.json })) as T[] };
      },
    };
  }
  return {
    rows,
    prepare: (q: string) => stmt(q),
    async batch(statements: { run(): Promise<unknown> }[]) {
      for (const s of statements) await s.run();
      return [];
    },
  };
}

async function sessionCookieFor(user: { sub: string; email: string }, env = ENV): Promise<string> {
  const set = await createSessionCookie(new Request(ORIGIN), user, env);
  return set.split(';')[0];
}

function syncReq(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}/api/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
}

const rec = (id: string, updatedAt = 1, extra: Record<string, unknown> = {}) => ({ id, updatedAt, ...extra });

describe('allowlist and tenancy', () => {
  it('trims, ignores case and blanks; the owner is always allowed', () => {
    expect(isAllowed('FRIEND@example.com', ENV)).toBe(true);
    expect(isAllowed('other@example.com', ENV)).toBe(true);
    expect(isAllowed('owner@example.com', { ...ENV, ALLOWED_EMAILS: '' })).toBe(true);
    expect(isAllowed('stranger@example.com', ENV)).toBe(false);
    expect(isAllowed('', ENV)).toBe(false);
  });

  it('owner keeps the plain kinds; others are prefixed by their Google id', () => {
    expect(tenantPrefix(OWNER, ENV)).toBe('');
    expect(tenantPrefix(FRIEND, ENV)).toBe('u:sub-friend:');
  });
});

describe('signed values', () => {
  it('round-trips, and rejects tampering, a wrong secret and expiry', async () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    const token = await sign({ a: 1, exp }, 's1');
    expect(await verify(token, 's1')).toMatchObject({ a: 1 });
    expect(await verify(token, 's2')).toBeNull();
    const [body, mac] = token.split('.');
    const forged = b64url(new TextEncoder().encode(JSON.stringify({ a: 2, exp })));
    expect(await verify(`${forged}.${mac}`, 's1')).toBeNull();
    const flipped = (mac[0] === 'A' ? 'B' : 'A') + mac.slice(1);
    expect(await verify(`${body}.${flipped}`, 's1')).toBeNull();
    expect(await verify(token, 's1', exp + 1)).toBeNull();
  });

  it('getSession re-checks the allowlist every time', async () => {
    const cookie = await sessionCookieFor(FRIEND);
    const req = new Request(ORIGIN, { headers: { Cookie: cookie } });
    expect((await getSession(req, ENV)).status).toBe('ok');
    expect(await getSession(req, { ...ENV, ALLOWED_EMAILS: '' })).toEqual({
      status: 'not-approved',
      email: FRIEND.email,
    });
    expect((await getSession(new Request(ORIGIN), ENV)).status).toBe('none');
  });
});

describe('Google ID token', () => {
  let keys: CryptoKeyPair;
  let jwk: JsonWebKey;
  const fetchJwks = (async () => new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'k1', alg: 'RS256' }] }))) as typeof fetch;

  beforeEach(async () => {
    resetJwksCache();
    keys = (await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
  });

  async function idToken(claims: Record<string, unknown>, kid = 'k1', key = keys.privateKey) {
    const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
    const input = `${enc({ alg: 'RS256', kid })}.${enc(claims)}`;
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(input));
    return `${input}.${b64url(sig)}`;
  }
  const good = () => ({
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 300,
    sub: 'sub-1',
    email: 'friend@example.com',
    email_verified: true,
    name: 'Friend',
  });

  it('accepts a valid token', async () => {
    expect(await verifyIdToken(await idToken(good()), CLIENT_ID, fetchJwks)).toEqual({
      sub: 'sub-1',
      email: 'friend@example.com',
      name: 'Friend',
    });
  });

  it.each([
    ['audience', { aud: 'someone-else' }],
    ['issuer', { iss: 'https://evil.example' }],
    ['expiry', { exp: 1 }],
    ['unverified email', { email_verified: false }],
  ])('rejects a bad %s', async (_label, patch) => {
    await expect(verifyIdToken(await idToken({ ...good(), ...patch }), CLIENT_ID, fetchJwks)).rejects.toThrow();
  });

  it('rejects a token signed by another key', async () => {
    const other = (await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    await expect(verifyIdToken(await idToken(good(), 'k1', other.privateKey), CLIENT_ID, fetchJwks)).rejects.toThrow(
      /signature/,
    );
  });

  it('finishLogin refuses a state that does not match the cookie', async () => {
    const { setCookie } = await startLogin(new Request(`${ORIGIN}/api/auth/login`), ENV);
    const cookie = setCookie.split(';')[0];
    const req = new Request(`${ORIGIN}/api/auth/callback?code=c&state=wrong`, { headers: { Cookie: cookie } });
    await expect(finishLogin(req, ENV, fetchJwks)).rejects.toThrow(/expired/);
  });

  it('callback: a non-allowed account gets no session cookie', async () => {
    const res = await callbackGet({ request: new Request(`${ORIGIN}/api/auth/callback?code=c&state=s`), env: ENV });
    expect(res.status).toBe(302);
    expect(res.headers.get('Set-Cookie') ?? '').not.toMatch(/fb_session=[^;]+\.[^;]+/);
  });
});

describe('/api/sync tenant isolation', () => {
  it('each user reads and writes only their own rows, even with the same ids', async () => {
    const DB = fakeD1();
    const env = { ...ENV, DB, SYNC_TOKEN: 'sync-key' };
    const ownerCookie = await sessionCookieFor(OWNER);
    const friendCookie = await sessionCookieFor(FRIEND);

    await syncPost({ request: syncReq({ data: { sessions: [rec('s1', 5, { who: 'owner' })] } }, { Cookie: ownerCookie }), env });
    const res = await syncPost({
      request: syncReq({ data: { sessions: [rec('s1', 9, { who: 'friend', userId: 'sub-owner' })] } }, { Cookie: friendCookie }),
      env,
    });
    const friendView = (await res.json()) as { data: { sessions: { who: string }[] } };
    expect(friendView.data.sessions).toEqual([{ id: 's1', updatedAt: 9, who: 'friend', userId: 'sub-owner' }]);

    const ownerRes = await syncPost({ request: syncReq({ data: {} }, { Cookie: ownerCookie }), env });
    const ownerView = (await ownerRes.json()) as { data: { sessions: { who: string }[] } };
    expect(ownerView.data.sessions.map((s) => s.who)).toEqual(['owner']);
    expect([...DB.rows.values()].map((r) => r.kind).sort()).toEqual(['sessions', 'u:sub-friend:sessions']);
  });

  it('401 without a session or key, 403 once removed from the allowlist; the key means the owner', async () => {
    const DB = fakeD1();
    const env = { ...ENV, DB, SYNC_TOKEN: 'sync-key' };
    expect((await syncPost({ request: syncReq({ data: {} }), env })).status).toBe(401);
    const friendCookie = await sessionCookieFor(FRIEND);
    expect(
      (await syncPost({ request: syncReq({ data: {} }, { Cookie: friendCookie }), env: { ...env, ALLOWED_EMAILS: '' } })).status,
    ).toBe(403);
    await syncPost({ request: syncReq({ data: { exercises: [rec('e1')] } }, { Authorization: 'Bearer sync-key' }), env });
    expect([...DB.rows.values()][0].kind).toBe('exercises');
  });

  it('with sign-in off, only the sync key works (as before)', async () => {
    const DB = fakeD1();
    const env = { DB, SYNC_TOKEN: 'sync-key' };
    expect((await syncPost({ request: syncReq({ data: {} }), env })).status).toBe(401);
    expect((await syncPost({ request: syncReq({ data: {} }, { Authorization: 'Bearer sync-key' }), env })).status).toBe(200);
  });
});

describe('/api/export', () => {
  it("returns only the owner's rows", async () => {
    const DB = fakeD1();
    await DB.prepare('').bind('sessions', 'a', 1, JSON.stringify({ id: 'a', updatedAt: 1 })).run();
    await DB.prepare('').bind('u:sub-friend:sessions', 'b', 1, JSON.stringify({ id: 'b', updatedAt: 1 })).run();
    const res = await exportGet({
      request: new Request(`${ORIGIN}/api/export?format=backup`, { headers: { Authorization: 'Bearer exp' } }),
      env: { DB, EXPORT_TOKEN: 'exp' },
    });
    const body = (await res.json()) as { data: { sessions: { id: string }[] } };
    expect(body.data.sessions.map((s) => s.id)).toEqual(['a']);
  });
});

describe('/api/auth/me', () => {
  it('says sign-in is off when the Google secrets are missing', async () => {
    const res = await meGet({ request: new Request(`${ORIGIN}/api/auth/me`), env: {} });
    expect(await res.json()).toEqual({
      enabled: false,
      missing: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SESSION_SECRET'],
    });
  });

  it('reports the signed-in user and whether they own the instance', async () => {
    const cookie = await sessionCookieFor(OWNER);
    const res = await meGet({ request: new Request(`${ORIGIN}/api/auth/me`, { headers: { Cookie: cookie } }), env: ENV });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ enabled: true, owner: true, user: { sub: 'sub-owner' } });
    expect((await meGet({ request: new Request(`${ORIGIN}/api/auth/me`), env: ENV })).status).toBe(401);
  });
});

describe('/api/admin/allowlist (in-app People list)', () => {
  const ENV2 = { ...ENV, ALLOWED_EMAILS: '' };
  const NEW = { sub: 'sub-new', email: 'new@example.com' };
  const post = (body: unknown, cookie: string) =>
    new Request(`${ORIGIN}/api/admin/allowlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });

  it('only the owner can read or change it', async () => {
    const DB = fakeD1();
    const env = { ...ENV, DB };
    expect((await allowGet({ request: new Request(`${ORIGIN}/api/admin/allowlist`), env })).status).toBe(401);
    const friend = await sessionCookieFor(FRIEND);
    expect((await allowPost({ request: post({ add: 'x@y.com' }, friend), env })).status).toBe(403);
  });

  it('adding lets that email sign in and sync its own data; removing revokes it', async () => {
    const DB = fakeD1();
    const env = { ...ENV2, DB, SYNC_TOKEN: 'k' };
    const owner = await sessionCookieFor(OWNER);
    const newbie = await sessionCookieFor(NEW);

    expect((await syncPost({ request: syncReq({ data: {} }, { Cookie: newbie }), env })).status).toBe(403);

    const added = await allowPost({ request: post({ add: ' New@Example.com ' }, owner), env });
    expect(await added.json()).toMatchObject({ emails: ['new@example.com'], owner: 'owner@example.com' });
    expect((await allowPost({ request: post({ add: 'not-an-email' }, owner), env })).status).toBe(400);

    const ok = await syncPost({ request: syncReq({ data: { sessions: [rec('n1')] } }, { Cookie: newbie }), env });
    expect(ok.status).toBe(200);
    expect([...DB.rows.values()].some((r) => r.kind === 'u:sub-new:sessions')).toBe(true);

    // The list itself never leaks into anyone's sync or the export.
    const ownerView = (await (await syncPost({ request: syncReq({ data: {} }, { Cookie: owner }), env })).json()) as {
      data: Record<string, unknown[]>;
    };
    expect(Object.values(ownerView.data).flat()).toEqual([]);

    await allowPost({ request: post({ remove: 'new@example.com' }, owner), env });
    expect((await syncPost({ request: syncReq({ data: {} }, { Cookie: newbie }), env })).status).toBe(403);
  });
});
