# Repr to Nibbl (`repr.session.finished` v1)

Repr tells Nibbl when a training session is finished, so Nibbl can adjust the day's food target. It goes over
`@goose/flock-link`, on the phone, quietly. Nothing is sent to a server. There is no screen and no setting for it in Repr: when
Nibbl is installed it just happens, and when it is not, nothing happens and nothing is shown.

The plugin entry in `app.json` has `"sendTo": ["eu.gooseapps.flock.nibbl"]`, so Repr may call Nibbl's provider.

## The event

`src/flock/sessionFinished.ts` (`buildSessionFinished`, pure) builds it from a finished session. It gives nothing for a session
with no `completedAt` or with no completed work set (warm-ups and sets never ticked off do not count). Every event it gives
passes `validateSessionFinished`.

- `date`: the local day of `startedAt`. `durationMin`: the session's `durationSec`, else the time from start to finish, at least
  1 and under 24 hours.
- `kind`, from the categories of the exercises that have a completed set:
  - a session imported from Runr is `run`;
  - all `strength` is `strength`; all `flexibility` is `mobility`;
  - all `cardio` is `run` when every such exercise measures distance and duration and some set has a distance, else `conditioning`;
  - anything mixed, or a category Repr does not know, is `mixed`.
- `setsCompleted`: completed work sets. `volumeKg`: reps times (weight plus added load) over those sets, left out when 0.
  `distanceM`: the summed distance, left out when 0. `avgRpe`: the mean of the sets' RPE to one decimal, left out when no set has one.
  `feel` and `title` (cut to 120) come from the session.
- `origin: { source, externalId }` is set when the session was imported from another app (a run from Runr). Nibbl also hears the
  run from Runr directly, and uses `origin` to count it once.
- The envelope `id` is `repr:session:<sessionId>:<fingerprint>`. The fingerprint is a hash of the facts above, so the same
  session always has the same id, and an edit is a new id with the same `sessionId`. Nibbl keeps one adjustment per `sessionId`
  and replaces it.

## When it is sent

`src/flock/nibbl.ts` (`syncSessionsToNibbl`):

1. Only sessions finished in the last 3 days (Nibbl ignores older ones), oldest first.
2. A session is sent when its fingerprint differs from the one in kv `flock.nibbl.sent` (a map `sessionId -> fingerprint`). The map
   is pruned to the sessions in the 3-day window each run. `flock.*` settings never sync.
3. The first result that is not `delivered` stops the pass; the rest wait for the next run. A delivered session is marked at once.
4. One run at a time in the process, so a start and a finish that overlap never send the same session twice.
5. Nibbl not installed: nothing is sent and nothing is stored.

It runs when `FlockInbox` mounts and whenever the app comes to the front (it is part of the same one-at-a-time chain as the
inbox drain), and once in the background after a session is finished (`useSession`). The screen never waits for it.

`src/flock/nibblLink.native.ts` talks to `@goose/flock-link` (`isInstalled`, `send` to `eu.gooseapps.flock.nibbl`);
`src/flock/nibblLink.ts` is the web and test stub that answers "not installed".

Nibbl's side (taking it in, the trust check) is described in Nibbl's own docs. Nibbl asks the person once to accept a Repr that
is not from the Play Store.
