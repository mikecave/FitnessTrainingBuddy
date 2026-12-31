// Building a workout as you go, without a template.
//
// The user can type a list of what they have in mind ("belt squat, chest
// press machine, tricep kickback machine") and each one is matched to a saved
// exercise and pre-filled from the last time it was done, so there is less to
// change mid-set. Plain matching, no network: it has to work in a gym with no
// signal.
//
// Pure, so it can be tested directly; repo.ts does the reading and writing.

import type { Exercise, LoggedSet, Session, SessionExercise } from '../data/types';

/** "belt squat, chest press\ntricep kickback and plank" → four names.
 *  Commas, semicolons, new lines, bullets and a spoken "and" all separate. */
export function splitExerciseList(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[,;\n]+|\s+and\s+|\s+then\s+/i)) {
    const name = raw.replace(/^[\s\-–•*\d.)]+/, '').trim();
    const key = name.toLowerCase();
    if (name && !seen.has(key)) {
      seen.add(key);
      out.push(name);
    }
  }
  return out;
}

function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    // "presses" and "press", "squats" and "squat" are the same movement.
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}

/** The saved exercise this name means, if any.
 *
 *  Exact (ignoring case and punctuation) first; otherwise the closest whose
 *  words cover the typed ones or the other way round — "chest press machine"
 *  finds "Chest press (machine)", "kickbacks" finds "Tricep kickback". A tie
 *  ("squat" against Belt squat and Back squat) or anything below that bar
 *  stays unmatched, so it becomes a new exercise rather than the wrong one. */
export function matchExercise(name: string, library: Exercise[]): Exercise | undefined {
  const want = words(name);
  if (want.length === 0) return undefined;
  const key = want.join(' ');
  const exact = library.find((e) => words(e.name).join(' ') === key);
  if (exact) return exact;

  let best: { e: Exercise; score: number } | undefined;
  let tied = false;
  for (const e of library) {
    if (e.category === 'cardio') continue;
    const have = words(e.name);
    const shared = want.filter((w) => have.includes(w)).length;
    const covers = shared === want.length || shared === have.length;
    if (!covers || shared === 0) continue;
    const score = shared / Math.max(want.length, have.length);
    if (score < 0.5) continue;
    if (!best || score > best.score) {
      best = { e, score };
      tied = false;
    } else if (score === best.score) {
      tied = true;
    }
  }
  return tied ? undefined : best?.e;
}

/** The most recent finished workout's entry for this exercise. `sessions` is
 *  newest first; skipped entries and ones with nothing logged don't count. */
export function lastPerformance(sessions: Session[], exerciseId: string): SessionExercise | undefined {
  for (const s of sessions) {
    if (s.status !== 'done') continue;
    for (const section of s.sections) {
      for (const group of section.groups) {
        for (const m of group.members) {
          if (m.exerciseId === exerciseId && !m.skipped && m.sets.some((x) => x.done)) return m;
        }
      }
    }
  }
  return undefined;
}

/** A fresh set from one done last time: same load, target and flags, with
 *  the reps actually achieved as the new target. */
function freshSet(s: LoggedSet): LoggedSet {
  const target =
    s.target.type === 'reps' && s.actualReps !== undefined
      ? { type: 'reps' as const, reps: s.actualReps }
      : s.target.type === 'duration' && s.actualSeconds !== undefined
        ? { type: 'duration' as const, seconds: s.actualSeconds }
        : s.target;
  return {
    target,
    load: s.load,
    ...(s.side ? { side: s.side } : {}),
    ...(s.mainWork ? { mainWork: true } : {}),
    ...(s.warmup ? { warmup: true } : {}),
    ...(s.drop ? { drop: true } : {}),
    done: false,
  };
}

const DEFAULT_REST_SEC = 90;

/** A today-only entry for this exercise, pre-filled from its last workout
 *  when there is one, else a plain 3 × 10 starting point to adjust. */
export function memberFromHistory(exercise: Exercise, prior: SessionExercise | undefined): SessionExercise {
  if (prior) {
    const done = prior.sets.filter((s) => s.done);
    return {
      exerciseId: exercise.id,
      intensity: prior.intensity,
      restAfterSec: prior.restAfterSec,
      ...(prior.variationNote ? { variationNote: prior.variationNote } : {}),
      ...(prior.tempo ? { tempo: prior.tempo } : {}),
      sets: done.map(freshSet),
      addedAdHoc: true,
    };
  }
  // A kg box to type into for anything loaded; bodyweight for the rest.
  const loaded = exercise.category === 'strength' || exercise.category === 'accessory';
  const set = (side?: 'L' | 'R'): LoggedSet => ({
    target: { type: 'reps', reps: 10 },
    load: loaded ? { type: 'kg', kg: 0 } : { type: 'bw' },
    ...(side ? { side } : {}),
    done: false,
  });
  return {
    exerciseId: exercise.id,
    intensity: exercise.defaultIntensity,
    restAfterSec: DEFAULT_REST_SEC,
    sets: exercise.unilateral ? [1, 2, 3].flatMap(() => [set('L'), set('R')]) : [set(), set(), set()],
    addedAdHoc: true,
  };
}
