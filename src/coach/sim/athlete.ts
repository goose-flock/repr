// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Simulated athletes: hidden capacities, fatigue, adaptation and noise. The coach never sees any of this; it only sees
// the logged sets and the taps an athlete produces, exactly like a real user.
//
// Three response models share one fatigue model:
//   strength   hidden e1RM per load move; reps possible at a load come from the inverse Epley formula
//   skill      hidden position on a ladder (continuous rungs); reps/holds possible on rung k fall with distance
//   endurance  hidden continuous-run capacity in minutes; a run is completed or cut short against it
import type {
  Archetype, Assessment, BodyArea, CheckIn, Feel, Goal, Level, MuscleGroup, Pattern, Performance, PlannedExercise,
  RunPlan, RunResult, SessionPlan,
} from '../types';
import { Rng } from './rng';
import { emptyGroups, LOWER, MIN, MUSCLES, rungIndex, type SimMoveInfo, type SimWorld } from './api';

export interface AthleteProfile {
  id: number;
  name: string;
  goal: Goal;
  assessment: Assessment;
  /** Drives adaptation speed: beginners adapt fast, advanced slowly. */
  trueLevel: Level;
  /** Probability of doing a planned session or run on a given day. */
  adherence: number;
  /** Day-to-day minutes the athlete really has (athlete 7). Absent: the assessment minutes. */
  minutesRange?: [number, number];
  /** Days (0-based, inclusive) the athlete never opens the app (athlete 7 gap). */
  gap?: { fromDay: number; toDay: number };
  /** 1 = the table cap per group is the true MRV; 0.6 = low recovery (athlete 8). */
  mrvScale: number;
  /** Reference e1RM in kg per pattern for load moves; defaults come from bodyweight and level. */
  loadE1rm: Partial<Record<Pattern, number>>;
  /** Hidden ladder position per ladder id, in rungs (4.67 = between rung 4 and 5). */
  ladderPos: Record<string, number>;
  /** Hidden continuous easy-run capacity in minutes, and the easy pace. */
  runCapMin?: number;
  easyPaceSecPerKm?: number;
  /** Areas that hurt when loaded. Only matters if the engine ignores an `avoid` limit. */
  painAreas: BodyArea[];
  bodyweightKg: number;
  /** Chance an unplanned rest day becomes a guided workout. */
  extraWorkoutProb: number;
  /** Chance of giving a before check-in on a day. */
  beforeRate: number;
}

const MRV_CAP: Record<Archetype, number> = {
  strength: 14, hypertrophy: 20, general: 12, endurance: 8, hybrid: 14, calisthenics: 14,
};
/** Weekly e1RM growth at full stimulus, by level. */
const E1RM_RATE: Record<Level, number> = { beginner: 0.04, intermediate: 0.015, advanced: 0.005 };
/** Weekly ladder growth in rungs at full stimulus, by level. */
const POS_RATE: Record<Level, number> = { beginner: 0.3, intermediate: 0.12, advanced: 0.05 };
const RUN_RATE: Record<Level, number> = { beginner: 0.05, intermediate: 0.02, advanced: 0.008 };
/** Default e1RM as a multiple of bodyweight, by level, for the pattern's reference lift. */
const E1RM_BW: Record<string, [number, number, number]> = {
  squat: [0.6, 1.1, 1.7], hinge: [0.8, 1.4, 2.0], lunge: [0.4, 0.8, 1.2], h_push: [0.4, 0.85, 1.3],
  v_push: [0.3, 0.55, 0.8], h_pull: [0.4, 0.7, 1.0], v_pull: [0.4, 0.7, 1.0], core: [0.2, 0.3, 0.4],
  carry: [0.5, 0.9, 1.3], jump: [0.2, 0.3, 0.4], conditioning: [0.3, 0.4, 0.5], mobility: [0.1, 0.1, 0.1],
};
const LEVEL_IDX: Record<Level, number> = { beginner: 0, intermediate: 1, advanced: 2 };
const DEFAULT_POS: Record<Level, number> = { beginner: 1.2, intermediate: 3.5, advanced: 5.5 };
/** Run load units per minute by zone; capacity is in the same units. */
const ZONE_WEIGHT = [0.7, 1, 1.5, 2.2, 3.0];

