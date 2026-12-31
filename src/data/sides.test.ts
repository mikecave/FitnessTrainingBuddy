import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import {
  addExerciseToTemplate,
  applySingleSideDefaults,
  SINGLE_SIDE_DEFAULTS_BEFORE,
  createTemplate,
  ensureSeeded,
  finishSession,
  setExerciseSides,
  setSessionWeekType,
  startSession,
} from './repo';
import { CURRENT_USER, type Exercise, type Session } from './types';
import { applySideMode, collapseSides, sidesForNewRow, splitIntoSides, unilateralAt } from '../lib/sides';
import { withExtraSet } from '../lib/sessionEdits';
import { sessionToMarkdown } from '../lib/markdown';

const kg = (n: number) => ({ type: 'kg' as const, kg: n });
const reps = (n: number) => ({ type: 'reps' as const, reps: n });
const OLD = Date.UTC(2026, 10, 1);

function exercise(id: string, name: string, extra: Partial<Exercise> = {}): Exercise {
  return {
    id,
    userId: CURRENT_USER,
    name,
    category: 'accessory',
    unilateral: false,
    defaultIntensity: 7,
    updatedAt: OLD,
    ...extra,
  };
}

async function templateWith(exerciseId: string, sets = 2, load = 10): Promise<string> {
  const t = await createTemplate({ name: 'Arms', kind: 'micro' });
  await addExerciseToTemplate(t.id, 'primary', {
    exerciseId,
    restAfterSec: 60,
    sets: Array.from({ length: sets }, () => ({ target: reps(10), load: kg(load) })),
  });
  return t.id;
}

function setsOf(session: Session, exerciseId: string) {
  for (const s of session.sections)
    for (const g of s.groups) for (const m of g.members) if (m.exerciseId === exerciseId) return m.sets;
  throw new Error('not found');
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  await ensureSeeded();
});

describe('sides helpers', () => {
  it('applySideMode keeps one side, leaves unsided rows, never empties', () => {
    const sets = [{ side: 'L' as const }, { side: 'R' as const }, {}];
    expect(applySideMode(sets, 'L')).toEqual([{ side: 'L' }, {}]);
    expect(applySideMode(sets, undefined)).toBe(sets);
    expect(applySideMode([{ side: 'R' as const }], 'L')).toEqual([{ side: 'R' }]);
  });

  it('split and collapse round-trip', () => {
    const sets: { n: number; side?: 'L' | 'R' }[] = [{ n: 1 }, { n: 2 }];
    const split = splitIntoSides(sets);
    expect(split.map((s) => s.side)).toEqual(['L', 'R', 'L', 'R']);
    expect(splitIntoSides(split)).toBe(split);
    expect(collapseSides(split)).toEqual(sets);
  });

  it('sidesForNewRow adds one side when only one is present', () => {
    expect(sidesForNewRow([{ side: 'L' }, { side: 'L' }])).toEqual(['L']);
    expect(sidesForNewRow([{ side: 'L' }, { side: 'R' }])).toEqual(['L', 'R']);
  });

  it('unilateralAt respects when the switch happened', () => {
    const e = exercise('x', 'X', { unilateral: true, unilateralSince: 1000 });
    expect(unilateralAt(e, 999)).toBe(false);
    expect(unilateralAt(e, 1000)).toBe(true);
    expect(unilateralAt(exercise('y', 'Y', { unilateral: true }), 0)).toBe(true);
  });
});

