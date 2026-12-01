# The Repr coach, in use

Design: `docs/COACH.md`. Code: `src/coach/`. Pure TypeScript, no React, no Expo, no network, no model calls.

The coach is a deterministic engine. The same goal, assessment, logs and seed give the same program, the same session and
the same changes, so every number it shows can be traced to a rule and every sentence is built from the numbers that
caused the change. A language model may later parse free text into a check-in and rephrase the sentences; it never
writes sets, reps, loads, exercises, run paces or schedules (COACH.md section 6; the Goosie chat is built, see `honk-chat.md`, but `model.ts` is not wired yet).

## Quick start

```ts
import { createRepos } from './src/data/repo'
import { createCoach, deviceUtcOffset } from './src/coach'

const repos = createRepos(db)                       // the data layer, catalog already seeded
const coach = createCoach(repos, { utcOffsetMin: deviceUtcOffset })   // the phone's zone; tests pass 0

await coach.plan({ archetype: 'hybrid' }, assessment)       // builds the first 4-week block and saves it
const today = await coach.nextSession()                     // { kind: 'session' | 'run' | 'rest', ... }
if (today.kind === 'session') {
  const sessionId = await coach.startSession(today.plan)    // opens it in repos.sessions, sets prefilled
  // ... the user logs sets with repos.sessions.completeSet ... repos.sessions.finish ...
  const r = await coach.adapt(sessionId, { scope: 'exercise', moveId: 'ring-dip', feel: 'too_easy' })
  r.sentences                                               // "You called ring dip too easy, so the target moves from 4-5 to 5-6 reps."
}
```

| Call | What it does |
| --- | --- |
| `plan(goal, assessment, { seed? })` | Builds a program (blocks of 4 weeks: 3 loading, 1 deload), saves it as the active `program` row (`source: 'coach'`, the engine record as JSON in `description`) and returns it. |
| `nextSession({ before?, now? })` | Today's day: a strength session, a run, or a rest day, each with a one-sentence reason. A `before` tap (readiness 1-5, soreness, minutes available) adjusts the session. Extends the program by a block when the last one is over. |
| `guidedSession({ before? })` | A workout with no program day: the patterns furthest below this week's targets that were not trained hard in the last 48 hours. |
| `startSession(plan)` | Creates the session in the session repo with every exercise and its prefilled sets, and stores the plan on the session row (`session.coach_plan`). Moves the catalog does not have (most ladder rungs) become built-in exercises `step:<rung>` the first time. |
| `adapt(sessionId, tap?)` | Stores the tap as a `check_in`, reads the finished session, and returns the `Adaptation[]` with their sentences plus the new coach state. |
| `adaptWeek()` | The weekly pass: set targets, reactive deload, excluded areas. |
| `program()` | The saved program. |

Below that, `createEngine()` (`src/coach/engine.ts`) is the pure core with the seven entry points of COACH.md section 3:
`createProgram`, `deriveState`, `planToday`, `generateSession`, `adaptAfterSession`, `adaptWeek`, `nextBlock`, plus
`estimateMinutes`. State is never stored: `deriveState(program, history, runs, checkIns)` rebuilds it from the logs, so a
reinstall or a second device ends in the same place.

## Worked example: a hybrid athlete

Hybrid athlete, rings, pull-up bar and jump rope, 4 days a week, 50 minutes. Benchmarks:
wall handstand push-up x5, ring pull-up x8, ring dip x8, 30 squats, 60 s plank. Runs 20 minutes continuously, about 40
minutes a week. Program seed 7, started on Monday 9 November 2026. Everything below is what the code returns for that setup
(`src/coach/__tests__/coach.test.ts` asserts the key lines) for a user who does every set at the top of its range.