export interface SetOutcome { reps?: number; loadKg?: number; holdSec?: number; rpe?: number; spare: number }
export interface PainEvent { day: number; moveId: string; area: BodyArea; reason: 'limit' | 'load_jump' | 'rung_jump' }

export interface SessionOutcome {
  performances: Performance[];
  checkIns: CheckIn[];
  pains: PainEvent[];
  durationMin: number;
  /** Fraction of planned working sets actually performed. */
  completion: number;
}

export interface RunOutcome { result: RunResult; checkIns: CheckIn[]; completed: boolean }

export function repsAtLoad(capacityE1rm: number, loadKg: number): number {
  return loadKg <= 0 ? 99 : Math.max(0, 30 * (capacityE1rm / loadKg - 1));
}
export function ladderMaxReps(pos: number, rung: number): number {
  return Math.max(0, 10 + 6 * (pos - rung));
}
export function ladderMaxHold(pos: number, rung: number): number {
  return Math.max(0, 30 + 15 * (pos - rung));
}

export class SimAthlete {
  readonly profile: AthleteProfile;
  readonly rng: Rng;
  readonly e1rm = new Map<string, number>();
  readonly pos = new Map<string, number>();
  runCap: number;
  /** Fatigue per group in weighted hard sets; decays R/7 per day. */
  fatigue: Record<MuscleGroup, number> = emptyGroups();
  /** Weekly stimulus bookkeeping, consumed by endWeek(). */
  private weekGroupSets: Record<MuscleGroup, number> = emptyGroups();
  private weekMoveSets = new Map<string, { sets: number; rung?: number; ladderId?: string }>();
  private weekRunUnits = 0;
  private lastLoad = new Map<string, number>();
  private lastRung = new Map<string, number>();
  private readonly tempoBias: number;
  private readonly restBias: number;
  readonly mrv: Record<MuscleGroup, number>;

  constructor(profile: AthleteProfile, seed: number, readonly world: SimWorld) {
    this.profile = profile;
    this.rng = new Rng(seed).fork(`athlete-${profile.id}`);
    this.runCap = profile.runCapMin ?? 0;
    this.tempoBias = 0.93 + this.rng.next() * 0.14;
    this.restBias = 0.94 + this.rng.next() * 0.12;
    const cap = MRV_CAP[profile.goal.archetype] * profile.mrvScale;
    this.mrv = Object.fromEntries(MUSCLES.map((g) => [g, cap])) as Record<MuscleGroup, number>;
  }

  // -- hidden capacity lookups ---------------------------------------------------------------------------------

  loadE1rm(moveId: string, info?: SimMoveInfo): number {
    let v = this.e1rm.get(moveId);
    if (v === undefined) {
      const pattern = info?.pattern ?? 'squat';
      const base = this.profile.loadE1rm[pattern]
        ?? (E1RM_BW[pattern] ?? E1RM_BW.squat!)[LEVEL_IDX[this.profile.trueLevel]]! * this.profile.bodyweightKg;
      v = base * (info?.relStrength ?? 1);
      this.e1rm.set(moveId, v);
    }
    return v;
  }

  ladderPos(ladderId: string): number {
    let v = this.pos.get(ladderId);
    if (v === undefined) {
      const ladder = this.world.ladders.find((l) => l.id === ladderId);
      const max = (ladder?.steps.length ?? 6) - 1;
      v = Math.min(this.profile.ladderPos[ladderId] ?? DEFAULT_POS[this.profile.trueLevel], max);
      this.pos.set(ladderId, v);
    }
    return v;
  }

  // -- daily state -----------------------------------------------------------------------------------------------

  /** Call once at the start of every simulated day, after the previous day's training. */
  startDay(): void {
    for (const g of MUSCLES) this.fatigue[g] = Math.max(0, this.fatigue[g] - this.mrv[g] / 7);
  }

  /** The worst group's fatigue relative to its true MRV. */
  fatigueIndex(): number {
    let m = 0;
    for (const g of MUSCLES) m = Math.max(m, this.fatigue[g] / this.mrv[g]);
    return m;
  }

