// Client side of text logging: send the note plus the user's exercise and
// workout names to /api/parse, get a ParsedWorkout back. Lives beside sync.ts
// because it uses the same endpoint base and per-device key.

import { listExercises, listTemplates } from './repo';
import { getSyncToken, SYNC_ENDPOINT } from './sync';
import { sanitizeParsed, type ParsedWorkout, type ParseRequest } from '../lib/textLog';

/** /api/parse beside /api/sync — absolute in dev (VITE_SYNC_ENDPOINT points
 *  at the deployed instance), relative in production. */
export const PARSE_ENDPOINT = SYNC_ENDPOINT.replace(/sync$/, 'parse');

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function parseWorkoutText(text: string): Promise<ParsedWorkout> {
  const token = getSyncToken();
  if (!token) throw new Error('Set the sync key first (Backup screen) — text logging uses it.');

  const [exercises, templates] = await Promise.all([listExercises(), listTemplates()]);
  const body: ParseRequest = {
    text,
    today: todayLocal(),
    exercises: exercises.map((e) => ({ id: e.id, name: e.name, category: e.category })),
    templates: templates.filter((t) => !t.hidden && t.kind !== 'cardio').map((t) => ({ id: t.id, name: t.name })),
  };

  let res: Response;
  try {
    res = await fetch(PARSE_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Offline — your text is kept here; try again when you have signal.');
  }

  const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; workout?: unknown } | null;
  if (!res.ok || !payload?.ok) {
    throw new Error(payload?.error ?? `Could not read it (HTTP ${res.status}).`);
  }
  const workout = sanitizeParsed(payload.workout);
  if (!workout || workout.exercises.length === 0) {
    throw new Error('No exercises found in that — try naming the movements and sets.');
  }
  return workout;
}
