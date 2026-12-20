// Single-side (unilateral) helpers: which side(s) a workout trains, and
// converting an exercise's sets between one row and L/R pairs.

import type { Exercise, Side } from '../data/types';

/** Absent means both sides. */
export type SideMode = Side | undefined;

/** Keep only the configured side. Rows without a side are left alone. */
export function applySideMode<T extends { side?: Side }>(sets: T[], mode: SideMode): T[] {
  if (!mode) return sets;
  const kept = sets.filter((s) => !s.side || s.side === mode);
  // Never leave an exercise with no sets at all.
  return kept.length > 0 ? kept : sets;
}

/** One row becomes an L row and an R row. Already-sided rows are unchanged. */
export function splitIntoSides<T extends { side?: Side }>(sets: T[]): T[] {
  if (sets.some((s) => s.side)) return sets;
  return sets.flatMap((s) => [
    { ...structuredClone(s), side: 'L' as Side },
    { ...structuredClone(s), side: 'R' as Side },
  ]);
}

/** Back to one row per set: keep the left rows (or the only side present) and drop the side. */
export function collapseSides<T extends { side?: Side }>(sets: T[]): T[] {
  if (!sets.some((s) => s.side)) return sets;
  const keep: Side = sets.some((s) => s.side === 'L') ? 'L' : 'R';
  return sets
    .filter((s) => !s.side || s.side === keep)
    .map((s) => {
      const { side: _side, ...rest } = s;
      return rest as T;
    });
}

/** Whether an exercise counted as single-side when a workout was logged.
 *  An exercise switched to single-side later keeps its earlier workouts
 *  reading as they did (one row = both hands, not "per side"). */
export function unilateralAt(exercise: Exercise, startedAt: number): boolean {
  if (!exercise.unilateral) return false;
  return exercise.unilateralSince === undefined || startedAt >= exercise.unilateralSince;
}

/** The side a new single-side row should get, from the rows already there:
 *  only one side present means that side only; otherwise a full L/R pair. */
export function sidesForNewRow(sets: { side?: Side }[]): Side[] {
  const present = new Set(sets.map((s) => s.side).filter((s): s is Side => Boolean(s)));
  if (present.size === 1) return [...present];
  return ['L', 'R'];
}
