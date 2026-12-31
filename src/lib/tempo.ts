// Lifting tempo: four numbers, Eccentric–Pause–Concentric–Pause — seconds
// lowering, paused at the bottom, lifting, paused at the top. "X" is explosive.
//
// Deliberately optional. A normal tempo is never written down: the field is
// only filled in when the user changes it on purpose (a slow block, paused
// reps), so the presets cover those cases in one tap and Custom covers the rest.

export const TEMPO_LEGEND = 'seconds: down · pause · up · pause';

export interface TempoPreset {
  label: string;
  tempo: string;
}

export const TEMPO_PRESETS: TempoPreset[] = [
  { label: 'Slow down', tempo: '3-0-1-0' },
  { label: 'Pause at the bottom', tempo: '2-2-1-0' },
  { label: 'Slow and controlled', tempo: '3-1-3-0' },
];

const PART = /^(\d{1,2}|X)$/;

/** Normalise "3110", "3-1-1-0", "3 1 1 0" or "31X0" to "3-1-1-0"; null if it
 *  is not four parts. Digits run together are read one per part. */
export function normaliseTempo(input: string): string | null {
  const raw = input.trim().toUpperCase();
  if (!raw) return null;
  const parts = /[\s\-–.,/:]/.test(raw) ? raw.split(/[\s\-–.,/:]+/).filter(Boolean) : raw.split('');
  if (parts.length !== 4 || !parts.every((p) => PART.test(p))) return null;
  return parts.map((p) => (p === 'X' ? 'X' : String(Number(p)))).join('-');
}

/** "slow down 3-0-1-0" for a preset, else the bare digits. */
export function describeTempo(tempo: string): string {
  const preset = TEMPO_PRESETS.find((p) => p.tempo === tempo);
  return preset ? `${preset.label.toLowerCase()} ${tempo}` : `tempo ${tempo}`;
}