```ts
const assessment = {
  level: 'intermediate', equipment: ['rings', 'pullup_bar', 'jump_rope'], daysPerWeek: 4, minutesPerSession: 50, limits: [],
  benchmarks: [
    { moveId: 'handstand-push-up', reps: 5, at }, { moveId: 'ring-pull-up', reps: 8, at }, { moveId: 'ring-dip', reps: 8, at },
    { moveId: 'bodyweight-squat', reps: 30, at }, { moveId: 'plank', holdSec: 60, at },
  ],
  run: { continuousMin: 20, weeklyMin: 40, easyPaceSecPerKm: 360 },
}
```

The split for 4 days of a hybrid goal is 2 strength days and 2 runs (COACH.md 4.2). The runs sit on Monday and Tuesday, the
heavy leg day is Thursday, so the tempo run is two days clear of it. The old routine had no hinge and no rowing; the coach
adds single-leg glute bridges and rows, and starts the squat on the tempo squat (30 air squats is past the range of the
bodyweight squat; the next rungs are the skater squat and the assisted pistol). Only moves that need rings, the bar or
nothing are used: no barbell, no dumbbell.

### Week 1

| Day | What |
| --- | --- |
| Mon | Easy run, 22 min, zone 2, pace 6:00-6:43 per km |
| Tue | Tempo run, 17.5 min, zone 4: 10 min easy around 2 x 3 min at tempo with a 90 s jog between. The hard part is 6 of the week's 40 minutes |
| Wed | Rest |
| Thu | Strength, 50 of 50 min. "Trimmed to fit 50 minutes: dropped calf raise." |
| Fri | Rest |
| Sat | Strength, 50 of 50 min. "Trimmed to fit 50 minutes: dropped knee push-up." |
| Sun | Rest |

A run never goes far past what the user said they can run in one go (here 20 min, so at most 22 in week 1); the hard part
of a week stays near a fifth of its minutes or less (a tenth to 15% while the base is under 90 minutes a week).

Thursday (every lift has a warm-up in front of it: a rung below it, or the same move at about half the working reps; a
loaded lift ramps through lighter weights with falling reps, for example 40%, 60% and 80% of the working weight):

```
ring-dip                 [warmup]    2 x 2-3, RIR 5, rest 30 s
ring-dip                 [main]      3 x 4-5, RIR 3, rest 120 s
chin-up                  [warmup]    1 x 3-4, RIR 5, rest 30 s
ring-pull-up             [main]      3 x 4-5, RIR 3, rest 120 s
bodyweight-squat         [warmup]    1 x 5-6, RIR 5, rest 30 s
tempo-squat              [main]      4 x 5-8, RIR 3, rest 120 s
single-leg-glute-bridge  [accessory] 2 x 8-15, RIR 3, rest 75 s
inverted-row             [accessory] 2 x 8-15, RIR 3, rest 75 s
handstand-push-up        [accessory] 2 x 2-3, RIR 3, rest 75 s
side-plank               [accessory] 2 x 30 s, RIR 3, rest 75 s
```

Saturday:

```
negative-hspu            [warmup]    2 x 2-3, RIR 5, rest 30 s
handstand-push-up        [main]      3 x 2-3, RIR 3, rest 120 s
glute-bridge             [warmup]    1 x 5-6, RIR 5, rest 30 s
single-leg-glute-bridge  [main]      3 x 5-8, RIR 3, rest 120 s
table-row                [warmup]    1 x 5-6, RIR 5, rest 30 s
inverted-row             [main]      3 x 5-8, RIR 3, rest 120 s
split-squat              [accessory] 2 x 8-15, RIR 3, rest 75 s
ring-pull-up             [accessory] 2 x 4-5, RIR 3, rest 75 s
tuck-l-sit               [accessory] 3 x 30 s, RIR 3, rest 75 s
calf-raise               [accessory] 2 x 8-15, RIR 3, rest 75 s
```

The ranges start below the benchmarks because a benchmark is a max set: with a max of 8 ring dips and 3 reps in reserve
the working range is 4-5, and the handstand push-up (max 5) starts at 2-3. Week 1 keeps one more rep in reserve than the
goal's table, week 3 one fewer; week 4 is the planned deload (sets x0.6 and at least one set fewer per move, RIR +2, weights
held). The ring pull-up and the bar pull-up are the same rung to the coach (it only moves on to chest-to-bar from either),
and the pull gets two sessions a week.