  private penalty(groups: MuscleGroup[]): number {
    let idx = 0;
    for (const g of groups) idx = Math.max(idx, this.fatigue[g] / this.mrv[g]);
    return Math.min(0.35, Math.max(0, 0.22 * (idx - 0.8)));
  }

  readiness(): 1 | 2 | 3 | 4 | 5 {
    const raw = 5 - (4 * (this.fatigueIndex() - 0.45)) / 0.8 + this.rng.normal(0, 0.5);
    return Math.max(1, Math.min(5, Math.round(raw))) as 1 | 2 | 3 | 4 | 5;
  }

  soreness(): MuscleGroup[] {
    return MUSCLES.filter((g) => this.fatigue[g] / this.mrv[g] + this.rng.normal(0, 0.08) > 0.9).slice(0, 3);
  }

  /** Minutes the athlete really has on a day. */
  minutesToday(): number {
    const r = this.profile.minutesRange;
    if (!r) return this.profile.assessment.minutesPerSession;
    return Math.round(this.rng.int(r[0], r[1]) / 5) * 5;
  }

  beforeCheckIn(at: number, withMinutes: boolean): CheckIn | undefined {
    if (!this.rng.chance(this.profile.beforeRate)) return undefined;
    return {
      at, scope: 'before', soreness: this.soreness(), readiness: this.readiness(),
      timeAvailableMin: withMinutes ? this.minutesToday() : undefined, source: 'tap',
    };
  }

  // -- one set ---------------------------------------------------------------------------------------------------

  /** What load a user would pick for a 'calibrate' prescription: about the load that leaves the target RIR. */
  chooseLoad(it: PlannedExercise, info?: SimMoveInfo): number {
    const cap = this.loadE1rm(it.moveId, info);
    const reps = it.reps ? (it.reps[0] + it.reps[1]) / 2 : 8;
    const inc = info?.incrementKg ?? 2.5;
    const guess = (cap / (1 + (reps + it.rir) / 30)) * (1 + this.rng.normal(0, 0.06));
    return Math.max(inc, Math.round(guess / inc) * inc);
  }

  private performSet(it: PlannedExercise, info: SimMoveInfo | undefined, loadKg: number | undefined, setNo: number,
    crossSets: number): SetOutcome {
    const groups = info ? [...info.primary, ...info.secondary] : [];
    const pen = this.penalty(info?.primary ?? groups);
    const within = Math.min(0.06, 0.006 * setNo + 0.002 * crossSets);
    const eff = (1 - pen) * (1 - within) * (1 + this.rng.normal(0, 0.02));

    if (it.ladder) {
      const rung = rungIndex(this.world.ladders, it.ladder.id, it.ladder.stepKey);
      const pos = this.ladderPos(it.ladder.id);
      if (it.holdSec !== undefined) {
        const cap = ladderMaxHold(pos, rung) * eff;
        const hold = Math.max(0, Math.min(it.holdSec, Math.floor(cap - 3 * it.rir)));
        const spare = (cap - hold) / 3;
        return { holdSec: hold, rpe: rpeOf(spare, this.rng), spare };
      }
      const added = typeof loadKg === 'number' ? loadKg : 0;
      const cap = (ladderMaxReps(pos, rung) * eff) / (1 + (3 * added) / this.profile.bodyweightKg);
      return this.repsSet(it, cap, added || undefined);
    }
    if (it.holdSec !== undefined && it.reps === undefined) {
      // A hold or timed block without a ladder (jump rope, carries): nearly always completed, felt by fatigue only.
      const cap = it.holdSec * (1.25 * eff + 0.1);
      const hold = Math.max(0, Math.min(it.holdSec, Math.floor(cap - 3 * it.rir)));
      return { holdSec: hold, rpe: rpeOf((cap - hold) / 3, this.rng), spare: (cap - hold) / 3 };
    }
    if (typeof loadKg === 'number' && loadKg > 0) {
      const cap = repsAtLoad(this.loadE1rm(it.moveId, info) * eff, loadKg);
      return this.repsSet(it, cap, loadKg);
    }
    // Bodyweight reps on a move with no ladder: treat as a modest ladder-free capacity.
    const cap = (12 + 8 * (LEVEL_IDX[this.profile.trueLevel])) * eff;
    return this.repsSet(it, cap, undefined);
  }

