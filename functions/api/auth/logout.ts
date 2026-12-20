// POST /api/auth/logout — clear the session cookie.
import { clearSessionCookie } from '../../../src/server/auth';

export function onRequestPost({ request }: { request: Request }) {
  return new Response(null, { status: 204, headers: { 'Set-Cookie': clearSessionCookie(request) } });
}