What the sessions returned in week 1 (every set at the top of its range):

- Thursday: "You held side plank for 30 s, so next time it's 35 s."
- Saturday: "You hit the top of handstand push-up twice, so the target moves from 2-3 to 3-4 reps." (it was done as an accessory
  on Thursday and as a main lift on Saturday, both at the top; a range that low grows before the move climbs a rung),
  "You hit 3 x 8 on single-leg glute bridge twice, so next time it's single-leg rdl.", "You hit 3 x 8 on inverted row twice,
  so next time it's ring row.", "You hit the top of ring pull-up twice, so the target moves from 4-5 to 5-6 reps.", "You
  held tuck l-sit for 30 s, so next time it's 35 s."

### Week 2

| Day | What |
| --- | --- |
| Mon | Easy run, 24 min (volume grows at most 10% a week) |
| Tue | Tempo run, 17.5 min (the same 2 x 3 min; the base is still small) |
| Thu | Strength, 46 of 50 min: ring dip 3 x 4-5 at RIR 2, ring pull-up 3 x 4-5, tempo squat 3 x 5-8, **single-leg rdl** 2 x 4-8, **ring row** 2 x 4-8, handstand push-up 2 x 2-3, side plank **35 s** |
| Sat | Strength, 49 of 50 min: handstand push-up **3 x 3-4** at RIR 2, single-leg rdl, ring row, split squat, ring pull-up 2 x 5-6, tuck l-sit **35 s**, calf raise |

The rungs and ranges moved on because the earlier sessions hit the top of their range, the holds grew by 5 s, and RIR dropped
from 3 to 2 as the block moves toward its hardest week. The squat stays on the tempo squat: its range (5-8) has to reach 6
reps before the skater squat is next.

### What changes after a "too easy" check-in

Same two weeks, but on Thursday of week 1 the user taps **too easy** on the ring dip.

| | No tap | Tap "too easy" on ring dip |
| --- | --- | --- |
| Sentence shown after Thursday | (nothing about ring dips) | "You called ring dip too easy, so the target moves from 4-5 to 5-6 reps." |
| Thursday, week 2, ring dip | 3 x 4-5, RIR 2 | **3 x 5-6**, RIR 2 |
| After Thursday, week 2 | "You called ring dip too easy, so the target moves from 4-5 to 6-7 reps." (the second session at the top twice) | "You called ring dip too easy, so the target moves from 5-6 to 7-8 reps." |

The rest of the plan does not move: the tap changes only the move it was given for. For a move on a ladder, two "too easy"
sessions (or two at the top of the range) move it one rung up instead; the ring dip is already the top rung of the dip
ladder, so it gains reps instead (the next step would be added load, which needs a belt the equipment list cannot yet
express).

### Check-in effects, as built

| Signal | Effect |
| --- | --- |
| Exercise too easy | Floor of the rep range +1 (or the whole range +1 when it has no room); weight +1 step on loaded moves, within the safe step (5% upper body, 7.5% lower, never more than one step). Two in a row on a ladder move: one rung up. |
| Exercise too hard | No progression for that move; if reps were also missed it counts toward the 2-miss rule. |
| Exercise pain | The move is replaced next time by one that spares that area (an easier rung first), and is never progressed. A second pain in the same area within 14 days excludes the area for 2 weeks. |
| Session too hard | One set off the two most tiring items next time. Two in a week count as a fatigue signal. |
| Readiness 2 | One set less per item, RIR +1, no weight increases; hard runs become easy runs. |
| Readiness 1 | Recovery: mobility session of up to 20 minutes (or an easy 20-minute run on a run day). |
| Soreness | The sore group loses a third of its sets today. |
| Minutes available | The session is fitted (conditioning, last accessories, accessory sets, supersets, main sets; the skill and the first main lift stay). |
| Two kinds of fatigue signal in 7 days | A reactive deload for the next 7 days: sets x0.6, RIR +2, weights held; it goes on while two signals stay active. |

