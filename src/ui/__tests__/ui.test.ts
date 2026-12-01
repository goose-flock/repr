// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import { formatNumber } from '@goose/ui-native/logic';
import { blockHeaderText, formatResult, slabLabel } from '../logic';

// The generic kit tests (fit rule, egg state, rest clock, spoken label, tokens) moved with the code into
// @goose/ui-native and @goose/tokens. What is left here is Repr's own wording.

describe('slab label and result', () => {
  it('names what one tap does', () => {
    expect(slabLabel({ kind: 'log', set: 3 })).toBe('Log set 3');
    expect(slabLabel({ kind: 'log', set: 2, letter: 'A' })).toBe('Log 2A');
    expect(slabLabel({ kind: 'start' })).toBe('Start');
    expect(slabLabel({ kind: 'save' })).toBe('Save');
    expect(slabLabel({ kind: 'save', next: 'Fri, easy run 6 km' })).toBe('Save · next is Fri, easy run 6 km');
  });
  it('formats results', () => {
    expect(formatResult({ load: 100, reps: 5 })).toBe('100 × 5');
    expect(formatResult({ load: 102.5, reps: 5 })).toBe('102.5 × 5');
    expect(formatResult({ load: 'BW', reps: 8 })).toBe('BW × 8');
    expect(formatResult({ load: null, reps: 8 })).toBe('BW × 8');
    expect(formatNumber(100.0)).toBe('100');
  });
});

describe('block header', () => {
  it('matches the spec examples', () => {
    expect(blockHeaderText({ kind: 'straight', sets: 4, reps: 5 }, 1)).toBe('01 · STRAIGHT SETS · 4 × 5');
    expect(blockHeaderText({ kind: 'straight', sets: 3, reps: null }, 1)).toBe('01 · STRAIGHT SETS · 3 SETS');
    expect(blockHeaderText({ kind: 'straight', sets: 3, reps: '–' }, 1)).toBe('01 · STRAIGHT SETS · 3 SETS');
    expect(blockHeaderText({ kind: 'superset', rounds: 3 }, 2)).toBe('02 · SUPERSET · 3 ROUNDS');
    expect(blockHeaderText({ kind: 'intervals', rounds: 8, work: '1:00', rest: '0:30' }, 3)).toBe(
      '03 · INTERVALS · 8 × 1:00 / 0:30',
    );
    expect(blockHeaderText({ kind: 'run', km: 5, app: 'runr' })).toBe('RUN · 5 KM · IN RUNR');
  });
});
