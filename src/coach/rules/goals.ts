// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Goal archetypes: rep ranges, RIR, rest, intensity bands, weekly set landmarks. docs/COACH.md section 4.1, 4.9.
// Pure data plus small functions. No I/O.
import type { Archetype, Level, MuscleGroup, Pattern, Role } from '../types';

export interface RoleSpec {
  reps: [min: number, max: number];
  rir: [min: number, max: number];   // target reps in reserve, easier end last
  restSec: number;
}

export interface GoalProfile {
  main: RoleSpec;
  accessory: RoleSpec;
  skill: RoleSpec & { holdSec?: [number, number] };
  weeklyStart: { beginner: number; intermediate: number };   // hard sets per muscle per week at block start
  weeklyCap: number;                                          // MRV stand-in
  runsPerWeek: [min: number, max: number];
}

const spec = (reps: [number, number], rir: [number, number], restSec: number): RoleSpec => ({ reps, rir, restSec });

export const GOAL_PROFILES: Record<Archetype, GoalProfile> = {
  strength: {
    main: spec([3, 6], [2, 3], 180), accessory: spec([6, 10], [2, 2], 90), skill: spec([3, 5], [3, 3], 150),
    weeklyStart: { beginner: 6, intermediate: 10 }, weeklyCap: 14, runsPerWeek: [0, 1],
  },
  hypertrophy: {
    main: spec([6, 10], [2, 2], 120), accessory: spec([10, 15], [1, 2], 75), skill: spec([3, 5], [3, 3], 150),
    weeklyStart: { beginner: 8, intermediate: 12 }, weeklyCap: 20, runsPerWeek: [0, 0],
  },
  general: {
    main: spec([8, 12], [3, 3], 90), accessory: spec([10, 15], [2, 2], 60), skill: spec([3, 5], [3, 3], 120),
    weeklyStart: { beginner: 6, intermediate: 8 }, weeklyCap: 12, runsPerWeek: [1, 1],
  },
  endurance: {
    main: spec([6, 10], [3, 3], 90), accessory: spec([10, 15], [2, 2], 60), skill: spec([3, 5], [3, 3], 120),
    weeklyStart: { beginner: 4, intermediate: 6 }, weeklyCap: 8, runsPerWeek: [3, 5],
  },
  hybrid: {
    main: spec([5, 8], [2, 2], 150), accessory: spec([8, 15], [2, 2], 75), skill: spec([3, 5], [3, 3], 150),
    weeklyStart: { beginner: 6, intermediate: 10 }, weeklyCap: 14, runsPerWeek: [2, 3],
  },
  calisthenics: {
    main: spec([3, 5], [2, 2], 150), accessory: spec([6, 12], [2, 2], 75),
    skill: { reps: [3, 5], rir: [3, 3], restSec: 150, holdSec: [10, 20] },
    weeklyStart: { beginner: 6, intermediate: 10 }, weeklyCap: 14, runsPerWeek: [0, 0],
  },
};

/** Calisthenics main work is a ladder rung done for reps; the reps column above is the skill/strength range. */
export const CALISTHENICS_MAIN_REPS: [number, number] = [5, 8];

export const WARMUP_MIN = 5;
export const DEFAULT_REP_CEILING = 20;     // bodyweight ranges never extend past this

/** Rep range for a role, shifted by level (4.9: ranges move toward the goal's intermediate ranges as levels rise). */
export function repRange(archetype: Archetype, role: Role, level: Level): [number, number] {
  const p = GOAL_PROFILES[archetype];
  if (role === 'warmup') return [8, 12];
  if (role === 'conditioning') return [1, 1];
  const base = role === 'skill' ? p.skill.reps : role === 'main'
    ? (archetype === 'calisthenics' ? CALISTHENICS_MAIN_REPS : p.main.reps) : p.accessory.reps;
  let [lo, hi] = base;
  if (role === 'main' || role === 'skill') {
    if (level === 'beginner') { lo += 2; hi += 2; }                                    // learn the pattern with more practice reps
    else if (level === 'advanced' && (archetype === 'strength' || archetype === 'hybrid')) hi = Math.max(lo, hi - 1);
  }
  return [lo, hi];
}

/** Target RIR for a role and level. Beginners get +1 (never closer to failure than the table). Careful limits cap at 3. */
export function targetRir(archetype: Archetype, role: Role, level: Level, careful = false): number {
  const p = GOAL_PROFILES[archetype];
  const base = role === 'main' ? p.main.rir : role === 'skill' ? p.skill.rir : p.accessory.rir;
  let rir = role === 'warmup' || role === 'conditioning' ? 4 : base[0] + (level === 'beginner' ? 1 : 0);
  if (careful) rir = Math.max(rir, 3);          // careful limits: never closer than 3 reps from failure
  return Math.min(rir, 4);
}

