# The Repr coach

> The engine is free and runs on the phone; hosted model features are part of Honk.

Inputs: the data layer in `src/data`. Code lives in `src/coach/`: pure TypeScript, no React, no Expo, no network, vitest tests.

## 1. Decision: a deterministic engine, the model only at the edges

The coach is a deterministic programming engine. Given the same goal, assessment, history and seed it produces the
same program, the same session and the same adaptation. A language model may later do exactly three things around it:
turn free text into a structured check-in, pick one of 2-4 options the engine already approved, and rephrase the
engine's explanation sentences. It never writes sets, reps, loads, exercises, run paces or schedules.

Why:
- **Safety is checkable.** "No load jump above a safe step" and "no session over the time budget" are properties of
  a function we can run 10,000 times in a simulator. They are not properties of a prompt.
- **It works in airplane mode.** Taps (too easy / right / too hard / pain, readiness 1-5, minutes) drive everything;
  the model is an optional layer, so a missed network call degrades wording, never training.
- **Cost.** The engine costs nothing per call and runs on the phone; model calls stay rare and small.
- **Explanations are honest.** Each change carries a reason code computed from the data, so the sentence states the
  actual cause, not a story written afterwards.
- **It evolves by rules a person can read.** Progression over months comes from progressive overload, ladders and
  block-to-block volume growth, all visible in this file.

## 2. Data reality and the coach pool

The 872-exercise catalog is fine for search and demos and unfit for programming as-is:
- `measurementType` is `weight_and_reps` for 868 of 872 entries (holds and runs included).
- `equipmentType: none` covers ring dips, pull-ups and rope climbs, so it cannot mean "no equipment".
- Muscle tags are noisy (`ring-dips` lists glutes and quads; `pullups` lists upper chest).

So generated sessions draw only from a curated **coach pool** (`src/coach/pool.ts`, about 120 movements). Each
entry links to a `catalogId` (demo video, instructions) or a ladder step key, and carries the tags the engine needs:
movement pattern, required equipment, primary/secondary muscle groups, measurement (reps, hold, load + reps,
added load + reps, duration, distance), stressed joints, fatigue cost (1-3), skill flag, unilateral flag, and the
smallest load increment. A user can still pick any catalog exercise for a manual session. The coach accepts a swap to
it only when the pool maps it, so the pool grows by tagging, not by trusting raw catalog fields.

Ladder additions needed for the bodyweight goals (data work): a row ladder (inverted row, ring row,
archer ring row, tuck front lever row), a hinge ladder (glute bridge, single-leg glute bridge, single-leg bodyweight
RDL, Nordic negative), an L-sit ladder, a jump-rope ladder (30/30 intervals, 60/30, continuous 5 min, double-under
attempts, double-unders), and ring variants mapped onto the existing pull and dip ladders.

## 3. Interfaces (`src/coach/types.ts`)

