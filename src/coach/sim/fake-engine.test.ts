// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Spot checks on the local fake itself: it is the reference the properties were proven against, so its own rules
// (docs/COACH.md section 4) get direct tests.
import { describe, expect, it } from 'vitest';
import { athleteById } from './athletes';
import { SIM_START, DAY, HOUR, estimateSessionMinutes, hardSets, isRest, isRun, isSession, meanRir } from './api';
import { explain, fakeWorld, type FS } from './fake-engine';
import { FAKE_POOL } from './fake-pool';
import type { CheckIn, Performance, Program, SessionPlan } from '../types';

const world = fakeWorld();
const eng = world.engine;
const make = (id: number, seed = 1) => {
  const a = athleteById(id);
  return eng.createProgram({ goal: a.goal, assessment: a.assessment, history: [], pool: world.pool as never, ladders: world.ladders, seed });
};
const stateOf = (p: Program, hist: Performance[] = [], ci: CheckIn[] = []) => eng.deriveState(p, hist, [], ci);
const nowOf = (day: number) => SIM_START + day * DAY + 7 * HOUR;

describe('createProgram', () => {
  it('is deterministic and gives one concrete block of four weeks, the last a deload', () => {
    expect(make(1)).toEqual(make(1));
    const p = make(3);
    expect(p.blocks).toHaveLength(1);
    expect(p.blocks[0]!.weeks.map((w) => w.kind)).toEqual(['loading', 'loading', 'loading', 'deload']);
    const [w0, , , w3] = p.blocks[0]!.weeks;
    const sets = (w: typeof w0) => w!.days.reduce((n, d) => n + (d.session ? hardSets(d.session) : 0), 0);
    expect(sets(w3)).toBeLessThan(sets(w0) * 0.8);
  });

  it('splits the week the way 4.2 says', () => {
    const count = (p: Program, t: string) => p.blocks[0]!.weeks[0]!.days.filter((d) => d.type === t).length;
    expect([count(make(1), 'strength'), count(make(1), 'run')]).toEqual([2, 2]); // hybrid, 4 days
    expect([count(make(5), 'strength'), count(make(5), 'run')]).toEqual([2, 3]); // endurance, 5 days
    expect([count(make(3), 'strength'), count(make(3), 'run')]).toEqual([4, 0]); // strength, 4 days
    expect([count(make(2), 'strength'), count(make(2), 'run')]).toEqual([3, 0]); // general, 3 days
  });

  it('keeps quality and long runs a day clear of heavy lower-body days', () => {
    for (const id of [1, 5, 6]) {
      const days = make(id).blocks[0]!.weeks[0]!.days;
      days.forEach((d, i) => {
        if (d.type !== 'run' || !['tempo', 'intervals', 'long'].includes(d.run!.kind)) return;
        expect(days[(i + 6) % 7]!.lowerBodyLoad).not.toBe('heavy');
        expect(days[(i + 1) % 7]!.lowerBodyLoad).not.toBe('heavy');
      });
    }
  });

  it('uses only listed equipment and respects an avoid limit', () => {
    const hybrid = make(1);
    const moves = new Set(hybrid.blocks[0]!.slots.map((s) => s.moveId));
    for (const id of moves) expect(FAKE_POOL.find((m) => m.id === id)!.equipment.every((e) => ['none', 'pullup_bar', 'rings', 'jump_rope'].includes(e))).toBe(true);
    for (const s of make(6).blocks[0]!.slots) expect(FAKE_POOL.find((m) => m.id === s.moveId)!.stresses).not.toContain('knee');
  });

  it('honours preferred days', () => {
    const a = athleteById(2);
    const p = eng.createProgram({ goal: a.goal, assessment: { ...a.assessment, preferredDays: [1, 3, 5] }, history: [], pool: world.pool as never, ladders: world.ladders, seed: 1 });
    expect(p.blocks[0]!.weeks[0]!.days.filter((d) => d.type !== 'rest').map((d) => d.weekday)).toEqual([1, 3, 5]);
  });

  it('adds the hinge and row work the hybrid lacks', () => {
    const patterns = new Set(make(1).blocks[0]!.slots.map((s) => s.pattern));
    expect(patterns.has('hinge') && patterns.has('h_pull')).toBe(true);
  });
});

