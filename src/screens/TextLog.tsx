import { useEffect, useState } from 'react';
import { exerciseMap, getTemplate, logTextWorkout } from '../data/repo';
import { parseWorkoutText } from '../data/textLogClient';
import { describeSets, type ParsedWorkout } from '../lib/textLog';

const DRAFT_KEY = 'fitbuddy.textLogDraft';

function readDraft(): string {
  try {
    return localStorage.getItem(DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}

function writeDraft(text: string): void {
  try {
    if (text) localStorage.setItem(DRAFT_KEY, text);
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    // A draft is a convenience; losing it must not break logging.
  }
}

/** Log a workout by describing it: type it, or use the keyboard's microphone.
 *
 *  Two steps on purpose. Claude reads the text into sets, and the result is
 *  shown back before anything is saved, so a misheard "16" for "60" is caught
 *  here rather than in next week's copied-forward loads. The text is kept as
 *  a draft until it is saved, so no signal in the gym loses nothing. */
export default function TextLog({ onBack, onLogged }: { onBack: () => void; onLogged: () => void }) {
  const [text, setText] = useState(readDraft);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedWorkout | null>(null);
  const [known, setKnown] = useState<Set<string>>(new Set());
  const [templateName, setTemplateName] = useState<string | null>(null);

  useEffect(() => writeDraft(text), [text]);

  async function read() {
    setError(null);
    setReading(true);
    try {
      const workout = await parseWorkoutText(text.trim());
      const ids = new Set((await exerciseMap()).keys());
      setKnown(ids);
      setTemplateName(workout.templateId ? ((await getTemplate(workout.templateId))?.name ?? null) : null);
      setParsed(workout);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read it.');
    } finally {
      setReading(false);
    }
  }

  async function save() {
    if (!parsed) return;
    setError(null);
    setSaving(true);
    try {
      await logTextWorkout(parsed);
      writeDraft('');
      onLogged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
      setSaving(false);
    }
  }

  return (
    <div>
      <button onClick={onBack} className="mb-4 text-sm text-sky-400">
        ← Home
      </button>
      <h1 className="mb-1 text-2xl font-bold">Log by text</h1>
      <p className="mb-4 text-sm text-slate-400">
        Describe the workout — type it, or tap the keyboard’s mic. You’ll check it before it’s saved.
      </p>

      {!parsed && (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={7}
            autoFocus
            placeholder={'e.g. Bench 3x8 at 60, pull-ups 3x6, plank 60s.\nFelt like a 7.'}
            aria-label="Workout description"
            className="mb-4 w-full rounded-lg bg-slate-800 px-3 py-3 text-base placeholder:text-slate-500"
          />
          {error && (
            <div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">
              {error}
            </div>
          )}
          <button
            onClick={() => void read()}
            disabled={reading || !text.trim()}
            className="w-full rounded-2xl bg-sky-600 py-4 text-lg font-semibold active:bg-sky-700 disabled:opacity-50"
          >
            {reading ? 'Reading…' : 'Read it'}
          </button>
        </>
      )}

      {parsed && (
        <>
          <div className="mb-3 flex flex-wrap gap-2 text-xs text-slate-400">
            <span className="rounded-md bg-slate-800 px-2 py-1">{parsed.date ?? 'Today'}</span>
            <span className="rounded-md bg-slate-800 px-2 py-1">{templateName ?? 'Quick log'}</span>
            {parsed.durationMin !== null && (
              <span className="rounded-md bg-slate-800 px-2 py-1">{parsed.durationMin} min</span>
            )}
            {parsed.overallEffort !== null && (
              <span className="rounded-md bg-slate-800 px-2 py-1">effort {parsed.overallEffort}/10</span>
            )}
          </div>

          <ul className="mb-4 flex flex-col gap-2">
            {parsed.exercises.map((e, i) => {
              const isNew = !(e.exerciseId && known.has(e.exerciseId));
              return (
                <li key={i} className="rounded-xl bg-slate-900 p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-semibold">{e.name}</span>
                    {isNew && (
                      <span className="shrink-0 rounded bg-amber-600/20 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">
                        new exercise
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-sm text-slate-300">{describeSets(e.sets)}</div>
                  {e.note && <div className="mt-1 text-xs italic text-slate-500">{e.note}</div>}
                </li>
              );
            })}
          </ul>

          {parsed.notes && <p className="mb-4 text-sm italic text-slate-400">“{parsed.notes}”</p>}

          {error && (
            <div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">
              {error}
            </div>
          )}

          <div className="flex gap-2">
            <button
              onClick={() => setParsed(null)}
              disabled={saving}
              className="flex-1 rounded-2xl bg-slate-800 py-4 font-semibold active:bg-slate-700"
            >
              Edit text
            </button>
            <button
              onClick={() => void save()}
              disabled={saving}
              className="flex-[2] rounded-2xl bg-emerald-600 py-4 text-lg font-semibold active:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save workout'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