```ts
export type Archetype = 'hybrid' | 'strength' | 'hypertrophy' | 'general' | 'endurance' | 'calisthenics'
export type Level = 'beginner' | 'intermediate' | 'advanced'
export type MuscleGroup = 'chest' | 'back' | 'delts' | 'biceps' | 'triceps' | 'quads' | 'hamstrings' | 'glutes' | 'calves' | 'abs'
export type Pattern = 'squat' | 'hinge' | 'lunge' | 'h_push' | 'v_push' | 'h_pull' | 'v_pull' | 'core' | 'carry' | 'jump' | 'conditioning' | 'mobility'
export type BodyArea = 'neck' | 'shoulder' | 'elbow' | 'wrist' | 'lower_back' | 'hip' | 'knee' | 'ankle'
export type Equipment = 'none' | 'pullup_bar' | 'rings' | 'dip_bars' | 'bench' | 'box' | 'bands' | 'jump_rope' | 'dumbbells'
  | 'kettlebell' | 'barbell' | 'rack' | 'cable' | 'machines' | 'treadmill' | 'bike' | 'rower'   // 'full_gym' expands to all
export type Feel = 'too_easy' | 'right' | 'too_hard' | 'pain'          // same values as src/data/repo/session.ts

export interface Goal {
  archetype: Archetype
  emphasis?: MuscleGroup[]            // hypertrophy priorities, max 2
  skill?: { ladderId: string; stepKey: string }   // calisthenics target, e.g. muscle-up
  run?: { distanceKm?: number; targetDate?: number }  // endurance / hybrid event, optional
}

export interface Assessment {
  level: Level                        // self-reported; benchmarks override per movement
  equipment: Equipment[]
  daysPerWeek: 2 | 3 | 4 | 5 | 6
  preferredDays?: number[]            // 0 = Monday
  minutesPerSession: number           // 15..120
  limits: { area: BodyArea; severity: 'avoid' | 'careful'; note?: string }[]
  bodyweightKg?: number
  benchmarks: Benchmark[]             // optional tests: max push-ups, pull-ups, plank, squat reps, known 5RM
  run?: { continuousMin: number; weeklyMin: number; easyPaceSecPerKm?: number }
}
export interface Benchmark { moveId: string; reps?: number; loadKg?: number; holdSec?: number; at: number }

export interface Program {
  id: string; goal: Goal; assessment: Assessment
  engineVersion: string; seed: number; startedAt: number
  blocks: Block[]                     // the current block is concrete; the next is planned at its end
}
export interface Block {
  index: number                       // 0, 1, 2 ... over months
  levelAtStart: Level
  slots: Slot[]                       // exercise choices fixed for the block
  weeklySetTargets: Record<MuscleGroup, number>   // week 1 hard sets; weeks 2-3 grow, week 4 deloads
  weeks: WeekPlan[]                   // always 4
}
export interface Slot { id: string; pattern: Pattern; role: Role; moveId: string; dayTemplate: string }
export type Role = 'skill' | 'main' | 'accessory' | 'conditioning' | 'warmup'
export interface WeekPlan { index: 0 | 1 | 2 | 3; kind: 'loading' | 'deload'; days: DayPlan[] }
export interface DayPlan {
  weekday: number
  type: 'strength' | 'run' | 'rest' | 'recovery'
  lowerBodyLoad: 'none' | 'light' | 'heavy'      // used by run placement
  session?: SessionPlan
  run?: RunPlan
  explanation?: Explanation           // stored in program_day.rationale
}

export interface SessionPlan {
  id: string
  source: 'program' | 'generated'     // generated = guided workout with no program day
  budgetMin: number; estMin: number   // estMin <= budgetMin, always
  items: PlannedExercise[]            // in order; supersets share a group id
}
export interface PlannedExercise {
  moveId: string; catalogId?: string; ladder?: { id: string; stepKey: string }
  role: Role; group?: string
  sets: number
  reps?: [min: number, max: number]; holdSec?: number
  loadKg?: number | 'calibrate'       // external load, or added load for bodyweight moves
  rir: number                         // reps in reserve target (RPE = 10 - rir)
  restSec: number
  cue?: string
}
export interface RunPlan {
  kind: 'easy' | 'long' | 'tempo' | 'intervals' | 'recovery' | 'run_walk'
  durationSec: number; zone: 1 | 2 | 3 | 4 | 5
  paceSecPerKm?: [fast: number, slow: number]
  intervals?: { reps: number; workSec: number; restSec: number }
}                                     // maps onto RunSpec on a program_day of type 'run', executed in runr

export interface CheckIn {            // normalised from src/data check_in rows, or from parsed text
  at: number; scope: 'before' | 'exercise' | 'session'
  sessionId?: string; moveId?: string
  feel?: Feel; painArea?: BodyArea
  soreness: MuscleGroup[]; readiness?: 1 | 2 | 3 | 4 | 5; timeAvailableMin?: number
  source: 'tap' | 'text'
}
export interface Performance {        // derived from a finished session
  sessionId: string; at: number; moveId: string; planned: PlannedExercise
  sets: { reps?: number; loadKg?: number; holdSec?: number; rpe?: number }[]
}
export interface RunResult {          // a runr session reported back (source 'runr', idempotent on external_id)
  at: number; planned?: RunPlan; distanceM: number; durationSec: number; avgPaceSecPerKm: number; feel?: Feel
}

export type Adaptation = { scope: 'today' | 'next_session' | 'next_week' | 'next_block'; explanation: Explanation } & (
  | { kind: 'load'; moveId: string; fromKg: number; toKg: number }
  | { kind: 'reps'; moveId: string; from: [number, number]; to: [number, number] }
  | { kind: 'hold'; moveId: string; fromSec: number; toSec: number }
  | { kind: 'ladder'; moveId: string; from: string; to: string }
  | { kind: 'sets'; target: string; from: number; to: number }    // moveId or MuscleGroup
  | { kind: 'swap'; from: string; to: string }
  | { kind: 'drop'; moveId: string }
  | { kind: 'deload'; range: 'session' | 'week' }
  | { kind: 'run'; field: 'durationSec' | 'pace' | 'kind' | 'day'; from: number | string; to: number | string }
)
export interface Explanation {
  code: ReasonCode                    // e.g. 'top_of_range', 'missed_twice', 'pain', 'readiness_low', 'time_short'
  params: Record<string, string | number>
  text: string                        // one sentence from the template table; the model may rephrase (section 6)
}

export interface CoachState {         // derived, never stored: deriveState() rebuilds it from program + logs
  moves: Record<string, MoveState>    // ladder step, load, rep target, hit/miss streaks, last feel, pain flags
  weeklySets: Record<MuscleGroup, { target: number; done: number }>
  fatigue: { signals: FatigueSignal[]; reactiveDeloadAt?: number }
  run: { weeklyMinTarget: number; lastWeekMin: number }
  exclusions: { area: BodyArea; until?: number }[]
  level: Record<Pattern, Level>       // per-pattern level, re-estimated every block
}
```

