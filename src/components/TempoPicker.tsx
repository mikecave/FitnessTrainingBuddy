import { useState } from 'react';
import { normaliseTempo, TEMPO_LEGEND, TEMPO_PRESETS } from '../lib/tempo';

/** Pick a tempo for one exercise: Normal (none), a preset, or four custom
 *  numbers. One tap for the usual cases; the legend is always on show because
 *  the order of the four numbers is easy to forget. */
export default function TempoPicker({
  value,
  onChange,
  onClose,
}: {
  value: string | undefined;
  onChange: (tempo: string | undefined) => void;
  onClose: () => void;
}) {
  const isPreset = !value || TEMPO_PRESETS.some((p) => p.tempo === value);
  const [custom, setCustom] = useState(isPreset ? '' : (value ?? ''));
  const parsed = normaliseTempo(custom);

  const choose = (tempo: string | undefined) => {
    onChange(tempo);
    onClose();
  };
  const chip = (active: boolean) =>
    `rounded-lg px-3 py-2 text-left text-sm ${active ? 'bg-sky-600 font-semibold' : 'bg-slate-800 active:bg-slate-700'}`;

  return (
    <div className="mt-2 rounded-xl border border-slate-700 bg-slate-900 p-3">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold">Tempo</span>
        <span className="text-[11px] text-slate-500">{TEMPO_LEGEND}</span>
      </div>
      <div className="flex flex-col gap-1.5">
        <button onClick={() => choose(undefined)} className={chip(!value)}>
          Normal
        </button>
        {TEMPO_PRESETS.map((p) => (
          <button key={p.tempo} onClick={() => choose(p.tempo)} className={chip(value === p.tempo)}>
            {p.label} <span className="ml-1 font-mono text-slate-400">{p.tempo}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <input
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          inputMode="numeric"
          placeholder="Custom, e.g. 4010"
          aria-label="Custom tempo"
          className="min-w-0 flex-1 rounded-lg bg-slate-800 px-3 py-2 font-mono text-base placeholder:font-sans placeholder:text-slate-500"
        />
        <button
          onClick={() => parsed && choose(parsed)}
          disabled={!parsed}
          className="shrink-0 rounded-lg bg-sky-600 px-3 py-2 text-sm font-semibold disabled:opacity-40"
        >
          Use{parsed ? ` ${parsed}` : ''}
        </button>
      </div>
      <button onClick={onClose} className="mt-2 text-xs text-slate-500">
        Cancel
      </button>
    </div>
  );
}