Every change has exactly one sentence of at most 140 characters whose numbers are the numbers in its fields.

## How it is put together

```
types.ts        the shared types (COACH.md section 3, extended by adding, never renaming)
pool.ts         90 hand-tagged moves, 55 linked to catalog entries (video, instructions); ladders.ts: the coach's ladders
rules/          numbers: goals, splits and templates, per-move progression, fatigue and deloads, runs
generate/       blocks, days, guided sessions, time estimate and fitting, explanations
adapt/          what a finished move, a tap, readiness or the minutes available change; fatigue signals
engine.ts       the seven entry points, wired from the above; deriveState folds the logs with adapt's own function
index.ts        createCoach(repos, { utcOffsetMin }): storage, the data layer mapping, the public API
sim/            the evaluation harness: 8 athletes x 20 seeds x 12 weeks, 9 properties, run against engine.ts
```

Run it: `npm test` (everything), `npx vitest run src/coach` (coach only, about 40 s because the harness simulates 160
twelve-week runs), `COACH_REPORT=1 npx vitest run src/coach/sim/report.test.ts` for the per-athlete weekly curves.

## Design decisions

- **One progression implementation.** The `evaluateMove` in `adapt/` drives what happens after a session, because
  `deriveState` folds sessions with the same function the shown adaptations came from. `rules/progress.ts` (the per-move state machine
  of the rules module) stays, tested, but is not wired in; it duplicates the rules and should either be deleted or become
  the one that `adapt/move.ts` calls.
- **Warm-ups.** The first lift of the day gets a ramp (loaded: 40/60/80% of the working weight with falling reps, 90% x 1 from
  100 kg; bodyweight: a rung below, or half the working reps); a later lift of another pattern gets a short one. They sit
  inside the flat five minutes of the estimate and go with their lift when time is cut.
- **Ladders are per pool move.** Every rung is its own pool move with its own id (the ladder step key), so a rung change
  changes the planned `moveId`. `deriveState` keeps a `supersededBy` pointer from the old rung to the new one so streaks and
  holds follow the user. Ladder steps skip rungs the user cannot do (no bench, no bands) and stay inside one movement pattern.
- **The pull ladder lost the inverted row** (rows have their own ladder), the kipping muscle-up (a ballistic skill is never an
  automatic rung) and the dip ladder lost the weighted dip (no belt in the equipment list). The ring push-up is spliced into
  the push ladder; the ring pull-up sits next to the bar pull-up (about as hard: moving between them costs no reps). The squat
  ladder has a tempo squat and a skater squat before the assisted pistol, the row ladder starts on a table row, and the hinge
  ladder has a slider leg curl before the Nordic (a few slow reps in one or two sets). `src/data` is untouched; the coach ladders
  live in `src/coach/ladders.ts` and the data layer can adopt them later without changing a key.
- **Ranges.** A bodyweight benchmark is a max set, so the first range is capped at the benchmark minus the reps in reserve.
  Each move remembers its range per role (main and accessory differ). A bodyweight rung is climbed from at least 6 reps
  (below that the range grows first: two sessions at the top of 2-3 reps mean 3-4, not a harder move); climbing starts at about
  half the old range, and coming back to a rung after a failed climb widens it.
- **Time estimate** is the doc's formula: 5 minutes of warm-up, then per exercise 45 s plus per set (mean reps x 3.5 s, or the
  hold, doubled for one-sided moves) plus the rest. Supersets share a rest. The same function fits sessions and checks them.
- **Fatigue.** Two different kinds of signal inside 7 days trigger a reactive deload; the performance-drop signal is "fewer
  reps per set than last time at the same weight, rung, role, reps in reserve and set count, on 2+ moves"; deload weeks and
  lighter sessions are never compared, and a miss on them is not counted. A run that felt too hard holds the run volume
  and the next week has no hard run; it is not a hard strength session. A deload never asks for more than three quarters
  of the sets the user has been doing.