Engine entry points (`src/coach/engine.ts`), all pure:

```ts
createProgram(i: { goal; assessment; history: Performance[]; pool; ladders; seed }): Program
deriveState(program, history: Performance[], runs: RunResult[], checkIns: CheckIn[]): CoachState
planToday(program, state, before?: CheckIn, now?: number): SessionPlan | RunPlan | { rest: Explanation }
generateSession(goal, assessment, state, before?: CheckIn): SessionPlan        // guided workout, no program needed
adaptAfterSession(program, state, perf: Performance[], checkIns: CheckIn[]): Adaptation[]
adaptWeek(program, state): Adaptation[]                                         // runs at week end
nextBlock(program, state): Block
estimateMinutes(plan: SessionPlan): number
```

Storage (as built, 2026-11-20): the program record is JSON on the `program` row (`source: 'coach'`), the plan of every
handed-out session is JSON on that session's own row (`session.coach_plan`, migration 2), and check-ins are `check_in`
rows. The `program_week` / `program_day` / `workout` rows for the UI are not written yet (README-coach.md, Known gaps). Coach state is
event-sourced from sessions, runr reports and check-ins, so it syncs for free and a reinstall rebuilds it. The engine
version and seed go in `program.description` JSON until a schema migration adds columns.

## 4. Rules (established practice the engine encodes)

Principles named: progressive overload; specificity (train what the goal needs); stimulus-recovery-adaptation
(each muscle about twice a week); the novice effect (linear progression while it works); double progression;
autoregulation by RPE/RIR; volume landmarks (MV / MEV / MAV / MRV) in hard sets per muscle per week; block
periodisation with a planned deload (3 loading weeks : 1 deload); fatigue management and reactive deloads; exercise
order (skill, then compound, then accessory); structural balance (pull at least equal to push); 80/20 intensity
distribution for endurance; gradual run-volume increase (about 10% a week); managing concurrent-training interference;
reversibility (re-entry after a layoff).

**4.1 Goal profiles.** Reps and RIR per role; sets are hard sets per muscle per week at block start (beginner / intermediate+).

