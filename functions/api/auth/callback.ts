// GET /api/auth/callback — Google sends the browser back here.
// Allowed accounts get a session cookie; anyone else gets no session and no
// data, only the "Not yet approved" screen (their email is passed so the
// Request access button can include it).
import {
  OAUTH_COOKIE,
  authEnabled,
  cookie,
  createSessionCookie,
  finishLogin,
  isAllowedNow,
  type AllowDb,
  type AuthEnv,
} from '../../../src/server/auth';

function redirect(location: string, cookies: string[]): Response {
  const headers = new Headers({ Location: location });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}

export async function onRequestGet({ request, env }: { request: Request; env: AuthEnv & { DB?: AllowDb } }) {
  if (!authEnabled(env)) return new Response('Sign-in is not set up.', { status: 404 });
  const clearOauth = cookie(request, OAUTH_COOKIE, '', { maxAge: 0, path: '/api/auth' });
  try {
    const user = await finishLogin(request, env);
    if (!(await isAllowedNow(user.email, env))) {
      return redirect(`/?auth=not-approved&email=${encodeURIComponent(user.email)}`, [clearOauth]);
    }
    return redirect('/', [clearOauth, await createSessionCookie(request, user, env)]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sign-in failed.';
    return redirect(`/?auth=error&message=${encodeURIComponent(msg)}`, [clearOauth]);
  }
}
