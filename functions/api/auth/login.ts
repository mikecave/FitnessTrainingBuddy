// GET /api/auth/login — send the browser to Google's sign-in.
// ?switch=1 forces the account chooser ("Sign in with a different account").
import { authEnabled, startLogin, type AuthEnv } from '../../../src/server/auth';

export async function onRequestGet({ request, env }: { request: Request; env: AuthEnv }) {
  if (!authEnabled(env)) return new Response('Sign-in is not set up.', { status: 404 });
  const selectAccount = new URL(request.url).searchParams.has('switch');
  const { url, setCookie } = await startLogin(request, env, { selectAccount });
  return new Response(null, { status: 302, headers: { Location: url, 'Set-Cookie': setCookie } });
}