| Archetype | Main | Accessory | Rest main / acc | Weekly sets | Runs per week |
|---|---|---|---|---|---|
| strength | 3-6 @ RIR 2-3 | 6-10 @ RIR 2 | 180 / 90 s | 6 / 10, cap 14 | 0 (optional easy) |
| hypertrophy | 6-10 @ RIR 2 | 10-15 @ RIR 1-2 | 120 / 75 s | 8 / 12, cap 20 | 0 |
| general | 8-12 @ RIR 3 | 10-15 @ RIR 2 | 90 / 60 s | 6 / 8, cap 12 | 1 easy |
| endurance | 6-10 @ RIR 3 | 10-15 @ RIR 2 | 90 / 60 s | 4 / 6, cap 8 | 3-5, 80/20 |
| hybrid | 5-8 @ RIR 2 | 8-15 @ RIR 2 | 150 / 75 s | 6 / 10, cap 14 | 2-3: easy, quality, long |
| calisthenics | skill 3-5 or 10-20 s holds, fresh | 6-12 @ RIR 2 | 150 / 75 s | 6 / 10, cap 14 | 0 (rope conditioning) |

Caps are the engine's MRV stand-in; MV is half the start value; a group under MV for 2 weeks gets a set added.

**4.2 Splits from days per week.** Strength days / run days: hybrid 3→2/1, 4→2/2, 5→3/2, 6→4/2; endurance 3→1/2, 4→1/3,
5→2/3, 6→2/4; other archetypes all strength days (general adds an easy run at 4+). Templates: 2-3 strength days =
full body (A/B alternating); 4 = upper/lower x2; 5 = upper/lower/push/pull/legs; 6 = push/pull/legs x2. Preferred
days are honoured first; no more than 3 training days in a row for beginners, rest days spread.

**4.3 Exercise selection.** Filter the pool by equipment, `avoid` limits (drop moves stressing that area) and
per-pattern level (ladder step from benchmarks, else the lowest step the level allows). Every week covers squat or
lunge x2, hinge, h_push, v_push, h_pull, v_pull and core, unless a limit excludes the pattern; h_pull + v_pull sets
>= 0.9 x push sets at all times. A set counts 1 toward each primary group and 0.5 toward each secondary. Order: warmup
(5 min, pattern rehearsal), skill, main, accessory, conditioning. Slots stay fixed for the block so progress is
measurable; at a block boundary keep mains, rotate at most a third of accessories, prefer rotations that fill
under-target groups. Ties break by the program seed. `careful` limits keep the move but cap RIR at 3 and load steps at
half size.

**4.4 Progression (per move, after each session).**
- Load + reps (double progression): when every set reaches the top of the range at or above target RIR, add one
  load step next session and reset reps to the bottom. Load step = the move's smallest increment (barbell 2.5 kg,
  dumbbells the next pair; beginners' lower-body mains may take two increments inside the cap). **Safe step cap:** never more than
  max(increment, 5% of current load) upper body, max(increment, 7.5%) lower body, one step per session.
- Beginners on mains use linear progression: one step every session the target is hit, until it stalls (3 misses in
  a block); then that move switches to double progression. This is how "beginner now, much more in 2 months" happens.
- Bodyweight reps: same double progression on reps; when the top of the range is hit on 2 consecutive sessions with
  feel right or too easy, move **up one ladder rung**, reps reset to the bottom of the range, sets unchanged. At the
  top rung, add load in 2.5 kg steps if a belt or vest is listed, else extend the range (max 20) or slow the tempo.
- Holds: +5 s per session up to the target, then the next rung at the starting hold.
- Missed target (below the bottom of the range, or RPE above target + 1): first miss repeats; second consecutive miss
  drops load 5-10% (or one rung for ladders, or 2 reps from the range); never two drops in a row without a session between.
- Calibration: unknown loads start as `'calibrate'`: the session shows the RIR target, the user picks the weight,
  the first logged set sets the load at about 90% of the estimated working weight.

**4.5 Check-ins.**