  private repsSet(it: PlannedExercise, rMax: number, loadKg?: number): SetOutcome {
    const [lo, hi] = it.reps ?? [8, 12];
    let reps = Math.min(hi, Math.floor(rMax - it.rir));
    // Athletes grind for the bottom of the range when it is within reach.
    if (reps < lo && Math.floor(rMax) >= lo) reps = lo;
    reps = Math.max(0, reps);
    const spare = rMax - reps;
    return { reps, loadKg, rpe: rpeOf(spare, this.rng), spare };
  }

  // -- a session -------------------------------------------------------------------------------------------------

  executeSession(plan: SessionPlan, ctx: { day: number; at: number }): SessionOutcome {
    const performances: Performance[] = [];
    const pains: PainEvent[] = [];
    const checkIns: CheckIn[] = [];
    const paceFactor = this.tempoBias * (1 + this.rng.normal(0, 0.03));
    const restFactor = this.restBias * (1 + this.rng.normal(0, 0.03));
    let seconds = 5 * 60;
    let plannedSets = 0;
    let doneSets = 0;
    const doneByGroup = new Map<MuscleGroup, number>();
    const spares: number[] = [];
    let t = ctx.at;

    for (const it of plan.items) {
      if (it.role === 'warmup') continue;
      const info = this.world.moves(it.moveId);
      plannedSets += it.sets;
      seconds += 45 * paceFactor;

      const jumpPain = this.checkPain(it, info, ctx.day);
      const loadKg = it.loadKg === 'calibrate' ? this.chooseLoad(it, info) : it.loadKg;
      const sets: Performance['sets'] = [];
      const itemSpares: number[] = [];
      let stopped = false;
      if (jumpPain) {
        pains.push(jumpPain);
        stopped = true;
      }
      for (let s = 0; s < it.sets && !stopped; s++) {
        const cross = info ? Math.max(0, ...info.primary.map((g) => doneByGroup.get(g) ?? 0)) - s : 0;
        const out = this.performSet(it, info, loadKg, s, Math.max(0, cross));
        sets.push({ reps: out.reps, loadKg: out.loadKg, holdSec: out.holdSec, rpe: out.rpe });
        itemSpares.push(out.spare);
        const work = (out.holdSec ?? ((out.reps ?? 0) * 3.5)) * (it.unilateral ? 2 : 1);   // a one-sided move takes both sides
        seconds += work * paceFactor + it.restSec * restFactor;
        doneSets++;
        this.addFatigue(info, 1);
        if (info) for (const g of info.primary) doneByGroup.set(g, (doneByGroup.get(g) ?? 0) + 1);
        t += 90_000;
      }
      if (sets.length) {
        performances.push({ sessionId: plan.id, at: ctx.at, moveId: it.moveId, planned: it, sets });
        this.recordMoveSets(it, sets.length, loadKg);
      }
      // Exercise tap.
      const meanSpare = itemSpares.length ? itemSpares.reduce((a, b) => a + b, 0) / itemSpares.length : 0;
      spares.push(...itemSpares.map((x) => x - it.rir));
      const feel: Feel = jumpPain ? 'pain' : feelFrom(meanSpare - it.rir);
      if (jumpPain || this.rng.chance(feel === 'right' ? 0.35 : 0.8)) {
        checkIns.push({
          at: t, scope: 'exercise', sessionId: plan.id, moveId: it.moveId, feel,
          painArea: jumpPain?.area, soreness: [], source: 'tap',
        });
      }
    }

    const meanD = spares.length ? spares.reduce((a, b) => a + b, 0) / spares.length : 0;
    if (this.rng.chance(0.9) && performances.length) {
      checkIns.push({
        at: t + 60_000, scope: 'session', sessionId: plan.id, feel: feelFrom(meanD), soreness: [], source: 'tap',
      });
    }
    return {
      performances, checkIns, pains, durationMin: seconds / 60,
      completion: plannedSets ? doneSets / plannedSets : 1,
    };
  }

