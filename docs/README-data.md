# Data layer

Everything under `src/data/` is plain TypeScript with no React Native imports except the two adapters in
`db.ts` (expo-sqlite for the app, `node:sqlite` for tests). It all runs headless under `npm test`.

```
 files / network                       app
 ──────────────                        ───
 Strong CSV ─┐                                   ┌─ SessionRepo ─┐
 Hevy CSV ───┼─ import/*  ─ Session ─ toRepo.ts ─┤               │
 Repr 1 JSON ┘   (parse)    (shape)   (adapter)  │  ExerciseRepo │── SQLite (schema.ts, db.ts)
                                                 │  WorkoutRepo  │       │
 assets/catalog/exercises.v11.json ─ catalog/* ─ seed.ts ─────────┘  …     │
   (bundled, or downloaded)  (load, search)   (seed + ladders)             │
                                                                           │ rows with id, updated_at, deleted
 repr-api  ◀── sync/client.ts + queue.ts ◀── sync/repoStore.ts ◀───────────┘
 (/sync/push, /sync/pull)    (outbox, LWW)      (rows <-> blobs)
 export.ts: Session[] -> JSON / CSV / Strong CSV
```

## Pieces

| Folder | What it does | Entry points |
| --- | --- | --- |
| `schema.ts`, `db.ts` | 17 tables, migrations via `PRAGMA user_version`; `Db` interface | `openDb()`, `openMemoryDb()`, `migrate()` |
| `repo/` | Repositories: exercises, workouts, sessions (prefill, PRs), programs, check-ins, profile/goals/settings | `createRepos(db)` |
| `import/` | Parsers returning the normalised `Session` shape; never throw, return `warnings` | `importAuto(text)`, `parseStrongCsv`, `parseHevyCsv`, `parseReprV1` |
| `import/toRepo.ts` | Adapter `Session[]` to the repositories | `importSessions(repos, sessions, warnings)` |
| `catalog/` | Catalog load (cache, else bundled), search index, variant ladders, refresh | `loadCatalog`, `Catalog.search` |
| `catalog/seed.ts` | Catalog into `ExerciseRepo` and ladders | `seedExercises(repos.exercises, catalog)` |
| `sync/` | Outbox and delta pull against repr-api, last-write-wins | `SyncClient`, `Outbox` |
| `sync/repoStore.ts` | Repository rows to sync blobs and back | `createRepoSyncStore(db)`, `syncRepos(...)` |
| `export.ts` | Sessions to JSON, Repr CSV, Strong CSV | `exportJson`, `exportCsv`, `exportStrongCsv` |

Units: the database stores kg, metres and seconds. kg/lb and km/mi are display settings (see `docs/data-model.md`).

## First launch

```ts
const db = await openDb()                                  // migrates
const repos = createRepos(db)
const catalog = await loadCatalog({ bundled: bundledCatalog })
await seedExercises(repos.exercises, catalog)              // no-op when this version is installed
```

Search then works offline: `repos.exercises.list({ search: 'deadlift' })`.

## Import

```ts
const parsed = importAuto(fileText)
const summary = await importSessions(repos, parsed.sessions, parsed.warnings)
// { created, skipped, exercisesCreated, failed, warnings }
```

- Idempotent on (`source`, `externalId`). Hevy has no id, so one is derived from start time plus exercise/set counts.
- Exercise names resolve in this order: exact normalised name, catalog alias, else a new exercise with
  `source: "imported"` and a measurement type guessed from the sets.
- Sessions go in oldest first so PR detection sees history in order.
- Weights convert to kg. For bodyweight exercises the weight is stored as added load.
- Not kept: the importers' `drop` and `failure` kinds (stored as work sets with a note) and superset links
  (importExternal has no groups); a warning says so.

## Catalog

- `seedExercises` is skipped when `exercises.catalogVersion() >= catalog.version`; pass `{ force: true }` to re-run.
- Catalog `distance_duration` maps to `distance_and_duration`; non-active catalog entries are skipped and retired locally.
- A custom exercise with the same id is never overwritten.
- Ladders (`catalog/ladders.ts`) are created with fixed ids. Steps that are not in the catalog become built-in
  exercises with id `step:<key>`.

## Sync

Each synced row becomes one blob row `{ id: "<table>:<rowId>", data: { v: 2, table, row } }`, so
last-write-wins and tombstones work per row.

| Table(s) | Collection |
| --- | --- |
| session, session_exercise, session_set, session_pr | `workouts` |
| workout, workout_block, workout_block_exercise | `plans` |
| program, program_week, program_day | `programs` |
| goal, check_in | `journeys` |
| exercise (not built-in), exercise_ladder (not shipped) | `customExercises` |
| profile | `profile` (singleton) |
| setting | `appSettings` (singleton) |

```ts
const local = createRepoSyncStore(db)
const client = new SyncClient({ baseUrl, tokens, store: kv, local })
await syncRepos({ db, client, store: kv, local })   // queues changes since the last queue, then push + pull
```

- The shipped catalog and its ladders never sync; every device seeds its own.
- Pulled rows are validated against the real column list before any SQL runs. Malformed or wrong-collection rows
  are dropped and counted in `local.rejected`, so one bad row cannot block later pulls.
- Foreign keys are switched off while pulled rows apply (collections arrive in any order) and back on afterwards.
- `syncRepos` does not echo rows it just applied from the server.
- Call `client.reset()` and `resetRepoSync(kv)` on sign-out.
- Limits: settings is a singleton, so two devices editing different settings at once keep only the newer
  device's set. The `KeyValueStore` is still in-memory only (see `docs/sync.md`), so the outbox is lost on restart.

## Tests

```
npm test                                  # everything (vitest, ~5 s)
npx vitest run src/data                   # data layer only
npx vitest run src/data/__tests__/integration-sync.test.ts
npm run typecheck && npm run lint
```

Database tests use an in-memory `node:sqlite` database (`openMemoryDb()`, Node 22+) with an injectable clock;
`__tests__/helpers.ts` has `setup()` and `logDone()`. Sync tests use a small fake repr-api in
`integration-sync.test.ts`. Fixtures are in `fixtures/` (Strong old and new layouts, Hevy, three Repr 1 shapes).
`integration-*` tests cover the seams between modules; the others cover one module each.