| Signal | Next session / today | Next week |
|---|---|---|
| exercise too_easy | one progression step now even if the range top was not reached (still within the safe step) | counts toward +1 set for its group |
| exercise right | normal rule 4.4 | normal |
| exercise too_hard | no progression; if reps were also missed, it counts as a miss | group sets held |
| exercise pain | stop that move today; next time swap to an easier rung or a pool move that does not stress that area; never progress a painful move | second pain in the same area within 14 days: exclude the area for 2 weeks and say to see a professional if it persists |
| session too_hard | -1 set on the two highest-fatigue items | if 2 in a week: hold all set targets |
| session too_easy (x2 in a week) | - | +1 set on under-target groups, up to the cap |
| soreness in a group planned heavy | that group -1/3 sets, lower-eccentric variant first | - |
| readiness 1 | offer recovery: 20 min mobility + easy zone 2 | fatigue signal |
| readiness 2 | -1 set per item, RIR +1, no load increases | fatigue signal |
| readiness 3-5 | as planned (no bonus work) | - |
| time available < planned | fit to time (4.6) | if 3 sessions in a row fit short: replan with that budget |

**4.6 Time fitting.** Estimate = warmup + per set (reps x 3.5 s or hold or duration, + rest) + 45 s per exercise
change. Over budget: cut in order: conditioning, last accessory, accessory sets down to 2, pair non-competing
accessories into supersets (antagonists share rest), then main sets down to 3. Skill work and the first main lift are
never dropped. Under 15 minutes the engine offers a 15-minute circuit of the day's patterns instead.

**4.7 Fatigue and deloads.** Planned: week 4 of every block is a deload (sets x0.6, RIR +2, loads held; beginners
x0.75, and every move loses at least one set). Deload weeks and lighter sessions are never judged: a miss or fewer reps
there is not a miss or a drop. Reactive, from signals in a rolling 7 days: readiness <= 2 twice, two too_hard sessions, performance drop on
2+ moves across 2 sessions (e1RM or reps at the same load, effort and set count down 5%+), or the same group sore at two session starts.
One signal reduces the next session (as readiness 2); two signals pull the deload forward to the coming week and the
block restarts its loading weeks after it. A missed session shifts the plan; over 7 days off, a re-entry week
(loads -10%, sets -1); over 21 days, a short re-assessment and a new block.

**4.8 Runs (hybrid, endurance, general).** Executed in runr from a `program_day` of type `run` with its RunSpec;
runr reports the session back (`source: 'runr'`, idempotent on `external_id`) and the user taps a feel. Run kinds
per week: hybrid = easy + one quality (tempo or intervals) + long at 5+ days; endurance = 80% of minutes zone 1-2,
20% tempo/intervals, one long run at no more than 30% of the week. Volume grows at most 10% a week, falls 30% in the
deload week; beginners start with run/walk from `continuousMin`. Progression: a run completed in its zone with feel
right raises next week's target; too_hard or a missed run holds it; pain follows 4.5. **Placement:** no quality or
long run the day before or the day after a heavy lower-body day, and never on the same day; easy runs may follow an
upper day. If the week cannot satisfy this, the quality run becomes an easy run.

**4.9 Growth over months.** At each block end: per-pattern level re-estimated from ladder rung and relative load
(for example level `intermediate` on v_pull from 8+ strict pull-ups); week-1 set targets of the next block = the
previous block's week-3 targets minus 2 when the block had no reactive deload, else unchanged; rep ranges shift toward
the goal's intermediate ranges as levels rise; run volume continues from the last loading week. Days and minutes
change only when the user changes the assessment; the engine suggests a change when 4 straight weeks show every
session finished early or under-target groups it cannot fit.

**4.10 Explanations.** Every Adaptation and every changed day gets exactly one sentence from a template keyed by
reason code, at most 140 characters, plain words, numbers in the user's units. Examples:
`top_of_range`: "You hit 3 x 12 ring rows twice, so next time it's archer ring rows."
`missed_twice`: "Two sessions short of 5 reps at 80 kg, so the squat drops to 75 kg to rebuild."
`run_placement`: "The intervals moved to Thursday so they don't land the day before heavy legs."
`readiness_low`: "You rated readiness 2, so today is one set lighter with no weight increases."