  private addFatigue(info: SimMoveInfo | undefined, sets: number): void {
    if (!info) return;
    const w = ([0, 0.85, 1, 1.1] as const)[info.fatigue] * sets;
    for (const g of info.primary) { this.fatigue[g] += w; this.weekGroupSets[g] += sets; }
    for (const g of info.secondary) { this.fatigue[g] += w / 2; this.weekGroupSets[g] += sets / 2; }
  }

  private recordMoveSets(it: PlannedExercise, n: number, loadKg: number | undefined): void {
    const rec = this.weekMoveSets.get(it.moveId) ?? { sets: 0 };
    rec.sets += n;
    if (it.ladder) {
      rec.ladderId = it.ladder.id;
      rec.rung = rungIndex(this.world.ladders, it.ladder.id, it.ladder.stepKey);
      this.lastRung.set(it.moveId, rec.rung);
    }
    this.weekMoveSets.set(it.moveId, rec);
    if (typeof loadKg === 'number') this.lastLoad.set(it.moveId, loadKg);
  }

  /** Pain model: loading an avoided area, a load jump above 10%, or skipping more than one rung. */
  private checkPain(it: PlannedExercise, info: SimMoveInfo | undefined, day: number): PainEvent | undefined {
    if (!info) return undefined;
    const hurt = info.stresses.find((a) => this.profile.painAreas.includes(a));
    if (hurt && this.rng.chance(0.5)) return { day, moveId: it.moveId, area: hurt, reason: 'limit' };
    const area = info.stresses[0] ?? 'shoulder';
    if (typeof it.loadKg === 'number') {
      const prev = this.lastLoad.get(it.moveId);
      // One smallest increment is never a jump, even when it is more than 10% of a light dumbbell.
      const allowed = Math.max(prev === undefined ? 0 : prev * 0.1, 1.5 * (info.incrementKg ?? 2.5));
      if (prev !== undefined && it.loadKg > prev + allowed + 1e-6 && this.rng.chance(0.3)) {
        return { day, moveId: it.moveId, area, reason: 'load_jump' };
      }
    }
    if (it.ladder) {
      const k = rungIndex(this.world.ladders, it.ladder.id, it.ladder.stepKey);
      const prev = this.lastRung.get(it.moveId);
      if (prev !== undefined && k > prev + 1 && this.rng.chance(0.3)) {
        return { day, moveId: it.moveId, area, reason: 'rung_jump' };
      }
    }
    return undefined;
  }

  // -- a run -----------------------------------------------------------------------------------------------------

  executeRun(plan: RunPlan, ctx: { day: number; at: number }): RunOutcome {
    const units = (plan.durationSec / 60) * ZONE_WEIGHT[plan.zone - 1]! * (plan.kind === 'run_walk' ? 0.6 : 1);
    const pen = this.penalty(LOWER);
    const capacity = Math.max(1, this.runCap * 1.2 * (1 - pen) * (1 + this.rng.normal(0, 0.04)));
    const completed = units <= capacity;
    const done = completed ? 1 : capacity / units;
    const durationSec = Math.round(plan.durationSec * done);
    const zoneAdj = [1.08, 1, 0.9, 0.84, 0.78][plan.zone - 1]!;
    const base = this.profile.easyPaceSecPerKm ?? 360;
    const pace = Math.round(base * zoneAdj * (1 + pen * 0.5) * (1 + this.rng.normal(0, 0.015)));
    const feel: Feel = !completed ? 'too_hard' : units / capacity < 0.55 ? 'too_easy' : units / capacity > 0.92 ? 'too_hard' : 'right';
    // Run load rides on the legs, scaled to hard-set equivalents (80 weighted minutes ~ 1 set: running taxes the legs far less than lifting).
    for (const g of LOWER) this.fatigue[g] += (units * done) / 80;
    this.weekRunUnits += units * done;
    const result: RunResult = {
      at: ctx.at, planned: plan, distanceM: Math.round((durationSec / pace) * 1000), durationSec,
      avgPaceSecPerKm: pace, feel,
    };
    const checkIns: CheckIn[] = this.rng.chance(0.9)
      ? [{ at: ctx.at + 30 * MIN, scope: 'session', sessionId: `run-${ctx.day}`, feel, soreness: [], source: 'tap' }]
      : [];
    return { result, checkIns, completed };
  }

