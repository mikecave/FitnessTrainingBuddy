import { describe, expect, it } from 'vitest';
import { describeTempo, normaliseTempo } from './tempo';

describe('normaliseTempo', () => {
  it('reads run-together digits, separators and X for explosive', () => {
    expect(normaliseTempo('3110')).toBe('3-1-1-0');
    expect(normaliseTempo(' 3 1 1 0 ')).toBe('3-1-1-0');
    expect(normaliseTempo('4-0-x-0')).toBe('4-0-X-0');
    expect(normaliseTempo('10-0-1-0')).toBe('10-0-1-0');
  });

  it('rejects anything that is not four parts', () => {
    expect(normaliseTempo('')).toBeNull();
    expect(normaliseTempo('311')).toBeNull();
    expect(normaliseTempo('3-1-1-0-2')).toBeNull();
    expect(normaliseTempo('slow')).toBeNull();
  });
});

describe('describeTempo', () => {
  it('names presets and falls back to the digits', () => {
    expect(describeTempo('3-0-1-0')).toBe('slow down 3-0-1-0');
    expect(describeTempo('4-0-1-0')).toBe('tempo 4-0-1-0');
  });
});
