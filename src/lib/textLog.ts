// Text logging: a workout typed (or dictated) as free text, read by Claude
// into the app's own shape, shown back for confirmation, then saved.
//
// This module is the contract shared by both sides. The Pages Function
// (functions/api/parse.ts) sends PARSE_SCHEMA as the structured-output format,
// so Claude can only answer in this shape; the client re-validates anyway,
// because a schema guarantee is no excuse to trust a network response.

/** One set as read from the text. Every field is optional: "3x8 bench at 60"
 *  gives reps + kg, "plank 60s" gives seconds, "pull-ups 3x5" is bodyweight. */
export interface ParsedSet {
  reps: number | null;
  seconds: number | null;
  kg: number | null;
  /** Bodyweight, or bodyweight plus `kg` when both are given ("dips +10kg"). */
  bodyweight: boolean;
  side: 'L' | 'R' | null;
}

export interface ParsedExercise {
  /** An id from the exercise list sent with the request, or null for a
   *  movement the app does not know yet (created on save). */
  exerciseId: string | null;
  /** The known exercise's name, or a clean name for a new one. */
  name: string;
  isCardio: boolean;
  sets: ParsedSet[];
  note: string | null;
}

export interface ParsedWorkout {
  /** ISO date when the text names one ("yesterday", "Monday"), else null = today. */
  date: string | null;
  /** A template id when the text clearly names one of the user's workouts. */
  templateId: string | null;
  durationMin: number | null;
  /** Overall effort 1–10 when the text says how hard it felt. */
  overallEffort: number | null;
  notes: string | null;
  exercises: ParsedExercise[];
}

export interface ParseRequest {
  text: string;
  /** Local date on the phone, so "yesterday" resolves in the user's time zone. */
  today: string;
  exercises: { id: string; name: string; category: string }[];
  templates: { id: string; name: string }[];
}

const nullable = (type: string) => ({ anyOf: [{ type }, { type: 'null' }] });

export const PARSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['date', 'templateId', 'durationMin', 'overallEffort', 'notes', 'exercises'],
  properties: {
    date: nullable('string'),
    templateId: nullable('string'),
    durationMin: nullable('number'),
    overallEffort: nullable('number'),
    notes: nullable('string'),
    exercises: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['exerciseId', 'name', 'isCardio', 'sets', 'note'],
        properties: {
          exerciseId: nullable('string'),
          name: { type: 'string' },
          isCardio: { type: 'boolean' },
          note: nullable('string'),
          sets: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['reps', 'seconds', 'kg', 'bodyweight', 'side'],
              properties: {
                reps: nullable('number'),
                seconds: nullable('number'),
                kg: nullable('number'),
                bodyweight: { type: 'boolean' },
                side: { anyOf: [{ type: 'string', enum: ['L', 'R'] }, { type: 'null' }] },
              },
            },
          },
        },
      },
    },
  },
} as const;

export const PARSE_SYSTEM_PROMPT = `You turn a gym-goer's free-text workout note into structured data for their logging app.

The note may be typed quickly or dictated, so expect shorthand, typos and speech-to-text errors ("bench 3 by 8 at 60", "3x8 @ 60", "did squats 5 sets of 5 at 100 kilos"). Units are kilograms.

Rules:
- Match each movement to the user's exercise list when it is the same movement, even if worded differently ("bench" = "Bench Press"), and return that exerciseId and its exact name. Only return exerciseId null for a movement that is genuinely not in the list, with a clean title-case name.
- Expand "3x8 at 60" into three separate sets of 8 reps at 60 kg. Different loads per set ("60, 65, 70 for 8") become separate sets.
- Timed holds and cardio use seconds, not reps (30 min bike = one set of 1800 seconds). Set isCardio for cardio activities.
- Bodyweight work (pull-ups, push-ups, dips) has bodyweight true; added weight goes in kg ("dips +10kg").
- Per-side work ("lunges 10 each side") becomes an L set and an R set.
- date: resolve relative days against today's date given below; null if the note does not say.
- templateId: only when the note clearly names one of the user's workouts; otherwise null.
- overallEffort: 1-10 only when the note says how hard it felt (e.g. "felt like an 8", "brutal" ~ 9); otherwise null.
- Put anything that does not fit a field (pain, how it felt, equipment) in the exercise note or the workout notes. Never invent sets, loads or exercises the note does not mention.`;

/** Keep only well-formed fields. The server already constrains the shape;
 *  this guards against a stale server, a proxy page or a truncated body. */
export function sanitizeParsed(raw: unknown): ParsedWorkout | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  if (!Array.isArray(r.exercises)) return null;

  const exercises: ParsedExercise[] = [];
  for (const e of r.exercises as Record<string, unknown>[]) {
    const name = str(e?.name);
    if (!name || !Array.isArray(e.sets)) continue;
    const sets: ParsedSet[] = (e.sets as Record<string, unknown>[])
      .filter((s) => s && typeof s === 'object')
      .map((s) => ({
        reps: num(s.reps),
        seconds: num(s.seconds),
        kg: num(s.kg),
        bodyweight: s.bodyweight === true,
        side: s.side === 'L' || s.side === 'R' ? s.side : null,
      }));
    exercises.push({
      exerciseId: str(e.exerciseId),
      name,
      isCardio: e.isCardio === true,
      sets: sets.length > 0 ? sets : [{ reps: null, seconds: null, kg: null, bodyweight: false, side: null }],
      note: str(e.note),
    });
  }

  const date = str(r.date);
  const effort = num(r.overallEffort);
  return {
    date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    templateId: str(r.templateId),
    durationMin: num(r.durationMin),
    overallEffort: effort !== null && effort >= 1 && effort <= 10 ? effort : null,
    notes: str(r.notes),
    exercises,
  };
}

/** "3 × 8 @ 60 kg"-style summary of one exercise's sets, for the preview. */
export function describeSets(sets: ParsedSet[]): string {
  const one = (s: ParsedSet) => {
    const amount = s.seconds !== null ? formatSeconds(s.seconds) : s.reps !== null ? `${s.reps}` : '—';
    const load = s.bodyweight
      ? s.kg
        ? ` @ bw+${s.kg}kg`
        : ' @ bw'
      : s.kg !== null
        ? ` @ ${s.kg}kg`
        : '';
    return `${amount}${load}${s.side ? ` ${s.side}` : ''}`;
  };
  const parts = sets.map(one);
  // Collapse identical consecutive sets: "8 @ 60kg, 8 @ 60kg, 8 @ 60kg" → "3 × 8 @ 60kg".
  const out: string[] = [];
  for (let i = 0; i < parts.length; ) {
    let j = i;
    while (j < parts.length && parts[j] === parts[i]) j++;
    out.push(j - i > 1 ? `${j - i} × ${parts[i]}` : parts[i]);
    i = j;
  }
  return out.join(', ');
}

function formatSeconds(s: number): string {
  if (s >= 60 && s % 60 === 0) return `${s / 60} min`;
  return `${s}s`;
}
