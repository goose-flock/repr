# Repr v2 data model

SQLite on device (`expo-sqlite`). Source: `src/data/schema.ts` (versioned migrations, `PRAGMA user_version`), `src/data/db.ts` (adapter, `openDb()` for the app, `openMemoryDb()` on `node:sqlite` for tests), `src/data/repo/*` (one factory per aggregate, `createRepos(db)` for all).

## Conventions
- Every table has `id TEXT`, `updated_at` (epoch ms) and `deleted` (0/1). Deletes are soft. Repos stamp `updated_at` on every write.
- Real units in storage: kg, metres, seconds. The display unit (kg/lb, km/mi) is a setting; conversion happens in the UI.
- Never edit a shipped migration; append a new one.
- Sync: `changedSince(ctx, cursor)` returns changed rows (tombstones included) per table; `applyRemote(ctx, table, rows)` is last-writer-wins on `updated_at`. Mapping rows to repr-api's blob collections is done in `src/data/sync/repoStore.ts`.

## Tables
| Aggregate | Tables | Notes |
|---|---|---|
| Exercise | `exercise`, `exercise_ladder` | catalog (`source` built-in/imported/custom) and custom in one table; `units` JSON (kg, reps, bodyweight, time, distance, rounds); variant ladder = `ladder_id` + `ladder_step` (0 easiest); `importCatalog()` never overwrites custom |
| Workout (template) | `workout`, `workout_block`, `workout_block_exercise` | block types: straight, superset, circuit, interval, continuous, run; targets: sets, reps min/max, duration, distance, load, rest, RPE, interval work/rest |
| Session | `session`, `session_exercise`, `session_set`, `session_pr` | sets hold actual values (reps, weight_kg, added_load_kg, duration_sec, distance_m, rounds, rpe); feel per exercise and per session; `source`+`external_id` make runr reports and CSV imports idempotent; `coach_plan` (migration 2) holds the coach plan JSON when the coach handed the session out |
| Program | `program`, `program_week`, `program_day` | day types workout / run / rest / recovery; run days carry a JSON run spec and are done in runr; a day is done when a completed session has its `program_day_id` |
| Check-in | `check_in` | scope before / exercise / session; feel, pain area, soreness, readiness 1-5, time available |
| Memory | `memory` | Goosie's memories (migration 3): short facts the person asked Goosie to keep. See "Memory never syncs" below |
| Profile | `profile` (single row `me`), `goal`, `setting` | settings are key/value rows with typed defaults (`DEFAULT_SETTINGS`) |

## Memory never syncs
`memory` (migration 3, `src/data/repo/memory.ts`, store in `src/memory/store.ts`) holds what the person asked Goosie to keep: `text` (at most 160 characters, their words), `kind` (body, food, training, life, correction), `source` (said or kept), `apps` (JSON, `["repr"]`), `limit_area` (a body memory linked to Repr's limit on that area), `starts_on` / `ends_on` (local `YYYY-MM-DD`), `created_at`. It carries the sync columns like every table but is deliberately **not** in `SYNC_TABLES`: these are health and diet facts, so they stay on the phone. They are not in the export file and not in Android backup (`allowBackup: false`).
- Delete and "Forget everything" soft-delete at once; Undo within 5 s restores. `purge()` hard-deletes rows soft-deleted more than 5 s ago and memories whose `ends_on` is before yesterday. It runs when the store is created and after each Undo window.
- A memory whose `ends_on` is before today is not in `current(today)`, so it stops reaching the prompt after its end day.

## Behaviour worth knowing
- **Prefill** (`sessions.prefill`, used by `start` and `addExercise`): set i copies set i of the most recent completed, non-deleted session containing that exercise (last set repeats beyond it); no history falls back to the plan target, then empty. `addSet` copies the previous set. `completeSet(id)` with no values logs a set unchanged: one tap.
- **Finish** drops sets never completed and exercises left without sets, stamps duration, then recomputes PRs.
- **PR detection** (`repo/pr.ts`, stored in `session_pr`): completed work sets only; types weight, e1rm (Epley), volume, reps, duration, distance, pace (>= 1 km, lower is better), rounds. First time a metric exists is a baseline, not a PR. Reps/duration are compared against prior sets done with at least the same load. One PR per type per session (the best set). PRs compare against sessions that started at or before this one, so importing old sessions out of order does not re-score later sessions: call `recomputePrs(sessionId)` for them.
- Dates are caller-supplied for history/import; the clock is injectable (`RepoOptions.now`) for tests.
- The catalog is not seeded here. The app must bundle a catalog and call `exercises.importCatalog()` on first launch (Repr 1's catalog was remote-only, which broke offline use).

## Not in this layer
Strong/Hevy CSV parsing (use `sessions.importExternal`), Honk/coach engine, export, the repr-api blob mapping, UI state (rest timers).