describe('planToday', () => {
  const hybrid = make(1);
  const state = stateOf(hybrid);
  const firstStrength = hybrid.blocks[0]!.weeks[0]!.days.find((d) => d.type === 'strength')!.weekday;
  const mon = (wd: number) => nowOf(wd);
  const plan = (before?: CheckIn) => eng.planToday(hybrid, state, before, mon(firstStrength)) as SessionPlan;
  const tap = (over: Partial<CheckIn>): CheckIn => ({ at: mon(firstStrength), scope: 'before', soreness: [], source: 'tap', ...over });

  it('returns a session, a run or a rest with an explanation', () => {
    const kinds = new Set<string>();
    for (let wd = 0; wd < 7; wd++) {
      const p = eng.planToday(hybrid, state, undefined, mon(wd));
      kinds.add(isSession(p) ? 's' : isRun(p) ? 'r' : isRest(p) ? 'rest' : '?');
      if (isRest(p)) expect(p.rest.text.length).toBeGreaterThan(5);
    }
    expect(kinds).toEqual(new Set(['s', 'r', 'rest']));
  });

  it('fits the time the athlete says they have', () => {
    const full = plan();
    const short = plan(tap({ timeAvailableMin: 25 }));
    expect(short.estMin).toBeLessThanOrEqual(25);
    expect(short.estMin).toBeLessThan(full.estMin);
    expect(short.items[0]!.moveId).toBe(full.items[0]!.moveId); // the first main lift is never dropped
    expect(estimateSessionMinutes(short)).toBeLessThanOrEqual(25.05);
  });

  it('readiness 2 is lighter with a higher RIR, readiness 1 offers recovery', () => {
    const base = plan();
    const low = plan(tap({ readiness: 2 }));
    expect(hardSets(low)).toBeLessThan(hardSets(base));
    expect(meanRir(low)).toBeGreaterThan(meanRir(base));
    expect(isRun(eng.planToday(hybrid, state, tap({ readiness: 1 }), mon(firstStrength)))).toBe(true);
  });

  it('soreness in a group trims the moves that load it', () => {
    const sore = plan(tap({ soreness: ['back', 'chest'] }));
    expect(hardSets(sore)).toBeLessThan(hardSets(plan()));
  });

  it('week 4 is a deload', () => {
    const wd = firstStrength;
    const loading = eng.planToday(hybrid, state, undefined, SIM_START + (0 * 7 + wd) * DAY) as SessionPlan;
    const deload = eng.planToday(hybrid, state, undefined, SIM_START + (3 * 7 + wd) * DAY) as SessionPlan;
    expect(hardSets(deload)).toBeLessThan(hardSets(loading));
    expect(meanRir(deload)).toBeGreaterThanOrEqual(meanRir(loading) + 1.9);
  });
});

