# Session screen

The one session screen: `src/app/session/[id].tsx` (route `/session/<sessionId>`) renders
`SessionScreen.tsx`. Always black, keep-awake on (`expo-keep-awake`, tag `repr-session`, follows the
`keepAwake` setting).

## Layout of the code

| File | What |
| --- | --- |
| `machine.ts` | Pure. `buildPlan(session, {workout, defaultRestSec, order})` turns a `Session` into blocks of slots in play order. `step(ctx, ui, command)` returns the next UI state and a list of effects. Also the slab model, labels, summaries. |
| `values.ts` | Pure. How a set looks per measurement type (kg/lb, km/mi conversion, `BW`), edit patches, "sets below follow", belt, last-time line, which number a tap hit. |
| `keypad.ts` | Pure. Entry logic of the numeric keypad (integer, decimal, m:ss). |
| `useSession.ts` | Hook: loads session, workout, settings and last-time sets; runs effects (repo writes, alarm, haptics); the clock; keep-awake. |
| `SessionScreen.tsx`, `Views.tsx`, `EditSheet.tsx`, `MenuSheet.tsx`, `ConfirmSheet.tsx` | The screen, kit components only. `SessionView` takes the hook's result so a harness can drive it. |
| `restNotifier.ts` | expo-notifications: one local notification at rest end, cancelled on skip/undo/0:00. |
| `restCard.ts` | Interface + no-op stub for the live chronometer card (needs a native module, see below). |
| `actions.ts` | `addExerciseToSession`, `addSetTo`, `finishSession` (nothing logged = discard). |
| `useRepos.ts` | Re-exports `useRepos` from the app's database provider. |

## How a session plays

- Blocks come from `session_exercise.block_position/block_type/group_id`. Straight sets, laps and runs are one block per exercise; superset and circuit group by `group_id`; interval groups by block position. An exercise added mid-session is its own block (`addExerciseToSession` puts it after everything).
- Slot order: straight = set by set; superset/circuit/interval = round by round (1A, 1B, 2A, ...).
- **Rest after a log**: straight = the set's `rest_sec` or `defaultRestSec`; superset/circuit = none from A to B, the workout block's `restBetweenRoundsSec` (else the set's, else default) after the last of a round; laps = the set's `rest_sec` or none; none after the very last set.
- **Log** (slab tap): `completeSet(id)` with the values as shown, a light haptic (the kit Slab does it), the Undo bar for 5 s (`uncompleteSet`), then the rest takeover. Tapping the slab during a rest logs the next set early and starts a new rest.
- **Rest**: `RestClock` 168, `-15 s` / `+30 s` / `Skip rest` (56 px pills), the next set already on the slab, a heavy haptic at 0:00. Times are absolute (`endsAt`), so backgrounding is safe; on `AppState` active the clock catches up.
- **Edit**: tap the current figure (or any row) for the keypad sheet. The set takes the change and the unlogged sets below it follow; a logged set is corrected alone. Bodyweight exercises get `Bodyweight | +10 kg belt`; the belt is written to this set and the ones below and, because prefill copies last time, carries into the next session.
- **Intervals**: `Start` runs the countdown (accent); at 0:00 the round logs itself with `duration_sec = work`, an off phase runs, then the next round starts. If the app was away several phases, the tick logs all of them. `Stopped early` logs the elapsed seconds and drops the rest of the block. Work/rest come from the workout template (`work_sec`, `rest_after_sec`), default 1:00 / 0:30.
- **Laps (continuous)**: the block's `rounds` is the lap count (Plans: Laps). The first tap starts lap 1; every later tap logs the running lap as `duration_sec` and starts the next one, so a lap session is one tap per lap (plus the first). With a rest between laps the next lap waits for a tap after the rest.
- **Empty blocks**: a run or continuous block with no exercise starts on a stand-in exercise ("Run", "Steady effort"), so it shows in the session.
- **Run**: placeholder "in runr" with a ghost slab and `Skip run`. Nothing is logged here.
- **Menu**: add exercise, add a set, "Up next" with `Do next` (reorder) and `Skip`, finish early, discard. Reorder, skip, rest, lap and interval state live in memory, kept per session while the app runs (Android back to Today and Continue returns to the same rest); a killed app resumes at the next unlogged set. Finishing drops unlogged sets either way.
- **Taps**: two log/start taps within 450 ms count as one; a Finish tap right after a log is ignored; Finish runs once. An empty Quick start shows an "Add exercise" slab; finishing with nothing logged asks first.
- **Rest view**: tap the next set's figure to change it without leaving the rest; Menu is there too.
- **Finish** calls `SessionRepo.finish` and `router.replace('/finish/<id>')`; with nothing logged it discards and goes to `/`.

## Rest notification and the live card

`restNotifier.ts` (bookkeeping in `alarmCore.ts`, serialised so a quick +30 s, Skip or Undo never leaves an orphan) schedules a local notification (channel `rest`, high importance) at the end of the rest: title "Rest over", body "Set 3 · 100 × 5". Cancel also clears one that already fired. Interval phases use the same alarm ("Work over", "Go"). A rest that ended more than 2 s before the screen notices clears without a late buzz.

The counting-down card is native Android: `modules/repr-rest-card` (Expo local module, autolinked) posts an ongoing silent notification (channel `rest-live`) with a count-down chronometer to `endsAt`; it times itself out at 0:00, when the "Rest over" notification takes over; tapping it opens `repr://session/<id>`. `nativeRestCard.ts` installs it at start-up; without the module (web, tests) `restCard.ts` is a no-op. Not built: the Log / +30 s / Skip actions on the card.

## Not done / known limits

- A running rest or interval is kept while the app lives (leaving the screen and Continue), but not across a killed app: it resumes at the next unlogged set without a timer (the scheduled alarm still fires).
- The "Set 3 of 4 · last time ..." label and block headers use the kit's expanded font, which has no `×` glyph on web; it falls back to a system glyph. Kit issue.
- The route shows the kit's black Screen; back gesture is the stack default (the session stays active and Today offers to continue it).