## 5. Guided and generated workouts

`planToday` returns the program day, adjusted by the before check-in (readiness, soreness, minutes). With no program
or on an unplanned day, `generateSession` builds one: it picks the patterns furthest below this week's targets that
were not trained hard in the last 48 h, takes each move at the user's current rung and load from history (or the
assessment), applies the goal's reps/RIR/rest and fits the time. Guided mode shows the demo (catalog `videoUrl`), one
cue per move and the rest timer; it is the same session screen as manual workouts.

## 6. The model boundary

`src/coach/model.ts` will define the interface (not written yet). Two implementations: hosted through goose-agents (part of Honk) and the user's own key (BYOK). Without either the
deterministic defaults run, so the coach itself never depends on a plan or a network.

```ts
export interface CoachModel {
  parseCheckIn(text: string, ctx: { moves: { id: string; name: string }[] }): Promise<Partial<CheckIn>>
  choose<T extends { id: string; label: string }>(options: T[], preference: string): Promise<string>   // returns an option id
  phrase(explanations: Explanation[]): Promise<string[]>
  weekNote(digest: WeekDigest): Promise<string>     // up to 3 sentences, built only from digest facts
}
```

Guardrails, enforced by the engine, not by the prompt:
- Output is schema-validated (structured outputs). Enum values outside the types are dropped; `choose` must return
  one of the offered ids, else the engine takes option 0.
- `phrase` / `weekNote` output must contain exactly the numbers and exercise names in `params` / the digest (checked
  by a token comparison), be one sentence (or up to 3 for the note) and stay under 160 characters per sentence; else
  the template text stands.
- A keyword check (pain, hurt, sharp, twinge, injury, swollen) on raw text always raises a pain-confirm tap, whatever
  the parser returns. The model can make the coach more careful, never less.
- The model never sees or emits set/rep/load prescriptions as editable output; the chat is built and gets engine tools instead (section 10 and
  `docs/honk-chat.md`).
- Every model call has a deterministic default, so the coach runs fully without the network.

## 7. Evaluation harness (`src/coach/sim/`)

A seeded simulator runs the engine for 12 weeks per athlete and asserts properties. No model calls: check-ins are taps.

**Athlete model.** Hidden per-move capacity (e1RM or max reps or max hold), per-group recovery capacity (its true
MRV), adaptation rate by level (beginner fast, advanced slow), adherence, time variance, readiness noise. Each set
performed = capacity x (1 - fatigue penalty) +/- noise; fatigue accumulates with sets x fatigue cost above the
athlete's recovery; capacity grows with weekly sets between MEV and the true MRV and stalls above it. Feel comes from
achieved RIR vs target (2+ spare = too_easy, within 1 = right, below = too_hard); pain fires when a limited area is
loaded or a load jumps beyond 10% (so the safety property is also measured, not only asserted).

**Athletes** (`sim/athletes.ts`):
1. Hybrid, intermediate calisthenics, rings + pull-up bar + jump rope, 4 days, 45 min; starts at wall HSPU x5,
   ring pull-ups x8, ring dips x8, 30 air squats, 60 s plank, 20 min continuous run. Expect the coach to add hinge
   and row work the current routine lacks.
2. True beginner, no equipment, general fitness, 3 days, 30 min.
3. Intermediate barbell lifter, strength, full gym, 4 days, 75 min.
4. Home hypertrophy, adjustable dumbbells + bench, 5 days, 45 min, emphasis chest and back.
5. Endurance-first runner, bands only, 5 days, 2 strength sessions of 30 min.
6. Hybrid with an `avoid` knee limit.
7. Inconsistent: adherence 60%, minutes vary 20-60, one 10-day gap.
8. Low recovery: true MRV 60% of the table cap (must trigger reactive deloads).

**Properties** (each a vitest test over all athletes and 20 seeds):
1. Monotone progress: athletes with adherence >= 0.9 and no pain end weeks 4, 8 and 12 with a non-decreasing
   performance score per main move (e1RM, or rung x 100 + reps, or hold), and week 12 above week 0 on every main move.