describe('applySingleSideDefaults', () => {
  it('makes wrist extensions, wrist curls and hammer curls single-side and splits template rows', async () => {
    await db.exercises.bulkPut([
      exercise('we', 'Wrist extensions'),
      exercise('wc', ' Wrist  curls '),
      exercise('hc', 'hammer curls'),
      exercise('wcb', 'Wrist curls barbell'),
    ]);
    const tid = await templateWith('we', 2, 5);

    await applySingleSideDefaults();

    const byId = new Map((await db.exercises.toArray()).map((e) => [e.id, e]));
    expect(byId.get('we')!.unilateral).toBe(true);
    expect(byId.get('wc')!.unilateral).toBe(true);
    expect(byId.get('hc')!.unilateral).toBe(true);
    expect(byId.get('wcb')!.unilateral).toBe(false);

    const t = (await db.templates.get(tid))!;
    const sets = t.sections.find((s) => s.kind === 'primary')!.groups[0].members[0].sets;
    expect(sets.map((s) => [s.side, s.load])).toEqual([
      ['L', kg(5)],
      ['R', kg(5)],
      ['L', kg(5)],
      ['R', kg(5)],
    ]);
  });

  afterEach(() => vi.useRealTimers());

  it('runs once: an exercise edited since (e.g. switched back) is left alone', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(SINGLE_SIDE_DEFAULTS_BEFORE + 60_000);
    await db.exercises.put(exercise('we', 'Wrist extensions'));
    await applySingleSideDefaults();
    expect((await db.exercises.get('we'))!.unilateral).toBe(true);
    await setExerciseSides('we', { unilateral: false });
    await applySingleSideDefaults();
    expect((await db.exercises.get('we'))!.unilateral).toBe(false);
  });
});

describe('side mode in workouts', () => {
  it('left only: a new workout gets only left rows; both brings R back', async () => {
    await db.exercises.put(exercise('hc', 'hammer curls'));
    const tid = await templateWith('hc', 2, 10);
    await setExerciseSides('hc', { unilateral: true, sideMode: 'L' });

    const s1 = await startSession(tid);
    expect(setsOf(s1, 'hc').map((s) => s.side)).toEqual(['L', 'L']);

    // Template keeps its pairs.
    const t = (await db.templates.get(tid))!;
    expect(t.sections.find((s) => s.kind === 'primary')!.groups[0].members[0].sets).toHaveLength(4);

    // Switching week type keeps one side too.
    const switched = await setSessionWeekType(s1.id, 'deload');
    expect(setsOf(switched, 'hc').every((s) => s.side === 'L')).toBe(true);

    await finishSession(s1.id, { overallEffort: 7, endingFatigue: 5 });
    await setExerciseSides('hc', { unilateral: true });
    const s2 = await startSession(tid);
    expect(setsOf(s2, 'hc').map((s) => s.side)).toEqual(['L', 'R', 'L', 'R']);
  });

  it('right only gives right rows', async () => {
    await db.exercises.put(exercise('hc', 'hammer curls'));
    const tid = await templateWith('hc', 3, 10);
    await setExerciseSides('hc', { unilateral: true, sideMode: 'R' });
    expect(setsOf(await startSession(tid), 'hc').map((s) => s.side)).toEqual(['R', 'R', 'R']);
  });

  it('a bilateral exercise ignores side mode', async () => {
    await db.exercises.put(exercise('b', 'Bench', { sideMode: 'L' }));
    const tid = await templateWith('b', 2, 40);
    expect(setsOf(await startSession(tid), 'b').map((s) => s.side)).toEqual([undefined, undefined]);
  });

  it('adding a set to left-only work adds one left row', () => {
    const member = {
      exerciseId: 'hc',
      intensity: 7,
      restAfterSec: 60,
      sets: [{ target: reps(10), load: kg(5), side: 'L' as const, done: true }],
    };
    expect(withExtraSet(member).sets.map((s) => s.side)).toEqual(['L', 'L']);
  });
});

describe('history stays as it was logged', () => {
  it('workouts before the switch keep their markdown; later ones read per side', async () => {
    await db.exercises.put(exercise('we', 'Wrist extensions'));
    const tid = await templateWith('we', 1, 10);
    const before = await startSession(tid);
    await finishSession(before.id, { overallEffort: 7, endingFatigue: 5 });
    const done = (await db.sessions.get(before.id))!;
    const template = (await db.templates.get(tid))!;
    const mdBefore = sessionToMarkdown(done, template.name, new Map([['we', (await db.exercises.get('we'))!]]));

    await setExerciseSides('we', { unilateral: true });
    const after = (await db.exercises.get('we'))!;
    expect(after.unilateralSince).toBeGreaterThanOrEqual(done.startedAt);
    const mdAfter = sessionToMarkdown(done, template.name, new Map([['we', after]]));
    expect(mdAfter).toBe(mdBefore);
  });
});