describe('progression and check-ins (4.4, 4.5)', () => {
  const squatItem = (load: number) => ({ moveId: 'back-squat', role: 'main' as const, sets: 3, reps: [3, 6] as [number, number], rir: 2, restSec: 180, loadKg: load });
  const perf = (n: number, load: number, reps: number[]): Performance => ({
    sessionId: `s${n}`, at: SIM_START + n * DAY, moveId: 'back-squat', planned: squatItem(load),
    sets: reps.map((r) => ({ reps: r, loadKg: load, rpe: 8 })),
  });
  const barbell = make(3);
  const adaptWith = (perfs: Performance[], ci: CheckIn[] = []) => eng.adaptAfterSession(barbell, stateOf(barbell, perfs.slice(0, -1), ci.filter((c) => c.sessionId !== perfs[perfs.length - 1]!.sessionId)), [perfs[perfs.length - 1]!], ci.filter((c) => c.sessionId === perfs[perfs.length - 1]!.sessionId));

  it('adds one load step when every set reaches the top of the range, within the safe step', () => {
    const a = adaptWith([perf(0, 100, [6, 6, 6])]);
    expect(a).toEqual([expect.objectContaining({ kind: 'load', fromKg: 100, toKg: 102.5, scope: 'next_session' })]);
  });

  it('holds when the top was not reached, repeats the first miss, drops after the second', () => {
    expect(adaptWith([perf(0, 100, [5, 5, 4])])).toEqual([]);
    expect(adaptWith([perf(0, 100, [2, 2, 2])])).toEqual([]);
    const second = adaptWith([perf(0, 100, [2, 2, 2]), perf(2, 100, [2, 2, 2])]);
    expect(second).toEqual([expect.objectContaining({ kind: 'load', fromKg: 100, toKg: expect.any(Number) })]);
    const drop = second[0] as { fromKg: number; toKg: number };
    expect(drop.toKg).toBeLessThan(drop.fromKg);
    expect(drop.toKg).toBeGreaterThan(drop.fromKg * 0.9);
  });

  it('too_easy progresses now even below the top; pain steps back and never progresses', () => {
    const ex = (n: number, feel: CheckIn['feel']): CheckIn => ({ at: SIM_START + n * DAY, scope: 'exercise', sessionId: `s${n}`, moveId: 'back-squat', feel, soreness: [], source: 'tap' });
    const easy = adaptWith([perf(0, 100, [5, 5, 5])], [ex(0, 'too_easy')]);
    expect(easy[0]).toMatchObject({ kind: 'load', toKg: 102.5 });
    const pain = adaptWith([perf(0, 100, [6, 6, 6])], [ex(0, 'pain')]);
    expect(pain[0]).toMatchObject({ kind: 'load' });
    expect((pain[0] as { toKg: number }).toKg).toBeLessThan(100);
  });

  it('a second pain in an area within 14 days excludes it', () => {
    const pains: CheckIn[] = [3, 9].map((d) => ({ at: SIM_START + d * DAY, scope: 'exercise', sessionId: `s${d}`, moveId: 'back-squat', feel: 'pain', painArea: 'knee', soreness: [], source: 'tap' }));
    expect(stateOf(barbell, [], pains).exclusions).toEqual([expect.objectContaining({ area: 'knee' })]);
    expect(stateOf(barbell, [], pains.slice(0, 1)).exclusions).toEqual([]);
    const st = stateOf(barbell, [], pains);
    const wd = barbell.blocks[0]!.weeks[0]!.days.find((d) => d.type === 'strength' && d.session!.items.some((i) => i.moveId === 'back-squat'))!.weekday;
    const p = eng.planToday(barbell, st, undefined, SIM_START + (10 + ((wd - 10 + 700) % 7)) * DAY + 7 * HOUR) as SessionPlan;
    for (const it of p.items) expect(FAKE_POOL.find((m) => m.id === it.moveId)!.stresses).not.toContain('knee');
  });

  it('two different fatigue signals inside a week start a reactive deload; one does not', () => {
    const ready = (d: number): CheckIn => ({ at: SIM_START + d * DAY + 7 * HOUR, scope: 'before', soreness: [], readiness: 2, source: 'tap' });
    const hard = (d: number): CheckIn => ({ at: SIM_START + d * DAY + 18 * HOUR, scope: 'session', sessionId: 'x', feel: 'too_hard', soreness: [], source: 'tap' });
    expect(stateOf(barbell, [], [ready(1), ready(3)]).fatigue.reactiveDeloadAt).toBeUndefined();
    const two = stateOf(barbell, [], [ready(1), ready(3), hard(2), hard(4)]);
    expect(two.fatigue.reactiveDeloadAt).toBe(SIM_START + 5 * DAY);
    expect(two.fatigue.signals.map((s) => s.kind).sort()).toEqual(['readiness_low', 'session_too_hard']);
  });
});

describe('explanations (4.10)', () => {
  it('are one sentence of at most 140 characters with the numbers from the params', () => {
    const e = explain('missed_twice', { move: 'back squat', reps: 5, kg: 75 });
    expect(e.text).toBe('Two sessions short of 5 reps on back squat, so it drops to 75 kg to rebuild.');
    expect(e.text.length).toBeLessThanOrEqual(140);
  });
});

describe('generateSession', () => {
  it('builds a guided workout from state, fitted to the time', () => {
    const o = make(1);
    const s = eng.generateSession(o.goal, o.assessment, stateOf(o) as FS, { at: 0, scope: 'before', soreness: [], timeAvailableMin: 30, source: 'tap' });
    expect(s.source).toBe('generated');
    expect(s.estMin).toBeLessThanOrEqual(30);
    expect(s.items.length).toBeGreaterThan(1);
  });
});
