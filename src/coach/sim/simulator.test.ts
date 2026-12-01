// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import { ATHLETES, athleteById } from './athletes';
import { DAY, HOUR, SIM_START, isRest, isRun, isSession, weekdayOf, type CoachEngine, type SimWorld } from './api';
import { fakeWorld } from './fake-engine';
import { runSimulation } from './simulator';
import { traceFor } from './traces';
import { engineUnderTest } from './engine-under-test';

const world = engineUnderTest();

/** Wraps an engine and records every call so the runner's contract can be asserted. */
function spyWorld(base: SimWorld): { world: SimWorld; calls: Record<string, any[][]> } {
  const calls: Record<string, any[][]> = {};
  const wrap = <K extends keyof CoachEngine>(k: K): CoachEngine[K] =>
    ((...args: any[]) => {
      (calls[k] ??= []).push(args);
      return (base.engine[k] as any)(...args);
    }) as CoachEngine[K];
  const engine: CoachEngine = {
    createProgram: wrap('createProgram'), deriveState: wrap('deriveState'), planToday: wrap('planToday'),
    generateSession: wrap('generateSession'), adaptAfterSession: wrap('adaptAfterSession'), adaptWeek: wrap('adaptWeek'),
    nextBlock: wrap('nextBlock'), estimateMinutes: wrap('estimateMinutes'),
  };
  return { world: { ...base, engine }, calls };
}

