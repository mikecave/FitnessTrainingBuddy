// GET /api/auth/me — who is signed in, and whether sign-in is on at all.
//   200 { enabled: false }                         sign-in not set up: app works as before
//   200 { enabled: true, user, owner, contact }    signed in (cookie refreshed when half-used)
//   401 { enabled: true, contact }                 signed out
//   403 { enabled: true, notApproved, email, contact }  removed from the allowlist
import {
  SESSION_TTL_SEC,
  authEnabled,
  clearSessionCookie,
  createSessionCookie,
  getSession,
  isOwner,
  type AllowDb,
  type AuthEnv,
} from '../../../src/server/auth';

function json(body: unknown, status: number, setCookie?: string): Response {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (setCookie) headers['Set-Cookie'] = setCookie;
  return new Response(JSON.stringify(body), { status, headers });
}

export async function onRequestGet({ request, env }: { request: Request; env: AuthEnv & { DB?: AllowDb } }) {
  if (!authEnabled(env)) {
    // Names only, never values: says which settings the deploy didn't receive.
    const missing = (['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SESSION_SECRET'] as const).filter((k) => !env[k]);
    return json({ enabled: false, missing }, 200);
  }
  const contact = env.OWNER_EMAIL ?? '';
  const check = await getSession(request, env);
  if (check.status === 'not-approved') {
    return json({ enabled: true, notApproved: true, email: check.email, contact }, 403, clearSessionCookie(request));
  }
  if (check.status === 'none') return json({ enabled: true, contact }, 401);
  // Rolling expiry: re-issue once half the lifetime has gone.
  const refresh =
    check.exp - Math.floor(Date.now() / 1000) < SESSION_TTL_SEC / 2
      ? await createSessionCookie(request, check.user, env)
      : undefined;
  return json(
    { enabled: true, user: check.user, owner: isOwner(check.user.email, env), contact },
    200,
    refresh,
  );
}