2. Deload after overreach: whenever two fatigue signals occur in 7 days, the next session is reduced and a deload week
   starts within 7 days; athlete 8 gets at least one reactive deload, athletes 1-4 none in most seeds.
3. Safe steps: between consecutive prescriptions of a move, load rises by no more than the safe step, ladders move at
   most one rung, rep ranges move by at most one reset.
4. Time budget: every session's estimate <= the budget of that day (assessment or before check-in); the simulated
   duration is within 15% of the estimate.
5. Balance: every week covers the required patterns not excluded by limits; pull sets >= 0.9 x push sets; no
   non-excluded group under its MV for 2 straight weeks.
6. Runs placed away from heavy legs: no quality or long run the day before, the day of or the day after a heavy
   lower-body day; weekly run minutes rise at most 10%.
7. Constraints hold: only listed equipment, no move stressing an `avoid` area, a pain-flagged move is never progressed
   at its next appearance.
8. Every Adaptation has an Explanation whose numbers match its fields, at most 140 characters, one sentence.
9. Determinism: the same inputs and seed give the same program and adaptations (deep equality).

A report script prints per-athlete curves (score per week, sets per group, run minutes) so a reviewer can read the
12 weeks, not only pass/fail.

## 8. Milestones and later

**Done:** types, pool (about 120 moves) and the new ladders, `createProgram`, `deriveState`, `planToday`,
`generateSession`, `adaptAfterSession`, `adaptWeek`, `nextBlock`, template explanations, mapping to
program/workout/check_in rows, the simulator with the 8 athletes and 9 properties. Onboarding (goal, assessment,
optional benchmarks), Today shows the coach's day with its sentence, check-in taps after exercise and session, runr
hand-off and report-back, block review screen. The engine itself is free and ungated.

**Goal:** a user picks hybrid, trains two weeks, sees check-ins change the plan with sensible sentences; after eight
weeks measurably stronger and fitter by the engine's own scores and by benchmarks re-tested.

**Not yet:** the model edges through a `CoachModel` interface: hosted (Honk) or the user's own key (BYOK).

**Later:** Health Connect (heart rate zones for runs, resting HR or HRV into readiness);
re-test weeks with 1RM or max-rep estimates; more periodisation styles per lift (weekly undulating for advanced);
cleaning catalog tags upstream in repr-api so the pool can grow to the whole catalog; multi-goal programs; race-date tapering.

## 9. Layout

`src/coach/`: `types.ts` (section 3), `pool.ts` (curated moves), `rules/` (`goals`, `split`, `select`, `progress`,
`fatigue`, `time`, `runs`, `explain`), `engine.ts`, `sim/` (athletes, simulator,
`properties.test.ts`, report).

## 10. Goosie tools

The model gets twelve tools and still sets no number. What changed in the engine for them. The files named are in `src/coach/`.