describe('the 12-week runner', () => {
  it('starts on a Monday and walks 84 days, 12 weeks, appending a block every 4 weeks', () => {
    const t = traceFor(world, 1, 1);
    expect(weekdayOf(SIM_START)).toBe(0);
    expect(t.origin).toBe(SIM_START);
    expect(t.days.map((d) => d.weekday)).toEqual(Array.from({ length: 84 }, (_, i) => i % 7));
    expect(t.days.map((d) => d.week)).toEqual(Array.from({ length: 84 }, (_, i) => Math.floor(i / 7)));
    expect(t.weeks).toHaveLength(12);
    expect(t.program.blocks.map((b) => b.index)).toEqual([0, 1, 2]);
  });

  it('can run a shorter horizon', () => {
    const t = runSimulation(athleteById(1), 1, world, { weeks: 4 });
    expect(t.days).toHaveLength(28);
    expect(t.program.blocks).toHaveLength(1);
  });

  it('calls the engine the way the app does, in order, with the logs so far', () => {
    const { world: w, calls } = spyWorld(fakeWorld());
    const t = runSimulation(athleteById(3), 2, w);
    const open = t.days.filter((d) => !d.absent).length;
    expect(calls.createProgram).toHaveLength(1);
    expect(calls.createProgram![0]![0]).toMatchObject({ seed: 2, history: [], goal: athleteById(3).goal });
    expect(calls.planToday).toHaveLength(open);
    expect(calls.adaptWeek).toHaveLength(12);
    expect(calls.nextBlock).toHaveLength(2);
    // planToday gets that morning as `now`, and the before check-in only when the athlete gave one.
    const first = calls.planToday![0]!;
    expect(first[3]).toBe(SIM_START + 7 * HOUR);
    t.days.forEach((d, i) => {
      expect(calls.planToday![i]![2]).toEqual(d.before);
      expect(calls.planToday![i]![3]).toBe(d.at + 7 * HOUR);
    });
    // Each executed strength session is followed by adaptAfterSession with exactly its performances.
    const done = t.days.filter((d) => d.outcome);
    const afterSession = calls.adaptAfterSession!.filter((c) => c[2].length > 0);
    expect(afterSession).toHaveLength(done.length);
    done.forEach((d, i) => expect(afterSession[i]![2].map((p: any) => p.moveId)).toEqual(d.outcome!.performances.map((p) => p.moveId)));
    // History handed to deriveState only grows.
    const sizes = calls.deriveState!.map((c) => c[1].length);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
  });

  it('freezes everything it hands to the engine', () => {
    const { world: w, calls } = spyWorld(fakeWorld());
    runSimulation(athleteById(2), 1, w);
    for (const c of calls.planToday!.slice(0, 20)) {
      expect(Object.isFrozen(c[0])).toBe(true);
      expect(Object.isFrozen(c[1])).toBe(true);
    }
  });

  it('gap days are absent: no check-in, no plan, no log', () => {
    const t = traceFor(world, 7, 1);
    const gap = athleteById(7).gap!;
    for (const d of t.days) {
      const inGap = d.day >= gap.fromDay && d.day <= gap.toDay;
      expect(d.absent).toBe(inGap);
      if (inGap) {
        expect(d.plan).toBeUndefined();
        expect(d.before).toBeUndefined();
        expect(d.done).toBe(false);
      }
    }
  });

  it('plans every open day, skips some at the athlete adherence, and logs what was done', () => {
    const t = traceFor(world, 7, 2);
    expect(t.doneSessions).toBeLessThan(t.plannedSessions);
    expect(t.doneSessions / t.plannedSessions).toBeGreaterThan(0.35);
    expect(t.doneSessions / t.plannedSessions).toBeLessThan(0.85);
    const logged = new Set(t.history.map((h) => h.sessionId));
    expect(logged.size).toBeGreaterThan(0);
    for (const d of t.days) if (d.outcome) expect(d.done).toBe(true);
  });

  it('turns the athlete minutes into the day budget (athlete 7 varies 20-60)', () => {
    const t = traceFor(world, 7, 3);
    const budgets = new Set(t.days.filter((d) => d.before?.timeAvailableMin !== undefined).map((d) => d.dayBudgetMin));
    expect(Math.min(...budgets)).toBeGreaterThanOrEqual(20);
    expect(Math.max(...budgets)).toBeLessThanOrEqual(45);
    expect(budgets.size).toBeGreaterThan(3);
    for (const d of t.days) if (d.plan && isSession(d.plan)) expect(d.plan.estMin).toBeLessThanOrEqual(d.dayBudgetMin + 0.05);
  });

  it('runs are logged as RunResults with taps, and strength days as performances', () => {
    const t = traceFor(world, 5, 1);
    expect(t.runs.length).toBeGreaterThan(20);
    expect(t.runs.every((r) => r.durationSec > 0 && r.avgPaceSecPerKm > 200)).toBe(true);
    expect(t.history.length).toBeGreaterThan(20);
    expect(t.checkIns.some((c) => c.scope === 'before')).toBe(true);
    expect(t.checkIns.some((c) => c.scope === 'exercise')).toBe(true);
    expect(t.checkIns.some((c) => c.scope === 'session')).toBe(true);
    const kinds = new Set(t.days.map((d) => (d.plan ? (isSession(d.plan) ? 'session' : isRun(d.plan) ? 'run' : isRest(d.plan) ? 'rest' : '?') : 'none')));
    expect(kinds).toEqual(new Set(['session', 'run', 'rest']));
  });

  it('is a pure function of the seed', () => {
    const a = runSimulation(athleteById(4), 11, fakeWorld());
    const b = runSimulation(athleteById(4), 11, fakeWorld());
    const c = runSimulation(athleteById(4), 12, fakeWorld());
    expect(JSON.stringify(a.history)).toBe(JSON.stringify(b.history));
    expect(JSON.stringify(a.history)).not.toBe(JSON.stringify(c.history));
  });

  it('records the athletes truth every week for the report', () => {
    const t = traceFor(world, 3, 1);
    expect(Object.keys(t.weeks[11]!.truth.e1rm).length).toBeGreaterThan(2);
    expect(t.weeks[11]!.truth.e1rm['back-squat']).toBeGreaterThan(t.weeks[0]!.truth.e1rm['back-squat']!);
  });

  it('every athlete runs to the end without the engine throwing', () => {
    for (const a of ATHLETES) expect(() => runSimulation(a, 1, world)).not.toThrow();
  });
  void DAY;
});
