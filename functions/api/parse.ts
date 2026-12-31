// POST /api/parse — read a free-text workout note into structured sets.
//
// The one place the app calls Claude. The API key lives here as a Pages secret
// (ANTHROPIC_API_KEY) and never reaches the phone; callers prove themselves
// with the same per-device sync key as /api/sync. Nothing is stored: the
// parsed workout goes back to the phone, which shows it for confirmation and
// saves it through the normal data layer and sync.
//
// Billing: API usage is pay-as-you-go on the Anthropic Console account that
// owns the key, separate from any Claude.ai subscription. One note is a few
// thousand tokens, so a fraction of a cent.

import Anthropic from '@anthropic-ai/sdk';
import { PARSE_SCHEMA, PARSE_SYSTEM_PROMPT, sanitizeParsed, type ParseRequest } from '../../src/lib/textLog';

interface Env {
  SYNC_TOKEN: string;
  ANTHROPIC_API_KEY?: string;
  /** Optional override of the model, e.g. "claude-sonnet-5-5". */
  PARSE_MODEL?: string;
  ALLOWED_ORIGINS?: string;
}

interface Ctx {
  request: Request;
  env: Env;
}

const DEFAULT_MODEL = 'claude-haiku-5-5';
const MAX_TEXT = 4000;

// Same origin and token helpers as sync.ts — duplicated because every file
// under functions/ is a route.
const DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  const origins = [
    ...(env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    ...DEV_ORIGINS,
  ];
  return {
    'Access-Control-Allow-Origin': origin && origins.includes(origin) ? origin : origins[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body: unknown, status: number, origin: string | null, env: Env): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(origin, env) },
  });
}

function tokenMatches(given: string, expected: string): boolean {
  if (!expected) return false;
  let diff = given.length ^ expected.length;
  for (let i = 0; i < Math.max(given.length, expected.length); i++) {
    diff |= (given.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function onRequestOptions({ request, env }: Ctx): Response {
  return new Response(null, { status: 204, headers: corsHeaders(request.headers.get('Origin'), env) });
}

export async function onRequestPost({ request, env }: Ctx): Promise<Response> {
  const origin = request.headers.get('Origin');

  const auth = request.headers.get('Authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!tokenMatches(token, env.SYNC_TOKEN)) {
    return json({ ok: false, error: 'Unauthorized — check the sync key.' }, 401, origin, env);
  }
  if (!env.ANTHROPIC_API_KEY) {
    return json({ ok: false, error: 'Text logging is not set up on the server (no API key).' }, 503, origin, env);
  }

  let body: ParseRequest;
  try {
    body = (await request.json()) as ParseRequest;
  } catch {
    return json({ ok: false, error: 'Body must be JSON.' }, 400, origin, env);
  }
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return json({ ok: false, error: 'Nothing to read.' }, 400, origin, env);
  if (text.length > MAX_TEXT) {
    return json({ ok: false, error: `Too long — keep it under ${MAX_TEXT} characters.` }, 400, origin, env);
  }

  // Stable reference data first, the note last: the exercise list is the bulk
  // of the input and is identical between calls.
  const context = [
    `Today's date: ${body.today}`,
    `The user's workouts (id: name):\n${(body.templates ?? []).map((t) => `${t.id}: ${t.name}`).join('\n') || '(none)'}`,
    `The user's exercises (id: name [category]):\n${(body.exercises ?? []).map((e) => `${e.id}: ${e.name} [${e.category}]`).join('\n') || '(none)'}`,
  ].join('\n\n');

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  let response: Anthropic.Message;
  try {
    response = await client.messages.create({
      model: env.PARSE_MODEL || DEFAULT_MODEL,
      max_tokens: 8000,
      system: PARSE_SYSTEM_PROMPT,
      output_config: {
        effort: 'low',
        format: { type: 'json_schema', schema: PARSE_SCHEMA as unknown as Record<string, unknown> },
      },
      messages: [{ role: 'user', content: `${context}\n\nThe workout note:\n<note>\n${text}\n</note>` }],
    });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      return json({ ok: false, error: 'Busy right now — try again in a minute.' }, 503, origin, env);
    }
    if (err instanceof Anthropic.AuthenticationError) {
      return json({ ok: false, error: 'The server’s API key was rejected.' }, 502, origin, env);
    }
    const msg = err instanceof Anthropic.APIError ? `${err.status} ${err.message}` : String(err);
    return json({ ok: false, error: `Could not reach Claude: ${msg}` }, 502, origin, env);
  }

  if (response.stop_reason === 'refusal') {
    return json({ ok: false, error: 'Claude declined to read that note.' }, 422, origin, env);
  }
  if (response.stop_reason === 'max_tokens') {
    return json({ ok: false, error: 'That note was too long to read in one go — split it up.' }, 422, origin, env);
  }
  const textBlock = response.content.find((b) => b.type === 'text');
  let parsed = null;
  try {
    parsed = textBlock && textBlock.type === 'text' ? sanitizeParsed(JSON.parse(textBlock.text)) : null;
  } catch {
    parsed = null;
  }
  if (!parsed) return json({ ok: false, error: 'Could not make sense of the answer — try rewording.' }, 502, origin, env);

  return json(
    { ok: true, workout: parsed, usage: { input: response.usage.input_tokens, output: response.usage.output_tokens } },
    200,
    origin,
    env,
  );
}