export function restSeconds(archetype: Archetype, role: Role): number {
  const p = GOAL_PROFILES[archetype];
  if (role === 'warmup') return 30;
  if (role === 'conditioning') return 45;
  return role === 'main' ? p.main.restSec : role === 'skill' ? p.skill.restSec : p.accessory.restSec;
}

// --- Intensity bands -------------------------------------------------------------------------------------------

/** Fraction of 1RM that allows `reps` with `rir` spare (Epley inverse). Used only to show and sanity check bands. */
export function pctOfOneRm(reps: number, rir: number): number {
  return 1 / (1 + (reps + rir) / 30);
}

export interface IntensityBand { minPct: number; maxPct: number }

/** %1RM band for a role: heaviest at the bottom of the rep range, lightest at the top. Rounded to whole percent. */
export function intensityBand(archetype: Archetype, role: Role, level: Level): IntensityBand {
  const [lo, hi] = repRange(archetype, role, level);
  const rir = targetRir(archetype, role, level);
  return {
    minPct: Math.round(pctOfOneRm(hi, rir) * 100) / 100,
    maxPct: Math.round(pctOfOneRm(lo, rir) * 100) / 100,
  };
}

// --- Volume landmarks --------------------------------------------------------------------------------------------

export const MUSCLE_GROUPS: MuscleGroup[] = [
  'chest', 'back', 'delts', 'biceps', 'triceps', 'quads', 'hamstrings', 'glutes', 'calves', 'abs',
];

export interface Landmarks {
  mv: number;      // maintenance volume: half the start value
  start: number;   // week-1 hard sets of a block
  cap: number;     // MRV stand-in
}

/** Share of the archetype's start/cap that a muscle group gets. Small or indirectly trained groups need less. */
const GROUP_WEIGHT: Record<MuscleGroup, number> = {
  chest: 1, back: 1, quads: 1, delts: 0.8, hamstrings: 0.8, glutes: 0.8, triceps: 0.7, biceps: 0.7, abs: 0.7, calves: 0.5,
};

export function groupLandmarks(archetype: Archetype, level: Level, group: MuscleGroup, emphasized = false): Landmarks {
  const p = GOAL_PROFILES[archetype];
  const w = GROUP_WEIGHT[group];
  const startBase = level === 'beginner' ? p.weeklyStart.beginner : p.weeklyStart.intermediate + (level === 'advanced' ? 2 : 0);
  const cap = Math.max(2, Math.round(p.weeklyCap * w));
  let start = Math.max(2, Math.round(startBase * w));
  if (emphasized) start = start + 2;
  start = Math.min(start, cap);
  return { mv: Math.max(1, Math.floor(start / 2)), start, cap: emphasized ? Math.min(cap + 2, p.weeklyCap + 2) : cap };
}

/** Pattern -> groups it counts toward as primary (a set counts 1 toward each primary group, 0.5 toward secondary). */
export const PATTERN_GROUPS: Record<Pattern, { primary: MuscleGroup[]; secondary: MuscleGroup[] }> = {
  squat: { primary: ['quads', 'glutes'], secondary: ['hamstrings', 'abs'] },
  hinge: { primary: ['hamstrings', 'glutes'], secondary: ['back'] },
  lunge: { primary: ['quads', 'glutes'], secondary: ['hamstrings', 'calves'] },
  h_push: { primary: ['chest', 'triceps'], secondary: ['delts'] },
  v_push: { primary: ['delts', 'triceps'], secondary: ['chest', 'abs'] },
  h_pull: { primary: ['back'], secondary: ['biceps', 'delts'] },
  v_pull: { primary: ['back', 'biceps'], secondary: ['delts'] },
  core: { primary: ['abs'], secondary: [] },
  carry: { primary: ['abs'], secondary: ['back', 'delts'] },
  jump: { primary: ['calves', 'quads'], secondary: ['glutes'] },
  conditioning: { primary: ['calves'], secondary: ['quads'] },
  mobility: { primary: [], secondary: [] },
};

/** Weekly set landmarks per movement pattern: the volume of its primary groups, averaged (a pattern shares its sets). */
export function patternLandmarks(archetype: Archetype, level: Level): Record<Pattern, Landmarks> {
  const out = {} as Record<Pattern, Landmarks>;
  (Object.keys(PATTERN_GROUPS) as Pattern[]).forEach((pat) => {
    const groups = PATTERN_GROUPS[pat].primary;
    if (groups.length === 0) { out[pat] = { mv: 0, start: 0, cap: 0 }; return; }
    const ls = groups.map((g) => groupLandmarks(archetype, level, g));
    const avg = (f: (l: Landmarks) => number) => Math.round(ls.reduce((a, l) => a + f(l), 0) / ls.length);
    out[pat] = { mv: avg((l) => l.mv), start: avg((l) => l.start), cap: avg((l) => l.cap) };
  });
  return out;
}

