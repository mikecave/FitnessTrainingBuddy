// The exercise library: every saved exercise, to rename, re-type or mark as
// single-side outside a workout. Changes apply everywhere the exercise
// appears, since templates and history all refer to it by id.
//
// Cardio activities are left out: they have their own list on the
// "Log cardio / yoga / other" screen.

import { useEffect, useState } from 'react';
import { listExercises, updateExercise } from '../data/repo';
import type { Category, Exercise } from '../data/types';
import { CATEGORIES } from '../components/AddExercise';

function ExerciseEditor({
  exercise,
  library,
  onDone,
}: {
  exercise: Exercise;
  library: Exercise[];
  onDone: (saved: boolean) => void;
}) {
  const [name, setName] = useState(exercise.name);
  const [category, setCategory] = useState<Category>(exercise.category);
  const [unilateral, setUnilateral] = useState(!!exercise.unilateral);
  const trimmed = name.trim();
  const clash = library.find(
    (e) => e.id !== exercise.id && e.name.trim().toLowerCase() === trimmed.toLowerCase(),
  );

  async function save() {
    if (!trimmed || clash) return;
    await updateExercise(exercise.id, { name: trimmed, category, unilateral });
    onDone(true);
  }

  return (
    <div className="rounded-xl bg-slate-800 p-3">
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-label="Exercise name"
        className="mb-2 w-full rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold"
      />
      {clash && <p className="mb-2 text-xs text-rose-300">There is already an exercise called {clash.name}.</p>}
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as Category)}
          aria-label="Type"
          className="rounded-lg bg-slate-900 px-2 py-2 text-sm"
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input type="checkbox" checked={unilateral} onChange={(e) => setUnilateral(e.target.checked)} />
          single-side
        </label>
      </div>
      {unilateral !== !!exercise.unilateral && (
        <p className="mb-3 text-xs text-slate-500">
          Single-side changes how new sets are laid out (L and R rows); workouts already logged stay as they were.
        </p>
      )}
      <div className="flex gap-2">
        <button
          onClick={() => void save()}
          disabled={!trimmed || !!clash}
          className="flex-1 rounded-lg bg-sky-600 py-2 text-sm font-semibold disabled:opacity-40"
        >
          Save
        </button>
        <button onClick={() => onDone(false)} className="flex-1 rounded-lg bg-slate-700 py-2 text-sm">
          Cancel
        </button>
      </div>
    </div>
  );
}

export default function Exercises({ onBack }: { onBack: () => void }) {
  const [library, setLibrary] = useState<Exercise[] | null>(null);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);

  async function reload() {
    const all = await listExercises();
    setLibrary(all.filter((e) => e.category !== 'cardio').sort((a, b) => a.name.localeCompare(b.name)));
  }

  useEffect(() => {
    void reload();
  }, []);

  if (library === null) return null;
  const q = query.trim().toLowerCase();
  const shown = q ? library.filter((e) => e.name.toLowerCase().includes(q) || e.category.includes(q)) : library;

  return (
    <div>
      <button onClick={onBack} className="mb-4 text-sm text-sky-400">
        ← Home
      </button>
      <h1 className="mb-1 text-2xl font-bold">Exercises</h1>
      <p className="mb-4 text-sm text-slate-400">
        Tap one to rename it or change its type. Changes apply everywhere it is used.
      </p>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search"
        aria-label="Search exercises"
        className="mb-3 w-full rounded-lg bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500"
      />
      <div className="flex flex-col gap-1.5">
        {shown.map((e) =>
          editing === e.id ? (
            <ExerciseEditor
              key={e.id}
              exercise={e}
              library={library}
              onDone={(saved) => {
                setEditing(null);
                if (saved) void reload();
              }}
            />
          ) : (
            <button
              key={e.id}
              onClick={() => setEditing(e.id)}
              className="flex items-center justify-between gap-3 rounded-xl bg-slate-900 px-3 py-2.5 text-left active:bg-slate-800"
            >
              <span className="min-w-0 truncate text-sm font-medium">{e.name}</span>
              <span className="shrink-0 text-xs text-slate-500">
                {e.category}
                {e.unilateral ? ' · single-side' : ''}
              </span>
            </button>
          ),
        )}
        {shown.length === 0 && <p className="py-4 text-center text-sm text-slate-500">No matches.</p>}
      </div>
    </div>
  );
}
