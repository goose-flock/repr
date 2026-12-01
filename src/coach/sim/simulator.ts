// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The 12-week runner. One simulated day at a time it does what the app does: derive state from the logs, ask the
// engine for today's plan (with the athlete's before check-in), let the athlete train, log sets and taps, and ask the
// engine to adapt. Everything the properties need is recorded in the trace; nothing here asserts.
import type {
  Adaptation, CheckIn, CoachState, MuscleGroup, Performance, Program, RunResult, SessionPlan,
} from '../types';
import {
  DAY, HOUR, deepFreeze, isRest, isRun, isSession, weekdayOf, type SimWorld, type TodayPlan,
  emptyGroups,
} from './api';
import { SimAthlete, type AthleteProfile, type PainEvent, type RunOutcome, type SessionOutcome } from './athlete';

export const SIM_WEEKS = 12;

export interface DayRecord {
  day: number;
  at: number;
  weekday: number;
  week: number;
  /** The athlete never opened the app (gap). */
  absent: boolean;
  before?: CheckIn;
  /** Minutes the day allows: min(assessment minutes, before.timeAvailableMin). */
  dayBudgetMin: number;
  plan?: TodayPlan;
  /** A guided workout the athlete asked for on a rest day. */
  generated?: SessionPlan;
  done: boolean;
  outcome?: SessionOutcome;
  run?: RunOutcome;
  /** Adaptations returned by adaptAfterSession on this day. */
  adaptations: Adaptation[];
  /** What the engine's derived state said before planning. */
  reactiveDeloadAt?: number;
  signalKinds: string[];
}

export interface WeekRecord {
  week: number;
  adaptations: Adaptation[];
  fatigueIndex: number;
  /** Weighted hard sets actually performed per group in the week. */
  setsDone: Record<MuscleGroup, number>;
  runMinDone: number;
  truth: ReturnType<SimAthlete['truth']>;
}

export interface SimTrace {
  worldName: string;
  athlete: AthleteProfile;
  seed: number;
  /** The final program, including blocks appended by nextBlock. */
  program: Program;
  /** Simulated time zero: program.startedAt. */
  origin: number;
  days: DayRecord[];
  weeks: WeekRecord[];
  history: Performance[];
  runs: RunResult[];
  checkIns: CheckIn[];
  pains: PainEvent[];
  doneSessions: number;
  plannedSessions: number;
  finalState: CoachState;
}

export interface SimOptions {
  weeks?: number;
  /** Freeze everything handed to the engine so a mutation throws. Default true. */
  freezeInputs?: boolean;
}

