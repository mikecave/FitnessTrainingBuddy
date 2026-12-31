import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../data/db';
import { createExercise, createTemplate, getTemplate, listTemplates, logTextWorkout } from '../data/repo';
import { describeSets, sanitizeParsed, type ParsedSet, type ParsedWorkout } from './textLog';

const set = (over: Partial<ParsedSet>): ParsedSet => ({ reps: null, seconds: null, kg: null, bodyweight: false, side: null, ...over });

function workout(over: Partial<ParsedWorkout>): ParsedWorkout {
  return { date: null, templateId: null, durationMin: null, overallEffort: null, notes: null, exercises: [], ...over };
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('sanitizeParsed', () => {
  it('drops malformed fields instead of trusting them', () => {
    const out = sanitizeParsed({
      date: 'yesterday',
      templateId: '',
      durationMin: -5,
      overallEffort: 14,
      notes: '  ',
      exercises: [
        { exerciseId: null, name: 'Bench', isCardio: false, note: null, sets: [{ reps: 8, kg: 60, bodyweight: false, side: 'X' }] },
        { name: '', sets: [] },
        { name: 'Plank', sets: [] },
      ],
    });
    expect(out).toEqual({
      date: null,
      templateId: null,
      durationMin: null,
      overallEffort: null,
      notes: null,
      exercises: [
        { exerciseId: null, name: 'Bench', isCardio: false, note: null, sets: [set({ reps: 8, kg: 60 })] },
        // A named movement with no sets still logs, as one loose set.
        { exerciseId: null, name: 'Plank', isCardio: false, note: null, sets: [set({})] },
      ],
    });
  });

  it('rejects a body with no exercise list', () => {
    expect(sanitizeParsed({ ok: true })).toBeNull();
    expect(sanitizeParsed('nope')).toBeNull();
  });
});

describe('describeSets', () => {
  it('collapses identical sets and names bodyweight, time and sides', () => {
    expect(describeSets([set({ reps: 8, kg: 60 }), set({ reps: 8, kg: 60 }), set({ reps: 6, kg: 65 })])).toBe(
      '2 × 8 @ 60kg, 6 @ 65kg',
    );
    expect(describeSets([set({ reps: 5, bodyweight: true, kg: 10 })])).toBe('5 @ bw+10kg');
    expect(describeSets([set({ seconds: 1800 }), set({ seconds: 45 })])).toBe('30 min, 45s');
    expect(describeSets([set({ reps: 10, side: 'L' }), set({ reps: 10, side: 'R' })])).toBe('10 L, 10 R');
  });
});

describe('logTextWorkout', () => {
  it('saves a done session under a hidden Quick log template, creating unknown exercises', async () => {
    const bench = await createExercise({ name: 'Bench Press', category: 'strength', unilateral: false });
    const session = await logTextWorkout(
      workout({
        date: '2026-10-10',
        overallEffort: 8,
        notes: 'short on time',
        exercises: [
          { exerciseId: bench.id, name: 'Bench Press', isCardio: false, note: null, sets: [set({ reps: 8, kg: 60 }), set({ reps: 8, kg: 60 })] },
          { exerciseId: null, name: 'Weighted Dips', isCardio: false, note: 'slow', sets: [set({ reps: 6, bodyweight: true, kg: 10 })] },
          { exerciseId: null, name: 'Row Erg', isCardio: true, note: null, sets: [set({ seconds: 600 })] },
        ],
      }),
    );

    expect(session.status).toBe('done');
    expect(session.date).toBe('2026-10-10');
    expect(session.overallEffort).toBe(8);
    expect(session.notes).toBe('short on time');

    const template = await getTemplate(session.templateId);
    expect(template?.name).toBe('Quick log');
    expect(template?.hidden).toBe(true);

    const members = session.sections[0].groups.map((g) => g.members[0]);
    expect(members[0].exerciseId).toBe(bench.id);
    expect(members[0].intensity).toBe(8);
    expect(members[0].sets[0]).toMatchObject({ target: { type: 'reps', reps: 8 }, load: { type: 'kg', kg: 60 }, actualReps: 8, done: true });
    expect(members[1].variationNote).toBe('slow');
    expect(members[1].sets[0].load).toEqual({ type: 'bw_plus_kg', kg: 10 });
    expect(members[2].sets[0]).toMatchObject({ target: { type: 'duration', seconds: 600 }, actualSeconds: 600 });

    const created = await db.exercises.get(members[2].exerciseId);
    expect(created).toMatchObject({ name: 'Row Erg', category: 'cardio' });
  });

  it('reuses the Quick log template and matches a known name returned without an id', async () => {
    const squat = await createExercise({ name: 'Back Squat', category: 'strength', unilateral: false });
    const a = await logTextWorkout(workout({ exercises: [{ exerciseId: null, name: 'back squat', isCardio: false, note: null, sets: [set({ reps: 5, kg: 100 })] }] }));
    const b = await logTextWorkout(workout({ exercises: [{ exerciseId: null, name: 'Back Squat', isCardio: false, note: null, sets: [set({ reps: 5, kg: 100 })] }] }));
    expect(a.templateId).toBe(b.templateId);
    expect(a.sections[0].groups[0].members[0].exerciseId).toBe(squat.id);
    expect((await db.exercises.toArray()).filter((e) => e.name.toLowerCase() === 'back squat')).toHaveLength(1);
    expect((await listTemplates()).filter((t) => t.name === 'Quick log')).toHaveLength(1);
  });

  it('files the session under a template the text named', async () => {
    const upper = await createTemplate({ name: 'Upper Body 1', kind: 'gym' });
    const session = await logTextWorkout(
      workout({ templateId: upper.id, exercises: [{ exerciseId: null, name: 'Curl', isCardio: false, note: null, sets: [set({ reps: 10, kg: 12 })] }] }),
    );
    expect(session.templateId).toBe(upper.id);
  });

  it('refuses an empty workout', async () => {
    await expect(logTextWorkout(workout({}))).rejects.toThrow('No exercises');
  });
});
