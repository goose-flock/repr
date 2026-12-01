// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Shared coach types. See docs/COACH.md section 3. Extend by adding, never renaming.

export type Archetype = 'hybrid' | 'strength' | 'hypertrophy' | 'general' | 'endurance' | 'calisthenics';
export type Level = 'beginner' | 'intermediate' | 'advanced';
export type MuscleGroup =
  | 'chest' | 'back' | 'delts' | 'biceps' | 'triceps' | 'quads' | 'hamstrings' | 'glutes' | 'calves' | 'abs';
export type Pattern =
  | 'squat' | 'hinge' | 'lunge' | 'h_push' | 'v_push' | 'h_pull' | 'v_pull' | 'core' | 'carry' | 'jump'
  | 'conditioning' | 'mobility';
export type BodyArea = 'neck' | 'shoulder' | 'elbow' | 'wrist' | 'lower_back' | 'hip' | 'knee' | 'ankle';
export type Equipment =
  | 'none' | 'pullup_bar' | 'rings' | 'dip_bars' | 'bench' | 'box' | 'bands' | 'jump_rope' | 'dumbbells'
  | 'kettlebell' | 'barbell' | 'rack' | 'cable' | 'machines' | 'treadmill' | 'bike' | 'rower';
export type Feel = 'too_easy' | 'right' | 'too_hard' | 'pain';

export interface Goal {
  archetype: Archetype;
  emphasis?: MuscleGroup[];
  skill?: { ladderId: string; stepKey: string };
  run?: { distanceKm?: number; targetDate?: number };
}

export interface Benchmark { moveId: string; reps?: number; loadKg?: number; holdSec?: number; at: number }

export interface Assessment {
  level: Level;
  equipment: Equipment[];
  daysPerWeek: 2 | 3 | 4 | 5 | 6;
  preferredDays?: number[];
  minutesPerSession: number;
  limits: { area: BodyArea; severity: 'avoid' | 'careful'; note?: string }[];
  bodyweightKg?: number;
  benchmarks: Benchmark[];
  run?: { continuousMin: number; weeklyMin: number; easyPaceSecPerKm?: number };
  /** moves the person likes (picked first when they fit) and moves they never want (never chosen). Pool ids. */
  favourites?: string[];
  avoidMoves?: string[];
}

export type Role = 'skill' | 'main' | 'accessory' | 'conditioning' | 'warmup';

export interface Slot { id: string; pattern: Pattern; role: Role; moveId: string; dayTemplate: string }

export interface PlannedExercise {
  moveId: string; catalogId?: string; ladder?: { id: string; stepKey: string };
  role: Role; group?: string;
  sets: number;
  reps?: [min: number, max: number]; holdSec?: number;
  loadKg?: number | 'calibrate';
  rir: number;
  restSec: number;
  cue?: string;
  unilateral?: boolean;     // both sides are performed, time counts twice
  deload?: boolean;         // a planned or reactive deload week; nothing done on it says anything about progress
  reduced?: boolean;        // a lighter session (fatigue, readiness, soreness); a miss on it is not counted
}

export interface SessionPlan {
  id: string;
  source: 'program' | 'generated';
  budgetMin: number; estMin: number;
  items: PlannedExercise[];
  label?: string;              // the day's name, e.g. "Lower body A" (program days only)
  explanation?: Explanation;   // why a generated or adjusted session looks the way it does
}

export interface RunPlan {
  kind: 'easy' | 'long' | 'tempo' | 'intervals' | 'recovery' | 'run_walk';
  durationSec: number; zone: 1 | 2 | 3 | 4 | 5;
  paceSecPerKm?: [fast: number, slow: number];
  intervals?: { reps: number; workSec: number; restSec: number };
  /** What the session is done on when running is off the table (an avoid limit on the knee or ankle). Absent = a run. */
  modality?: 'bike' | 'rower' | 'walk';
}

