// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import type { Archetype, Level } from '../types';
import {
  TEMPLATES, layoutWeek, runMix, runPlacementOk, splitFor, strengthTemplates, structureFor, trainingWeekdays,
} from './split';

const ARCHETYPES: Archetype[] = ['hybrid', 'strength', 'hypertrophy', 'general', 'endurance', 'calisthenics'];
const DAYS = [2, 3, 4, 5, 6] as const;

describe('splitFor', () => {
  it('hybrid per the table', () => {
    expect(DAYS.map((d) => splitFor('hybrid', d))).toEqual([
      { strengthDays: 1, runDays: 1 }, { strengthDays: 2, runDays: 1 }, { strengthDays: 2, runDays: 2 },
      { strengthDays: 3, runDays: 2 }, { strengthDays: 4, runDays: 2 },
    ]);
  });
  it('endurance per the table', () => {
    expect(splitFor('endurance', 3)).toEqual({ strengthDays: 1, runDays: 2 });
    expect(splitFor('endurance', 4)).toEqual({ strengthDays: 1, runDays: 3 });
    expect(splitFor('endurance', 5)).toEqual({ strengthDays: 2, runDays: 3 });
    expect(splitFor('endurance', 6)).toEqual({ strengthDays: 2, runDays: 4 });
  });
  it('others are all strength; general adds one easy run from 4 days', () => {
    for (const a of ['strength', 'hypertrophy', 'calisthenics'] as const) for (const d of DAYS) {
      expect(splitFor(a, d)).toEqual({ strengthDays: d, runDays: 0 });
    }
    expect(splitFor('general', 3)).toEqual({ strengthDays: 3, runDays: 0 });
    expect(splitFor('general', 4)).toEqual({ strengthDays: 3, runDays: 1 });
    expect(splitFor('general', 6)).toEqual({ strengthDays: 5, runDays: 1 });
  });
  it('strength + run days always add up', () => {
    for (const a of ARCHETYPES) for (const d of DAYS) {
      const s = splitFor(a, d);
      expect(s.strengthDays + s.runDays).toBe(d);
      expect(s.strengthDays).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('runMix', () => {
  it('hybrid: easy + quality, long at 5+ days', () => {
    expect(runMix('hybrid', 1, 3)).toEqual(['easy']);
    expect(runMix('hybrid', 2, 4)).toEqual(['easy', 'quality']);
    expect(runMix('hybrid', 2, 5)).toEqual(['quality', 'long']);
    expect(runMix('hybrid', 3, 6)).toEqual(['easy', 'quality', 'long']);
  });
  it('endurance: one long run, one quality from 3 runs, the rest easy', () => {
    expect(runMix('endurance', 3, 4)).toEqual(['easy', 'quality', 'long']);
    expect(runMix('endurance', 4, 6).filter((k) => k === 'long')).toHaveLength(1);
    expect(runMix('endurance', 4, 6).filter((k) => k === 'quality')).toHaveLength(1);
    expect(runMix('general', 1, 4)).toEqual(['easy']);
    expect(runMix('strength', 0, 4)).toEqual([]);
  });
});

describe('templates', () => {
  it('full-body A/B alternate and flip each week', () => {
    expect(strengthTemplates(2)).toEqual(['full_a', 'full_b']);
    expect(strengthTemplates(3)).toEqual(['full_a', 'full_b', 'full_a']);
    expect(strengthTemplates(3, 1)).toEqual(['full_b', 'full_a', 'full_b']);
    expect(strengthTemplates(1, 0)).toEqual(['full_a']);
    expect(strengthTemplates(1, 1)).toEqual(['full_b']);
  });
  it('4 = upper/lower x2, 5 = upper/lower/push/pull/legs, 6 = ppl x2', () => {
    expect(strengthTemplates(4)).toEqual(['upper_a', 'lower_a', 'upper_b', 'lower_b']);
    expect(strengthTemplates(5)).toEqual(['upper_a', 'lower_a', 'push_a', 'pull_a', 'legs_a']);
    expect(strengthTemplates(6)).toEqual(['push_a', 'pull_a', 'legs_a', 'push_b', 'pull_b', 'legs_b']);
  });
  it('mains come before accessories in every template', () => {
    for (const t of Object.values(TEMPLATES)) {
      const firstAcc = t.entries.findIndex((e) => e.role === 'accessory');
      const lastMain = t.entries.map((e) => e.role).lastIndexOf('main');
      expect(lastMain).toBeLessThan(firstAcc);
    }
  });
  it('lower-body load flags', () => {
    expect(TEMPLATES.full_a!.lowerBodyLoad).toBe('heavy');
    expect(TEMPLATES.upper_a!.lowerBodyLoad).toBe('none');
    expect(TEMPLATES.lower_a!.lowerBodyLoad).toBe('heavy');
    expect(TEMPLATES.push_a!.lowerBodyLoad).toBe('none');
  });
  it('every week covers the required patterns when a program uses the weekly templates', () => {
    const need = ['squat', 'hinge', 'h_push', 'v_push', 'h_pull', 'v_pull', 'core'];
    for (const n of [2, 3, 4, 5, 6]) {
      for (const wk of [0, 1]) {
        const pats = new Set(strengthTemplates(n, wk).flatMap((t) => TEMPLATES[t]!.entries.map((e) => e.pattern)));
        for (const p of need) expect(pats.has(p as never), `${n} days week ${wk} has ${p}`).toBe(true);
      }
    }
    const one = new Set([0, 1].flatMap((wk) => strengthTemplates(1, wk).flatMap((t) => TEMPLATES[t]!.entries.map((e) => e.pattern))));
    for (const p of need) expect(one.has(p as never)).toBe(true);     // 1 strength day covers everything across 2 weeks
  });
  it('structureFor adds warm-up, skill and conditioning', () => {
    const s = structureFor('upper_a', { archetype: 'calisthenics', skillPattern: 'v_pull' });
    expect(s[0]).toEqual({ pattern: 'mobility', role: 'warmup' });
    expect(s[1]).toEqual({ pattern: 'v_pull', role: 'skill' });
    expect(s[s.length - 1]!.role).toBe('conditioning');
    expect(structureFor('lower_a', { archetype: 'strength', skillPattern: 'v_pull' }).some((e) => e.role === 'skill')).toBe(false);
    expect(structureFor('lower_a', { archetype: 'strength' }).some((e) => e.role === 'conditioning')).toBe(false);
    expect(() => structureFor('nope', { archetype: 'strength' })).toThrow();
  });
});

describe('trainingWeekdays', () => {
  it('honours preferred days', () => {
    expect(trainingWeekdays(3, [1, 3, 5])).toEqual([1, 3, 5]);
    expect(trainingWeekdays(2, [0, 2, 4, 6])).toHaveLength(2);
    expect(trainingWeekdays(3, [2])).toContain(2);
  });
  it('spreads days when no preference', () => {
    const d = trainingWeekdays(3);
    expect(d).toHaveLength(3);
    const gaps = d.map((x, i) => ((d[(i + 1) % 3]! - x + 7) % 7) || 7);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(3);
  });
  it('beginners avoid 4 in a row', () => {
    const d = trainingWeekdays(5, [], 'beginner');
    const set = new Set(d);
    let run = 0, best = 0;
    for (let i = 0; i < 14; i++) { if (set.has(i % 7)) { run++; best = Math.max(best, run); } else run = 0; }
    expect(best).toBeLessThanOrEqual(3);
  });
});

describe('runPlacementOk', () => {
  it('rejects the day before, of and after a heavy day (cyclic)', () => {
    expect(runPlacementOk(2, [2])).toBe(false);
    expect(runPlacementOk(1, [2])).toBe(false);
    expect(runPlacementOk(3, [2])).toBe(false);
    expect(runPlacementOk(4, [2])).toBe(true);
    expect(runPlacementOk(6, [0])).toBe(false);
    expect(runPlacementOk(0, [6])).toBe(false);
    expect(runPlacementOk(3, [])).toBe(true);
  });
});

describe('layoutWeek', () => {
  const levels: Level[] = ['beginner', 'intermediate', 'advanced'];
  const prefs: (number[] | undefined)[] = [undefined, [0, 2, 4], [1, 3, 5], [0, 1, 2, 3, 4], [5, 6], [0, 3]];
  for (const a of ARCHETYPES) for (const d of DAYS) for (const l of levels) {
    it(`${a} ${d}d ${l}: counts, heavy-leg separation`, () => {
      for (const pref of prefs) for (const weekIndex of [0, 1]) {
        const lay = layoutWeek({ archetype: a, level: l, daysPerWeek: d, preferredDays: pref, weekIndex });
        expect(lay.days).toHaveLength(7);
        const s = splitFor(a, d);
        const train = lay.days.filter((x) => x.type !== 'rest');
        expect(train).toHaveLength(d);
        expect(lay.days.filter((x) => x.type === 'strength')).toHaveLength(s.strengthDays);
        expect(lay.days.filter((x) => x.type === 'run')).toHaveLength(s.runDays);
        const heavy = lay.days.filter((x) => x.type === 'strength' && x.lowerBodyLoad === 'heavy').map((x) => x.weekday);
        for (const r of lay.days.filter((x) => x.type === 'run' && x.run !== 'easy' && x.run !== 'recovery' && x.run !== 'run_walk')) {
          expect(runPlacementOk(r.weekday, heavy), `${a} ${d} run on ${r.weekday} heavy ${heavy}`).toBe(true);
        }
        lay.downgraded.forEach((dg) => {
          expect(dg.to).toBe('easy');
          expect(lay.days[dg.weekday]!.run).toBe('easy');
        });
        if (pref && pref.length === d) expect(train.map((x) => x.weekday)).toEqual([...pref].sort((x, y) => x - y));
      }
    });
  }

  it('hybrid 4 days: two quality-capable arrangements exist without downgrades on default days', () => {
    const lay = layoutWeek({ archetype: 'hybrid', level: 'intermediate', daysPerWeek: 4 });
    expect(lay.downgraded).toEqual([]);
    expect(lay.days.filter((d) => d.run === 'tempo')).toHaveLength(1);
  });

  it('forced downgrade: Mon-Fri leaves the quality run next to a heavy leg day, the long run fits on Friday', () => {
    const lay = layoutWeek({ archetype: 'hybrid', level: 'intermediate', daysPerWeek: 5, preferredDays: [0, 1, 2, 3, 4] });
    expect(lay.downgraded).toEqual([{ weekday: 3, from: 'tempo', to: 'easy' }]);
    expect(lay.days.filter((d) => d.type === 'run').map((d) => d.run)).toEqual(['easy', 'long']);
  });

  it('a single run day is easy and may sit anywhere', () => {
    const lay = layoutWeek({ archetype: 'hybrid', level: 'intermediate', daysPerWeek: 3, preferredDays: [0, 1, 2] });
    expect(lay.days.filter((d) => d.type === 'run').map((d) => d.run)).toEqual(['easy']);
    expect(lay.downgraded).toEqual([]);
  });

  it('is deterministic and uses the requested quality kind', () => {
    const a = layoutWeek({ archetype: 'endurance', level: 'intermediate', daysPerWeek: 5, qualityKind: 'intervals' });
    const b = layoutWeek({ archetype: 'endurance', level: 'intermediate', daysPerWeek: 5, qualityKind: 'intervals' });
    expect(a).toEqual(b);
    expect(a.days.some((d) => d.run === 'intervals')).toBe(true);
  });

  it('hybrid: 4 days gives 2 strength + easy + quality away from legs', () => {
    const lay = layoutWeek({ archetype: 'hybrid', level: 'intermediate', daysPerWeek: 4, preferredDays: [0, 2, 4, 5] });
    expect(lay.days.filter((d) => d.type === 'strength').map((d) => d.template)).toEqual(['full_a', 'full_b']);
    expect(lay.days.filter((d) => d.type === 'run').map((d) => d.run).sort()).toEqual(['easy', 'tempo']);
  });
});