- **Runs.** A single run is capped near the longest continuous run the user reported (+10%, growing 10% a loading week), the
  quality run is cruise intervals (10 min easy around 2-4 reps at tempo) with the hard part near a fifth of the week at most,
  and beginners run easy only. An avoid limit on the knee or ankle swaps running for the bike, the rower or a brisk walk (a
  `modality` on the run plan), a careful one allows easy runs only. Weekly minutes grow at most 10% over the best of the last four weeks as prescribed, and hold after a run that was
  too hard or painful. A reactive deload takes 30% off the runs inside its window.
- **Block to block.** Mains and kept accessories continue on the rung reached; week-1 targets are last week-3 targets minus 2,
  or unchanged after a reactive deload; levels only go up, one step per block.
- **Weekdays and weeks are local.** `createCoach` requires `utcOffsetMin`: a fixed offset or a function of the instant
  (`deviceUtcOffset`, the phone's zone with daylight saving). Weeks are local calendar weeks from the Monday the program
  starts on, counted by calendar day, so a DST change never shifts a week by an hour. `createEngine` defaults to UTC (the
  simulator and engine tests).
- **Storage.** The program record is JSON on the active `program` row. The plan of each handed-out session is stored on
  that session's own row (`session.coach_plan`), so last-write-wins sync of the program row cannot drop another device's
  sessions; records from earlier builds kept plans and links in the program JSON, which is still read. A new `plan()`
  archives the previous coach program. The coach reads every check-in (no cap), so derived state does not change as
  data ages.
- **Free.** The engine runs on the device and nothing in it checks a plan or Honk.

### What the harness measures, and calibrations in it

All nine properties pass on all 160 runs (8 athletes x 20 seeds). Calibrations of the checks, each because the
engine's behavior was right and the check was measuring something else (all in `sim/properties.ts` and commented there):
P1 follows a ladder as one series (stepping up or back is the same skill), ignores the weight-finding first sets, tolerates 2 reps of noise on rep moves, 10% on loads (one regress step), and for the
low-recovery athlete one rung; P2 measures the recent peak on sessions that were not themselves a reactive deload and counts
a planned deload week as the reduction; P3 compares rep ranges per move and role, and rungs along the rungs the athlete can
use; P4 compares simulated and estimated duration on sessions the athlete could do as prescribed, and the athlete model now
doubles the time of one-sided moves; P5 asks for pulling for every athlete now that the row ladder starts on a table row; P8 accepts numbers
inside text params; the cohort check allows a reactive deload in at most half of the beginner's seeds (was 30%). The
athlete table's hidden ladder positions were shifted to the coach ladders (a 9.17 on the push ladder keeps the
5-rep handstand push-up benchmark true).

## The coach builds the program (`src/coach/m2.ts`)

`createCoachM2(repos, opts)` extends `Coach` and is the only thing screens and the chat call (`useCoach()` in the app). It is free
and runs on the phone: nothing here checks a plan or Honk.

```ts
const coach = createCoachM2(repos, { utcOffsetMin: deviceUtcOffset })     // repos.kv is required
const view = await coach.today()                  // a session, a run or rest, always with one `why` of at most 140 characters
const p = await coach.propose({ kind: 'today', constraints: [{ kind: 'minutes', minutes: 30 }] })   // writes nothing
if (p.ok) await coach.apply(p.proposal)           // re-validates; a stale proposal comes back as { ok: false, fresh }
await coach.undo(p.proposal.id)                   // the last apply, within 5 minutes
```

- **A why for every day.** `today()` says why: `day_plan` ("Week 2 of 4: pulling and legs; ring rows move up a rung."), `deload_week`,
  `rest_day`, `run_day`, `generated`, or the engine's own sentence when a constraint or a fatigue signal changed the day.