export function runSimulation(profile: AthleteProfile, seed: number, world: SimWorld, opts: SimOptions = {}): SimTrace {
  const weeks = opts.weeks ?? SIM_WEEKS;
  const freeze = opts.freezeInputs ?? true;
  const fz = <T>(x: T): T => (freeze ? deepFreeze(x) : x);
  const eng = world.engine;
  const athlete = new SimAthlete(profile, seed, world);

  let program: Program = fz(eng.createProgram({
    goal: profile.goal, assessment: profile.assessment, history: [], pool: world.pool, ladders: world.ladders, seed,
  }));
  // docs/COACH.md gives createProgram no clock, so the program's own startedAt is the origin of simulated time.
  // It must be a pure function of the inputs (for example the assessment's benchmark timestamps), or P9 fails.
  const origin = program.startedAt;
  if (!Number.isFinite(origin)) throw new Error(`createProgram returned startedAt=${origin}`);

  let history: Performance[] = [];
  let runs: RunResult[] = [];
  let checkIns: CheckIn[] = [];
  const pains: PainEvent[] = [];
  const days: DayRecord[] = [];
  const weekRecords: WeekRecord[] = [];
  let weekAdaptations: Adaptation[] = [];
  let weekSets = emptyGroups();
  let weekRunMin = 0;
  let doneSessions = 0;
  let plannedSessions = 0;

  const derive = (): CoachState => fz(eng.deriveState(program, history.slice(), runs.slice(), checkIns.slice()));

  for (let w = 0; w < weeks; w++) {
    for (let wd = 0; wd < 7; wd++) {
      const day = w * 7 + wd;
      const at0 = origin + day * DAY;
      const rec: DayRecord = {
        day, at: at0, weekday: weekdayOf(at0), week: w, absent: false, dayBudgetMin: profile.assessment.minutesPerSession,
        done: false, adaptations: [], signalKinds: [],
      };
      days.push(rec);
      athlete.startDay();

      const gap = profile.gap;
      if (gap && day >= gap.fromDay && day <= gap.toDay) {
        rec.absent = true;
        if (day === gap.toDay) athlete.layoff();
        continue;
      }

      const before = athlete.beforeCheckIn(at0 + 7 * HOUR, profile.minutesRange !== undefined);
      if (before) {
        rec.before = fz(before);
        if (before.timeAvailableMin !== undefined) {
          rec.dayBudgetMin = Math.min(rec.dayBudgetMin, before.timeAvailableMin);
        }
      }
      const state = derive();
      rec.reactiveDeloadAt = state.fatigue.reactiveDeloadAt;
      rec.signalKinds = state.fatigue.signals.map((s) => s.kind);
      const plan = fz(eng.planToday(program, state, rec.before, at0 + 7 * HOUR));
      rec.plan = plan;
      if (rec.before) checkIns = [...checkIns, rec.before];

      const sessionAt = at0 + 18 * HOUR;
      if (isSession(plan)) {
        plannedSessions++;
        if (athlete.rng.chance(profile.adherence)) {
          const out = athlete.executeSession(plan, { day, at: sessionAt });
          doneSessions++;
          finishSession(rec, out, state);
        }
      } else if (isRun(plan)) {
        plannedSessions++;
        if (athlete.rng.chance(profile.adherence)) {
          const out = athlete.executeRun(plan, { day, at: sessionAt });
          doneSessions++;
          rec.done = true;
          rec.run = out;
          runs = [...runs, fz(out.result)];
          checkIns = [...checkIns, ...out.checkIns.map(fz)];
          weekRunMin += out.result.durationSec / 60;
          rec.adaptations = fz(eng.adaptAfterSession(program, state, [], out.checkIns.map(fz)));
          weekAdaptations.push(...rec.adaptations);
        }
      } else if (isRest(plan) && profile.extraWorkoutProb > 0 && athlete.rng.chance(profile.extraWorkoutProb)) {
        const gen = fz(eng.generateSession(profile.goal, profile.assessment, state, rec.before));
        rec.generated = gen;
        const out = athlete.executeSession(gen, { day, at: sessionAt });
        finishSession(rec, out, state);
      }
    }

    // End of week: the athlete adapts, then the engine runs its weekly pass.
    const setsDone = { ...weekSets };
    athlete.endWeek();
    const state = derive();
    const adapt = fz(eng.adaptWeek(program, state));
    weekAdaptations.push(...adapt);
    weekRecords.push({
      week: w, adaptations: weekAdaptations, fatigueIndex: athlete.fatigueIndex(), setsDone, runMinDone: weekRunMin,
      truth: athlete.truth(),
    });
    weekAdaptations = [];
    weekSets = emptyGroups();
    weekRunMin = 0;
    if ((w + 1) % 4 === 0 && w + 1 < weeks) {
      const block = eng.nextBlock(program, state);
      program = fz({ ...program, blocks: [...program.blocks, block] });
    }
  }

  const finalState = derive();
  return {
    worldName: world.name, athlete: profile, seed, program, origin, days, weeks: weekRecords, history, runs, checkIns, pains,
    doneSessions, plannedSessions, finalState,
  };

  function finishSession(rec: DayRecord, out: SessionOutcome, state: CoachState): void {
    rec.done = true;
    rec.outcome = out;
    pains.push(...out.pains);
    const perfs = out.performances.map(fz);
    const tapped = out.checkIns.map(fz);
    history = [...history, ...perfs];
    checkIns = [...checkIns, ...tapped];
    for (const p of perfs) {
      const info = world.moves(p.moveId);
      if (!info) continue;
      for (const g of info.primary) weekSets[g] += p.sets.length;
      for (const g of info.secondary) weekSets[g] += p.sets.length / 2;
    }
    rec.adaptations = fz(eng.adaptAfterSession(program, state, perfs, tapped));
    weekAdaptations.push(...rec.adaptations);
  }
}

