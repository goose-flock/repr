# Sync (repr-api blob sync)

Code: `src/data/sync/{types,queue,client}.ts`. Tests: `src/data/__tests__/sync-client.test.ts`.

## How it works
- `SyncClient.enqueue(change)` after every local write. The outbox is persisted in a `KeyValueStore` (key `repr.sync.outbox.v1`), coalesced per collection+id by newest `updated_at`.
- `SyncClient.sync({force?})` pushes the outbox in batches (200 rows), then pulls `GET /sync/pull?since=cursor`. Never throws; returns `{status, pushed, pulled, skipped, error?}`. Concurrent calls share one run.
- Last-write-wins: a remote row/singleton is applied only if `remote.updated_at > local.updated_at` (same strict rule as the server upsert). Deletions are tombstones (`deleted: true`).
- Failures: 5xx/network/429 back off exponentially (2s base, 5 min cap, Retry-After honored) and keep the outbox. `SESSION_REVOKED` or a 401 that refresh cannot fix gives `signed-out` (outbox kept, `TokenProvider.onSignedOut` called). `403 STORAGE_LIMIT_EXCEEDED` gives `storage-limit` (no retry loop). Other 4xx give `failed`.
- Auth: `TokenProvider {getToken, refresh, onSignedOut}`; `createStubTokenProvider(token)` is the stub. Sign-in exists; sync is not started by the app yet.

## Open items
- `LocalSyncStore` on the real schema is done: `createRepoSyncStore(db)` in `src/data/sync/repoStore.ts` (see `docs/README-data.md`).
- Still open: a persistent `KeyValueStore` on expo-sqlite (a small `kv` table, needs a new migration). `createMemoryStore()` exists for tests only, so the outbox and cursors are lost on app restart until this lands.
- Collections synced: workouts, plans, programs, journeys, conversations, customExercises, reprAdoptionRecords (rows) and profile, appSettings, aiCoachSettings (singletons). Repr fills workouts (sessions, exercises, sets, PRs), plans (workouts and their blocks), programs (programs, weeks, days), journeys (goals and check-ins), customExercises (non-built-in exercises and their ladders), profile and appSettings (settings, except the `flock.*` ones that stay on the phone). conversations, reprAdoptionRecords and aiCoachSettings stay empty (`TABLE_COLLECTION` in `src/data/sync/repoStore.ts`).
- Call `reset()` on sign-out or account switch.
- Schedule `sync()` (app foreground, after a workout finishes, connectivity regained). Not built here.