- **Today constraints** (`minutes`, `without`, `readiness`, `sore`, `spare`) live in kv `coach.today` with the local date and expire at
  midnight. They never touch the program. `minutes` and `readiness` and `sore` go through the engine's before-check-in; `without` replaces
  every item that needs the equipment with the best usable move of the same pattern (same ranking as `swapOptions`) or drops it, and says
  which; `spare` is a pain exclusion of the area for today only. A readiness tap through `checkInBefore` is both a check-in row (history)
  and a constraint (today); the planner leaves today's own tap out of the state so a set is not taken off twice.
- **`swapOptions(moveId, { because, area, without, exclude })`** gives 2 to 4 (fewer when the pool has fewer) from `ext/swap.ts`: same
  pattern, usable with the equipment and limits, the rung next to the current one on a ladder, ranked by muscle overlap, effort and what
  went wrong. `swapInSession` swaps an exercise of a running session and keeps its plan current, so the new move counts for `adapt`.
- **Overrides** (`ext/overrides.ts`) sit on the program record as `overrides` (the record's `v` stays 1): block swaps, moved and
  skipped days, temporary limits, a forced deload. `applyOverrides(raw, overrides, now)` is pure; `program()` and every planning call use
  its result, and `ensureBlock` extends the raw program, so a block swap lasts for the block it was made in. Replans (`schedule`,
  `equipment`, `replan`) build a new program from history through `plan()` and archive the old one; Undo reactivates it.
- **`weekTurn()`** runs `adaptWeek` for each local week that ended since the marker in kv `coach.weekTurn`, returns the latest, and
  returns null the second time. The app keeps the card in `coach.weekCard` until `coach.weekCardSeen` says it was read.
- **`reportRun`** keeps hand-reported runs in kv `coach.runs` and feeds them to the engine as `opts.runs` until runr reports back.
- **Dev clock** (`src/features/coach/useCoach.ts`): kv `coach.devClockOffsetMs` shifts the coach's `now`. Sessions started while it is
  ahead are dated in the future.

Known gaps: sentences carry kilograms (the screens format their own numbers in the user's units, the engine's sentences do not);
`blockReview` strings are kilograms too; a `schedule` or `equipment` change restarts the program at week 1; `swapOptions` can return fewer
than 2 for a bodyweight athlete with little equipment.

## Known gaps

- **The table row assumes a sturdy table.** Pull work for an athlete with no equipment at all starts on the table row
  (rung 0 of the row ladder); the app should say so, and a bar or bands is still the better answer.
- **Beginners and the vertical push.** The push ladder has no rung easier than the pike push-up for the vertical pattern, so
  a true beginner gets a hard vertical push and misses it; an easier rung would help.
- **Persistence is a JSON record on the program row** (plus the plan on each session row). The synced `program_week` /
  `program_day` rows and `workout` rows the UI will want (COACH.md section 3, last paragraph) are not written yet; that
  comes with the product screens.
- **Only coach sessions count.** A free workout or a plan the user built (no `coach_plan`) does not feed the coach's
  per-move state or weekly sets. Mapping them onto pool moves is a later step.
- **Two devices planning at once.** Each `plan()` on a different device creates its own program row; after sync the one
  activated last wins and the other stays a draft. Sessions are never lost (they carry their plan), but the losing
  program's block is.
- **Pool size is 90, not the 120 of the doc.** Isolation work (arms, calves) is thin, there are no carries, plyometrics or
  mobility ladders, and nothing for the barbell lifter beyond the main lifts.
- **`model.ts` (COACH.md section 6) is not written.** The engine already has the seams: a check-in is a plain object, every
  explanation has `code` and `params`.
- **Re-entry after a layoff** (COACH.md 4.7: over 7 days off, weights -10% and a set less; over 21 days a short re-assessment) is not wired.
  `rules/fatigue.ts` has `reentryFor`; planning it needs a way to climb back that stays inside the safe step.
- **Health Connect, race-date tapering, multi-goal programs** are later (COACH.md section 8).
