# Repr and runr (the flock contract, Repr's side)

`@goose/flock-events` 0.2.0 holds the types and validators.
Everything here runs on the phone; nothing is sent to a server.

## Receiving a run: `runr.run.completed` v1

`src/flock/receive.ts` (`receiveFlockEvent`, no React Native imports):

1. `validateFlockEvent` (an unknown type is ignored, a broken one is `invalid`, nothing is written).
2. `bindRunExercise(session, id)` with Repr's own Run exercise: the catalog's "Run" (an alias of "Running, Outdoor"), or one
   made once when the catalog is not seeded.
3. `sessions.importExternal`, idempotent on (`source`, `externalId`). A `programDayId` that no longer exists here is dropped
   and the run is kept.
4. When `run.planned.ref` is a coach day (`coach:YYYY-MM-DD`, `src/flock/refs.ts`), `coach.reportRun` with the moving time,
   the distance, the feel, the plan mapped back (`paceRangeSecPerKm` becomes the coach's `paceSecPerKm`), `ref` and
   `origin: { source, externalId }`.

Never counted twice (`reportRun` in `src/coach/m2.ts`, kv `coach.runs`):
- the same `origin` again changes nothing (a re-sent report, a deep link opened twice);
- a run from runr replaces a run logged by hand ("I ran it") for the same `ref` day. Hand-logged runs now carry the `ref` of
  the day they were logged on; older ones without it are matched by their date;
- a run from runr with no coach ref is imported into History only; the coach is not told.

Two ways in:
- **`@goose/flock-link`** (the events half). Runr calls `send('com.repr.app', event)`; Repr's exported ContentProvider
  `com.repr.app.flocklink` (`call("event")`, guarded by the permission `com.repr.app.permission.FLOCK_LINK`) stores the event in a
  file queue **while Repr is closed**, no screen opens. The provider checks, in order: no self-named referrer, the permission, the
  calling uid has exactly one package and it is Runr's (`acceptFrom`), the SHA-256 of that package's single signing certificate,
  at most 64 KB and fewer than 100 queued. It decides nothing about trust. `src/features/flock/FlockInbox.tsx` (mounted under the
  data provider) drains the queue with `drainInbox` from `@goose/flock-link/inbox` when it mounts, on `onFlockEvent` and whenever the app comes to the front, so
  a run lands the next time Repr starts or is brought forward. The drain peeks one entry, takes it in, and only then acks it, so
  a process kill mid-drain loses nothing: at most the entry in hand is handled again, and taking in a run is idempotent
  (`importExternal` on source plus external id). A final answer (imported, duplicate, ignored, invalid, refused, held for accept)
  is acked. A database failure is thrown, so the entry stays in the queue and the next drain retries it. An entry peeked more than
  5 times is dropped by the kit (Repr keeps no inbox log, so the drop hook does nothing). The drain runs inside the component's
  one-at-a-time chain, next to Accept and "Not now". Each entry goes to `receiveFromSender(event, { packageName, certSha256 })`,
  which is the kit's `createFlockInbox` with Repr's kv keys (`src/flock/inbox.ts`; the held-event and accept logic is tested in
  the kit),
  and `src/flock/trust.ts` (the kit's `checkSender`, with Repr's `KNOWN_CERTS`) decides: runr's package, and a certificate from `KNOWN_CERTS` (the flock's Play certificates; empty
  until the first Play release names runr's) or one the user accepted once ("Accept runs from this Runr?", per package and certificate, so it also covers later builds made
  from source; every debug build shares the public certificate, so on a debug-signed phone one Accept trusts later Runr builds too). Events from a build Repr has not accepted are held in
  kv `flock.pending` as a list (at most 20, the newest kept; a value stored by an older build reads as a list of one): "Accept"
  remembers the sender the sheet showed (package and certificate) and takes in its events, "Not now" drops that sender's events; another sender stays held. Accepted builds are in `flock.accepted`. `flock.*` settings
  never sync.
  The public React Native debug certificate is never in `KNOWN_CERTS` (a test fails if it is, and `checkSender` ignores it even
  if it were) and the plugin refuses it in `knownCerts`; see `@goose/flock-link`'s README. While `knownCerts` is empty the
  permission is plain `signature`.
- **Deep link** `repr://runr/report?e=<base64url JSON>` (`src/app/runr/report.tsx`): runr's "Send to Repr" fallback when flock-link
  cannot deliver (for example an older Repr), opened only on the user's tap. No sender to check. The run lands in History.

Web: `@goose/flock-link` exports `flockLink = null` off Android, `src/flock/link.ts` is the stub, so `expo export --platform web`
builds and the inbox does nothing.

## Sending the plan: `repr.run.planned` v1

`coach.runHandoff()` (`src/coach/m2.ts`) reads the next run day not yet done (today, or a later day on a rest, strength or
done day), today's `why` as the reason (only when the day is today), and every planned run day of that Monday week. A day on
bike, rower or walk is never a run day. `src/flock/runPlanned.ts` builds and validates the event (`reason` cut to 140,
`week` as `{ date, kind, durationSec }`; the coach has no distances). The id is `runPlannedId(ref)`, so a re-send is a duplicate.

- **Today, run day, runr installed**: the slab says "Start in runr" (label "Opens runr") and opens `runr://start?e=<payload>` with
  the plan as it stands (a "short on time" cut included). "I ran it" stays as a pill. Without runr the slab is "I ran it" as before.
- **Quiet send** (`src/flock/sync.ts` `syncRunPlan`, at app start): sends only through `@goose/flock-link`'s `send` when that
  package's native module is on the phone, only when runr is installed, and only when the plan changed (kv `flock.planSent`
  holds the fingerprint without `issuedAt`). Runr has no receiver yet, so `send` finds no provider and answers
  `not_installed` without side effects; "Start in runr" stays the way the plan reaches runr.

## Not done here

- Runr as a receiver (so the quiet plan send arrives): not built yet.
- Repr sends `repr.session.finished` to Nibbl: see `docs/flock-nibbl.md`.
- Week and plan `distanceM` is an estimate (duration over the middle of the pace range, nearest 100 m; none for intervals or a
  run without a pace range) so runr can show km and size the week's eggs.
- The History row's orange "from runr" line and Repr's reply to runr.