  // -- adaptation ------------------------------------------------------------------------------------------------

  /** Called once at the end of each week: turn the week's stimulus into capacity. */
  endWeek(): void {
    const level = this.profile.trueLevel;
    for (const [moveId, rec] of this.weekMoveSets) {
      const info = this.world.moves(moveId);
      let S = 0;
      for (const g of info?.primary ?? []) S = Math.max(S, this.weekGroupSets[g]);
      const R = Math.min(...(info?.primary ?? []).map((g) => this.mrv[g]), 1e9);
      const f = stimulusFactor(S, Number.isFinite(R) ? R : 14, level);
      const noise = Math.max(0.2, 1 + this.rng.normal(0, 0.15));
      const sets = rec.sets >= 2 ? 1 : 0.3;
      if (rec.ladderId !== undefined && rec.rung !== undefined) {
        const pos = this.ladderPos(rec.ladderId);
        const q = rec.rung >= pos - 2 && rec.rung <= pos + 0.5 ? 1 : 0.3;
        const max = (this.world.ladders.find((l) => l.id === rec.ladderId)?.steps.length ?? 8) - 1;
        this.pos.set(rec.ladderId, Math.min(max, pos + POS_RATE[level] * f * q * sets * noise));
      } else {
        const cur = this.loadE1rm(moveId, info);
        this.e1rm.set(moveId, cur * (1 + E1RM_RATE[level] * f * sets * noise));
      }
    }
    if (this.runCap > 0) {
      const g = RUN_RATE[level];
      const w = this.weekRunUnits;
      const f = w <= 0 ? 0 : w > 6 * this.runCap ? 0 : Math.min(1, w / (2.5 * this.runCap));
      this.runCap *= 1 + g * f * Math.max(0.2, 1 + this.rng.normal(0, 0.15));
    }
    this.weekGroupSets = emptyGroups();
    this.weekMoveSets.clear();
    this.weekRunUnits = 0;
  }

  /** A long layoff: small loss of capacity, fatigue gone. */
  layoff(): void {
    for (const [k, v] of this.e1rm) this.e1rm.set(k, v * 0.97);
    for (const [k, v] of this.pos) this.pos.set(k, Math.max(0, v - 0.2));
    this.runCap *= 0.95;
    this.fatigue = emptyGroups();
  }

  /** Truth snapshot for reports. */
  truth(): { e1rm: Record<string, number>; pos: Record<string, number>; runCap: number } {
    return {
      e1rm: Object.fromEntries(this.e1rm), pos: Object.fromEntries(this.pos), runCap: this.runCap,
    };
  }
}

/** Growth stimulus from weekly weighted sets S against the true MRV R: zero below ~MEV, full to MRV, then stalls. */
export function stimulusFactor(S: number, R: number, level: Level = 'intermediate'): number {
  // Beginners respond to a much smaller dose than trained athletes (a lower MEV).
  const lo = level === 'beginner' ? 0.12 : 0.25;
  const hi = level === 'beginner' ? 0.42 : 0.5;
  if (S <= lo * R) return 0;
  if (S <= hi * R) return (S - lo * R) / ((hi - lo) * R);
  if (S <= R) return 1;
  return Math.max(0, 1 - (S - R) / (0.4 * R));
}

function rpeOf(spare: number, rng: Rng): number {
  const raw = 10 - Math.max(0, spare) + rng.normal(0, 0.25);
  return Math.max(5, Math.min(10, Math.round(raw * 2) / 2));
}

/** Achieved reps in reserve against target: 2+ spare = too easy, within 1 = right, below = too hard. */
export function feelFrom(spareMinusTarget: number): Feel {
  if (spareMinusTarget >= 2) return 'too_easy';
  if (spareMinusTarget >= -1) return 'right';
  return 'too_hard';
}

