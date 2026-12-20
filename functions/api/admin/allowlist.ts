// /api/admin/allowlist — the owner adds or removes who may sign in, from the app.
//   GET                      -> { owner, fixed, emails }
//   POST { add: "a@b.c" }    -> same, after adding
//   POST { remove: "a@b.c" } -> same, after removing
// `fixed` is ALLOWED_EMAILS from the Cloudflare settings (shown, not editable
// here); `emails` is the in-app list. Owner only.
import {
  envAllowlist,
  getSession,
  isOwner,
  readAppAllowlist,
  writeAppAllowlist,
  type AllowDb,
  type AuthEnv,
} from '../../../src/server/auth';

type Env = AuthEnv & { DB: AllowDb };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function ownerOnly(request: Request, env: Env): Promise<Response | null> {
  const check = await getSession(request, env);
  if (check.status !== 'ok') return json({ ok: false, error: 'Sign in first.' }, 401);
  if (!isOwner(check.user.email, env)) return json({ ok: false, error: 'Only the owner can do this.' }, 403);
  return null;
}

async function state(env: Env) {
  return { ok: true, owner: (env.OWNER_EMAIL ?? '').trim().toLowerCase(), fixed: envAllowlist(env), emails: await readAppAllowlist(env.DB) };
}

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

export async function onRequestGet({ request, env }: { request: Request; env: Env }) {
  return (await ownerOnly(request, env)) ?? json(await state(env));
}

export async function onRequestPost({ request, env }: { request: Request; env: Env }) {
  const denied = await ownerOnly(request, env);
  if (denied) return denied;
  let body: { add?: unknown; remove?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Body must be JSON.' }, 400);
  }
  const emails = await readAppAllowlist(env.DB);
  if (typeof body.add === 'string') {
    const email = body.add.trim().toLowerCase();
    if (!EMAIL.test(email)) return json({ ok: false, error: 'That does not look like an email address.' }, 400);
    await writeAppAllowlist(env.DB, [...emails, email]);
  } else if (typeof body.remove === 'string') {
    const email = body.remove.trim().toLowerCase();
    await writeAppAllowlist(env.DB, emails.filter((e) => e !== email));
  } else {
    return json({ ok: false, error: 'Send { add } or { remove }.' }, 400);
  }
  return json(await state(env));
}