export interface DayPlan {
  weekday: number;
  type: 'strength' | 'run' | 'rest' | 'recovery';
  lowerBodyLoad: 'none' | 'light' | 'heavy';
  session?: SessionPlan;
  run?: RunPlan;
  explanation?: Explanation;
}

export interface WeekPlan { index: 0 | 1 | 2 | 3; kind: 'loading' | 'deload'; days: DayPlan[] }

export interface Block {
  index: number;
  levelAtStart: Level;
  slots: Slot[];
  weeklySetTargets: Record<MuscleGroup, number>;
  weeks: WeekPlan[];
}

export interface Program {
  id: string; goal: Goal; assessment: Assessment;
  engineVersion: string; seed: number; startedAt: number;
  blocks: Block[];
}

export interface CheckIn {
  at: number; scope: 'before' | 'exercise' | 'session';
  sessionId?: string; moveId?: string;
  feel?: Feel; painArea?: BodyArea;
  soreness: MuscleGroup[]; readiness?: 1 | 2 | 3 | 4 | 5; timeAvailableMin?: number;
  source: 'tap' | 'text';
}

export interface Performance {
  sessionId: string; at: number; moveId: string; planned: PlannedExercise;
  sets: { reps?: number; loadKg?: number; holdSec?: number; rpe?: number }[];
}

export interface RunResult {
  at: number; planned?: RunPlan; distanceM: number; durationSec: number; avgPaceSecPerKm: number; feel?: Feel;
  /** The day's reference the run answers ("coach:2026-11-21", src/flock/refs.ts). Set by "I ran it" and by runr's report. */
  ref?: string;
  /** Set for a run that came from another app: the (source, externalId) it was imported under. A run without it was logged by hand. */
  origin?: { source: string; externalId: string };
}

export type ReasonCode =
  | 'top_of_range' | 'missed_twice' | 'pain' | 'readiness_low' | 'time_short'
  | 'too_easy' | 'first_miss' | 'ladder_up' | 'hold_up' | 'load_up' | 'calibrate' | 'deload_planned'
  | 'deload_reactive' | 'reentry' | 'run_up' | 'run_hold' | 'run_placement' | 'sets_up' | 'sets_down'
  | 'too_hard_hold' | 'added_load' | 'range_up' | 'tempo_slower' | 'pain_area' | 'readiness_critical'
  | 'pain_repeat' | 'pain_drop' | 'session_too_hard' | 'readiness_very_low' | 'soreness' | 'under_mv' | 'deload_session'
  | 'day_focus' | 'run_downgraded' | 'recovery' | 'new_block' | 'volume_growth' | 'run_swapped'
  | 'day_plan' | 'rest_day' | 'run_day' | 'generated' | 'deload_week' | 'without_swap' | 'without_drop' | 'spare_area' | 'swap_today'
  | 'swap_block' | 'move_day' | 'skip_day' | 'limit_set' | 'limit_clear' | 'week_deload' | 'replan' | 'schedule' | 'equipment_set'
  | 'draft' | 'retype_day' | 'away' | 'checkin_excused' | 'careful_exclude';

export interface Explanation {
  code: ReasonCode;
  params: Record<string, string | number>;
  text: string;
}

export type Adaptation = { scope: 'today' | 'next_session' | 'next_week' | 'next_block'; explanation: Explanation } & (
  | { kind: 'load'; moveId: string; fromKg: number; toKg: number }
  | { kind: 'reps'; moveId: string; from: [number, number]; to: [number, number] }
  | { kind: 'hold'; moveId: string; fromSec: number; toSec: number }
  | { kind: 'ladder'; moveId: string; from: string; to: string }
  | { kind: 'sets'; target: string; from: number; to: number }
  | { kind: 'swap'; from: string; to: string }
  | { kind: 'drop'; moveId: string }
  | { kind: 'deload'; range: 'session' | 'week' }
  | { kind: 'run'; field: 'durationSec' | 'pace' | 'kind' | 'day'; from: number | string; to: number | string }
);