export function weeklySetTargets(
  archetype: Archetype, level: Level, emphasis: MuscleGroup[] = [],
): Record<MuscleGroup, number> {
  const out = {} as Record<MuscleGroup, number>;
  const emph = emphasis.slice(0, 2);
  for (const g of MUSCLE_GROUPS) out[g] = groupLandmarks(archetype, level, g, emph.includes(g)).start;
  return out;
}

export function weeklySetCaps(archetype: Archetype, level: Level, emphasis: MuscleGroup[] = []): Record<MuscleGroup, number> {
  const out = {} as Record<MuscleGroup, number>;
  const emph = emphasis.slice(0, 2);
  for (const g of MUSCLE_GROUPS) out[g] = groupLandmarks(archetype, level, g, emph.includes(g)).cap;
  return out;
}

export const DELOAD_SET_FACTOR: Record<Level, number> = { beginner: 0.75, intermediate: 0.6, advanced: 0.6 };
export const DELOAD_RIR_ADD = 2;

/** Sets after the planned deload: the level's factor, but always at least one set fewer than the loading week (a deload that cuts nothing is no deload). */
export function deloadSets(sets: number, level: Level): number {
  if (sets <= 1) return Math.max(0, sets);
  return Math.max(1, Math.min(sets - 1, Math.round(sets * DELOAD_SET_FACTOR[level])));
}

/**
 * Hard sets for one group in week index 0..3 of a block: +1 per loading week up to the cap, then the deload week
 * (x0.6, beginners x0.75) off the week-3 value.
 */
export function setsForWeek(start: number, cap: number, weekIndex: 0 | 1 | 2 | 3, level: Level): number {
  const loading = (i: number) => Math.min(cap, start + i);
  if (weekIndex === 3) return Math.max(1, deloadSets(loading(2), level));
  return loading(weekIndex);
}

/** 4.9: next block starts at the previous week-3 targets minus 2 (floor at the old start) unless a reactive deload hit. */
export function nextBlockStart(prevStart: number, prevWeek3: number, hadReactiveDeload: boolean): number {
  if (hadReactiveDeload) return prevStart;
  return Math.max(prevStart, prevWeek3 - 2);
}

/** A group under MV for two weeks gets a set added (4.1). */
export function underMv(weeklyDone: number[], mv: number): boolean {
  return weeklyDone.length >= 2 && weeklyDone.slice(-2).every((d) => d < mv);
}

// --- Level re-estimation (4.9) ----------------------------------------------------------------------------------

/** [intermediate, advanced] estimated 1RM as a multiple of bodyweight. Heuristic standards, deliberately modest. */
export const RELATIVE_LOAD_STANDARDS: Partial<Record<Pattern, [number, number]>> = {
  squat: [1.0, 1.75], hinge: [1.25, 2.0], lunge: [0.6, 1.1], h_push: [0.75, 1.25], v_push: [0.5, 0.85], h_pull: [0.6, 1.0],
  v_pull: [0.2, 0.6],   // added load on a pull-up, as a share of bodyweight
};

export function levelFromRelativeLoad(pattern: Pattern, e1rmOverBodyweight: number): Level {
  const std = RELATIVE_LOAD_STANDARDS[pattern];
  if (!std) return 'beginner';
  if (e1rmOverBodyweight >= std[1]) return 'advanced';
  if (e1rmOverBodyweight >= std[0]) return 'intermediate';
  return 'beginner';
}

/**
 * Level from where the user sits on a ladder: rungIndex of rungCount (0 = easiest) and reps they manage there.
 * Example: 8 strict pull-ups, rung 5 of 9 -> intermediate.
 */
export function levelFromLadder(rungIndex: number, rungCount: number, reps: number): Level {
  if (rungCount < 2) return 'beginner';
  const f = rungIndex / (rungCount - 1);
  if (f >= 0.8 && reps >= 5) return 'advanced';
  if ((f >= 0.55 && reps >= 8) || f >= 0.7) return 'intermediate';
  return 'beginner';
}

/** Bodyweight benchmark standards for moves without a ladder: reps at [intermediate, advanced]. */
export const REP_STANDARDS: Record<string, [number, number]> = {
  'push-up': [20, 40], 'pull-up': [8, 15], 'bar-dip': [10, 20], 'bodyweight-squat': [40, 80],
};
export const HOLD_STANDARDS_SEC: Record<string, [number, number]> = { plank: [60, 120], 'hollow-hold': [30, 60], 'wall-handstand-hold': [30, 60] };

export function levelFromReps(key: string, reps: number): Level {
  const s = REP_STANDARDS[key];
  if (!s) return 'beginner';
  return reps >= s[1] ? 'advanced' : reps >= s[0] ? 'intermediate' : 'beginner';
}
export function levelFromHold(key: string, sec: number): Level {
  const s = HOLD_STANDARDS_SEC[key];
  if (!s) return 'beginner';
  return sec >= s[1] ? 'advanced' : sec >= s[0] ? 'intermediate' : 'beginner';
}