**Careful limits take patterns out (`rules/careful.ts`).** `CAREFUL_EXCLUDES` says which patterns are not usable while an
area is on `careful`; today only `shoulder: ['v_push']`. A careful limit used to keep every move and only cap effort and halve
load steps, so a careful shoulder still got overhead presses. Now:
- `isUsable` (`generate/select.ts`) refuses the pattern, so generation, guided sessions, `swap_options`, `draft_session` and
  the usable list all leave it out. `Env` also carries `avoidMoves` (the person's never list, `Assessment.avoidMoves`).
- A template slot whose pattern is out takes the nearest allowed one: a main `v_push` becomes an `h_push` accessory, and is left
  out when the day already has two (`remapExcluded`, `generate/program.ts`).
- At read time (`ext/careful.ts`, called at the end of `applyOverrides`) a program generated before the rule loses the same
  moves in every week: the same replacement or none, warm-ups go with the move, minutes are re-estimated, block slots dropped.
  The program on disk is untouched; lifting the limit brings the old plan back.
- Today says "No overhead pressing while the shoulder limit is on." (`changes`) when the stored plan had one. It is a note, not
  a change the person asked for: a "shorter" request that changes nothing is still refused.
- Property P10 (`sim/properties.ts`, `sim/careful.test.ts`): the 8 athletes with a careful shoulder, 20 seeds, no `v_push` in any
  program week or session. It is not part of `checkAll`: it only applies to athletes that carry such a limit.

**Draft (`ext/draft.ts`).** `ChangeRequest { kind: 'draft' }`. Without `moves` it is today's rework as before (constraints), and
on a rest or run day a guided workout of the asked focus (`TodayState.draftFocus` steers `generateSession` through
`GenerateContext.patterns`). With `moves` the model names ids and roles and the engine does the rest: each move must be usable
(equipment, limits, careful exclusions, recent pain, the day's `without` and `spare`); sets, reps, rest and loads come from
`buildExercise` and the person's state; warm-up ramps and the minutes fit are the generator's. The person's typed numbers
(`DraftMove.user`) are used as given, also after the fit. A typed load above `isSafeLoadJump` from the best set still makes a
proposal, with `warning` ("Above your usual jump; best is 92.5 kg × 5"); the engine never makes such a jump itself. The built
session is kept in `TodayState.draft` (kv `coach.today`, an optional field: old values read as before) and stands for the
day; Undo is the `today` undo.

**Retype (`ext/retype.ts`, `ext/rebuild.ts`).** `retype_day { weekday, focus }` is an override for the rest of the block: the day
is rebuilt from the pool for that focus with the guided generator. If the new focus is a heavy leg day (lower, legs, full) and a
neighbouring day is heavy too, the two days trade types (the neighbour takes the day's old focus), and the sentence says so;
if the old type was heavy too it is refused. Rest and run days cannot be retyped.

**Away (`ext/away.ts`).** `away { from, to, equipment[], dumbbellMaxKg? }` is an override over a date window stored as the
(program week, weekday) pairs it covers, so applying it needs no clock. Strength sessions inside it are rebuilt from the pool for
the equipment given, dumbbell loads are capped, runs are untouched, and `note` says when the usual program is back (the day
after `to`). When a day inside the window is read, whatever the person's state would put back that needs other equipment goes
through the same "no ..." pass as the one-tap alternatives, and the caps apply again.

**Check-in causes (`ext/checkin.ts`).** A cause is a `check_in` row of scope `before` with the session id and the note
`cause:<cause>[;move:<pool id>]`, so no screen that reads taps sees it and no migration is needed. `bad_day`, `sleep`,
`stress` and `ill` excuse the session (or that move): its "too hard" tap still means no progression, so the weight stays, but a
miss on it is not counted (the performance is read as `reduced`) and, for a whole session, the session's "too hard" no longer
takes sets off or counts as a fatigue signal. `too_heavy` excuses nothing: the rules that were already there stand. `too_light`
is stored as a too-easy tap. `recordCheckin` (a Finish chip) applies at once and returns the engine's sentence; the model's
`record_checkin` is `ChangeRequest { kind: 'checkin' }`, a card with one OK, and Undo rewrites the rows it added.

**The interview and the first program.** `replan` gains `favourites` (picked first when they fit), `avoidMoves` (never chosen),
`anchors` (the person's lifts, stored as benchmarks with `at = now`). With no program, `replan` with goal, level, equipment,
days and minutes makes the first program, and a `limit` agreed before that is kept (kv `coach.pendingLimits`) and taken in: the
open-ended ones become the program's limits, timed ones overrides. Undo of a first program archives it.

**Previews.** Every proposal carries `label`, and where it makes sense `title`, numbered `rows` (name, the engine's figure in the
person's unit, `pr` when the planned load equals the best set, a `note` for a swapped-in move), the `week` strip (`inRunr` on run
days that are runs, not bike or rowing) and, for anchors, `note`. The unit comes from the profile settings when the coach is
given `profile` (the app passes all repos), else kg. `usableMoves()` lists pool ids by pattern for the prompt: the person's
equipment and limits applied, ladders cut to the rungs next to where they are.