export interface MoveState {
  moveId: string;
  ladder?: { id: string; stepKey: string };
  loadKg?: number | 'calibrate';
  reps: [number, number];
  holdSec?: number;
  hitStreak: number;
  missStreak: number;
  topStreak: number;          // consecutive sessions at the top of the range
  lastFeel?: Feel;
  lastDropAt?: number;        // session ordinal of the last load drop
  painAt: number[];           // timestamps of pain flags
  blockMisses?: number;       // misses in the current block (linear progression stalls at 3)
  mode?: 'linear' | 'double'; // beginners' main lifts start linear
  easyStreak?: number;        // consecutive sessions the user called this move too easy
  painAreas?: BodyArea[];     // body area of each entry in painAt, same order
  lastLoadKg?: number;        // load actually used last session (readiness caps increases here)
  scores?: number[];          // last three performance scores (e1RM, reps or hold); cleared when the prescription changes
  // added by the engine
  repsByRole?: Partial<Record<Role, [number, number]>>;   // the rep range the user is on, per role the move was used in (main and accessory differ)
  supersededBy?: string;      // a ladder move whose rung changed: the pool move that carries on from here
  lastAt?: number;            // time of the last performance of this move
  lastMean?: { mean: number; key: string };   // mean reps per set last time and the weight and rung it was at, for the performance-drop signal
}

export interface FatigueSignal {
  kind: 'readiness_low' | 'session_too_hard' | 'perf_drop' | 'soreness_repeat';
  at: number;
}

export interface CoachState {
  moves: Record<string, MoveState>;
  weeklySets: Record<MuscleGroup, { target: number; done: number }>;
  fatigue: { signals: FatigueSignal[]; reactiveDeloadAt?: number };
  run: { weeklyMinTarget: number; lastWeekMin: number };
  exclusions: { area: BodyArea; until?: number }[];
  level: Record<Pattern, Level>;
  weeklyDoneHistory?: Partial<Record<MuscleGroup, number[]>>;   // hard sets done per completed week, oldest first
  // added by the engine (all optional, all derived)
  now?: number;                                   // time of the latest log entry the state was built from
  lastSessionAt?: number;                         // time of the latest finished strength session
  recent?: { checkIns: CheckIn[]; runs: RunResult[] };            // the trailing 7 days, for the weekly pass
  setBump?: Partial<Record<MuscleGroup, number>>; // sets added to the block's week-1 targets by weekly passes
  recentSets?: number[];                          // hard sets in each of the last three strength sessions, oldest first
  reactiveHistory?: number[];                     // when each reactive deload began
  runHold?: number[];                             // weeks (from the program start) whose run volume is held because the week before felt too hard
}

export type Measure = 'reps' | 'hold' | 'load_reps' | 'added_load_reps' | 'duration' | 'distance';

/** One hand-tagged move of the coach pool (docs/COACH.md section 2). */
export interface PoolMove {
  id: string;                         // stable pool id; each ladder rung has its own
  name: string;
  catalogId?: string;                 // demo video / instructions in the 872-exercise catalog
  ladder?: { id: string; stepKey: string };
  pattern: Pattern;
  equipment: Equipment[];             // ALL required; [] or ['none'] = nothing needed
  primary: MuscleGroup[];
  secondary: MuscleGroup[];
  measure: Measure;
  stresses: BodyArea[];               // joints loaded; an 'avoid' limit drops the move
  fatigue: 1 | 2 | 3;
  skill?: boolean;                    // needs a fresh body: placed first, low reps / short holds
  unilateral?: boolean;
  increment?: number;                 // smallest load step in kg
  minLevel?: Level;                   // standalone (non-ladder) moves only
  fallback?: boolean;                 // a weaker stand-in, chosen only when nothing better serves the pattern with the user's equipment
  cue?: string;
  repCap?: number;                    // slow, brutal reps (a Nordic): the range never goes above this many reps
  maxSets?: number;                   // and never gets more sets than this
}
