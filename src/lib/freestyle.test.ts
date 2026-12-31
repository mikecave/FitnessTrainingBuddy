import { describe, expect, it } from 'vitest';
import type { Exercise, Session } from '../data/types';
import { lastPerformance, matchExercise, memberFromHistory, splitExerciseList } from './freestyle';

const ex = (id: string, name: string, over: Partial<Exercise> = {}): Exercise => ({
  id,
  userId: 'user',
  name,
  category: 'strength',
  unilateral: false,
  defaultIntensity: 7,
  updatedAt: 0,
  ...over,
});

const library = [
  ex('belt', 'Belt squat'),
  ex('chest', 'Chest press (machine)'),
  ex('kick', 'Tricep kickback machine'),
  ex('squat', 'Back squat'),
  ex('bike', 'Indoor bike', { category: 'cardio' }),
];

describe('splitExerciseList', () => {
  it('splits on commas, new lines and a spoken "and", dropping bullets and repeats', () => {
    expect(splitExerciseList('belt squat, chest press machine\n- tricep kickback and plank, Belt squat')).toEqual([
      'belt squat',
      'chest press machine',
      'tricep kickback',
      'plank',
    ]);
  });
});

describe('matchExercise', () => {
  it('matches exactly, ignoring case and punctuation', () => {
    expect(matchExercise('BELT SQUAT', library)?.id).toBe('belt');
    expect(matchExercise('chest press machine', library)?.id).toBe('chest');
  });

  it('matches a shorter or longer name for the same movement, plural or not', () => {
    expect(matchExercise('tricep kickbacks', library)?.id).toBe('kick');
    expect(matchExercise('chest press', library)?.id).toBe('chest');
  });

  it('leaves a name with no good match unmatched, rather than guessing', () => {
    expect(matchExercise('squat', library)).toBeUndefined(); // Belt or Back squat? A tie, so neither
    expect(matchExercise('lat pulldown', library)).toBeUndefined();
    expect(matchExercise('bike', library)).toBeUndefined(); // cardio is not a gym exercise
  });
});

describe('lastPerformance / memberFromHistory', () => {
  const session = (id: string, date: string, reps: number, kg: number): Session => ({
    id,
    userId: 'user',
    templateId: 't',
    date,
    startedAt: 0,
    status: 'done',
    updatedAt: 0,
    sections: [
      {
        kind: 'primary',
        logging: 'tracked',
        groups: [
          {
            members: [
              {
                exerciseId: 'belt',
                intensity: 8,
                restAfterSec: 120,
                tempo: '3-0-1-0',
                sets: [
                  { target: { type: 'reps', reps: 10 }, load: { type: 'kg', kg }, actualReps: reps, done: true },
                  { target: { type: 'reps', reps: 10 }, load: { type: 'kg', kg }, done: false },
                ],
              },
            ],
          },
        ],
      },
    ],
  });

  it('pre-fills from the newest workout: its loads, the reps achieved, intensity, rest and tempo', () => {
    const prior = lastPerformance([session('new', '2026-11-20', 8, 60), session('old', '2026-11-01', 10, 50)], 'belt');
    const m = memberFromHistory(library[0], prior);
    expect(m).toMatchObject({ exerciseId: 'belt', intensity: 8, restAfterSec: 120, tempo: '3-0-1-0', addedAdHoc: true });
    // Only the set actually lifted carries; its achieved reps are the new target.
    expect(m.sets).toEqual([{ target: { type: 'reps', reps: 8 }, load: { type: 'kg', kg: 60 }, done: false }]);
  });

  it('starts a never-done exercise at 3 × 10 with a kg box to fill', () => {
    const m = memberFromHistory(library[1], undefined);
    expect(m.sets).toHaveLength(3);
    expect(m.sets[0]).toEqual({ target: { type: 'reps', reps: 10 }, load: { type: 'kg', kg: 0 }, done: false });
  });
});
