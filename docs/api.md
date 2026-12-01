# HTTP contract

The network calls Repr makes, derived from the code in `src/`. Repr is local-first: everything except these calls works
offline, and none is needed to log or plan a workout. Servers are separate projects; this file describes only what the
app sends and expects.

| Service | Base URL | Used for | Code |
|---|---|---|---|
| goose-auth | `https://auth.gooseapps.eu` | sign-in, token refresh, sign-out | `src/auth/` |
| repr-api | `https://repr-api.gooseapps.eu` | blob sync, exercise catalog refresh | `src/data/sync/`, `src/data/catalog/loader.ts` |
| goose-agents | `https://agents.gooseapps.eu` | Goosie chat (a hosted feature of Honk) | `src/honk/` |

Status in the app today: sign-in and the Goosie chat are wired. The sync client and the catalog refresh are implemented
and tested but not started by the app yet; the app uses its bundled catalog.

## Conventions

- Bodies are JSON (`Content-Type: application/json`) unless noted.
- Authenticated calls send `Authorization: Bearer <access token>`. The token goes only to goose-agents and repr-api; the
  app refuses to send it to any other origin (`ForbiddenOriginError`).
- Errors are `{ "error": { "code": string, "message": string, "details"?: object } }`. The app reads the HTTP status and
  `error.code` only.
- Timestamps are unix milliseconds.

## goose-auth (sign-in)

Browser single sign-on with PKCE (S256). The client id is `repr-app`; the redirect URI is `https://repr.gooseapps.eu/auth/callback`
(compared by exact string). Details of the native flow are in `docs/native-auth.md`.

| Method and path | Auth | Request | Response |
|---|---|---|---|
| `GET /auth/sso/authorize` | none | Query: `clientId`, `redirectUri`, `state`, `codeChallenge`, `codeChallengeMethod=S256`, optional `prompt` (`none` for a silent attempt, `login` to force the form). Opened in the system browser. | Redirects to the redirect URI with `?code=...&state=...`, or `?error=...` (`login_required` for `prompt=none`). |
| `POST /auth/sso/exchange` | none | `{ clientId, redirectUri, code, codeVerifier }` | `{ accessToken, refreshToken, sessionId, userId }` |
| `POST /auth/refresh` | none | `{ refreshToken }` | `{ accessToken, refreshToken, sessionId }`. The refresh token is single use and rotates on every call. |
| `POST /auth/sso/logout` | none | `{ refreshToken }` | `{ revokedSessionId: string \| null }`. Best effort; failures are ignored. |

Access tokens are JWTs (about 15 minutes); refresh tokens last about 30 days. The app reads the real expiry from the token.
The Honk plan shown in You is read from the access token's plan claims; the
server decides who may use the chat.

Error handling (`src/auth/client.ts`):

| Condition | App behaviour |
|---|---|
| 401, or code `INVALID_TOKEN`, `USER_NOT_FOUND`, `SESSION_REVOKED`, `INVALID_AUTH_CODE` | credential is dead: sign out locally, do not retry |
| 429 or `RATE_LIMITED` | transient: keep the credential, retry later |
| 5xx, network failure, unreadable body | transient: keep the credential, retry later |
| other 4xx (bad redirect URI, bad challenge, malformed body) | client error: not retried |

## Authenticated calls: the 401 rule

For goose-agents calls (`src/auth/fetchWithAuth.ts`):

- 401 with code `SESSION_REVOKED`: the session is ended locally and the call is not retried.
- Any other 401: refresh once (shared by concurrent callers), then retry the call once with the new token. If the refresh
  is rejected the user is signed out.
- Request bodies must be strings so a retry can resend them.

The sync client applies the same rule itself (`src/data/sync/client.ts`).

## repr-api: sync

Blob sync of the user's data. Each synced table maps to a collection; rows are last-write-wins on `updated_at`
(see `docs/sync.md`).

Row collections: `workouts`, `plans`, `programs`, `journeys`, `conversations`, `customExercises`, `reprAdoptionRecords`.
Singletons: `profile`, `appSettings`, `aiCoachSettings`. Goosie's memories never sync.

### `POST /sync/push`

Auth: bearer. Body: any subset of the collections.

```
{
  "workouts": [{ "id": "...", "data": { ... }, "updated_at": 1700000000000, "deleted": true? }],
  "profile":  { "data": { ... }, "updated_at": 1700000000000 }
}
```

Response: `{ ok, written }`. The app pushes its outbox in batches of 200 rows and treats any 2xx as accepted. A deletion is a
row with `deleted: true` (a tombstone).

### `GET /sync/pull?since=<ms>`

Auth: bearer. `since` is the last cursor minus a 60 second overlap (0 on first sync).

```
{
  "workouts": [{ "id", "data", "updated_at", "deleted" }],   // one array per row collection
  "profile": { "data", "updated_at" } | null,                // one object per singleton
  "pulledAt": 1700000000000                                  // the new cursor
}
```

The app applies a remote row only when its `updated_at` is strictly newer than the local one, then stores `pulledAt`.

### Sync errors the app handles

| Status and code | Meaning | App behaviour |
|---|---|---|
| 401 `SESSION_REVOKED` | session ended | status `signed-out`, outbox kept |
| 401 (other) | token expired | refresh once and retry; if that fails, `signed-out` |
| 403 `STORAGE_LIMIT_EXCEEDED` | free-plan storage limit; `details` says which limit | status `storage-limit`, no retry loop |
| 429 (`RATE_LIMITED`) | too many requests | back off; `Retry-After` is used if present |
| 5xx, network failure | server trouble | exponential backoff (2 s base, 5 minute cap), outbox kept |
| other 4xx | bad payload | status `failed`, not retried |

## repr-api: exercise catalog

Used by `refreshCatalog`; the app otherwise runs on the catalog bundled in `assets/catalog/`.

| Method and path | Auth | Response |
|---|---|---|
| `GET /exercise-library/version` | none | `{ version, checksum?, updatedAt? }` |
| `GET /exercise-library/download` | none | `{ version, checksum?, updatedAt?, exercises: [...] }`, each exercise as validated in `src/data/catalog/loader.ts` |

The app downloads only when the server version is higher than the bundled or cached one, validates the payload, and keeps
its current catalog on any failure, an empty list included. A server `searchIndex` field is ignored.

## goose-agents: Goosie chat

One route. Goosie is part of Honk; the engine that plans and adapts workouts does not use it. The model never applies a
change itself: tool calls run on the phone, and a proposal needs the person's tap.

### `POST /repr/coach/turn`

Auth: bearer. Accept: `text/event-stream`. One call is one model round; the app makes at most four per message.

Request:

```
{
  "v": 1,
  "system": "<prompt built on the phone>",
  "tools": [{ "name", "description", "input_schema" }],
  "messages": [{ "role": "user" | "assistant", "content": [ContentBlock] }],
  "maxTokens": 1024?
}
```

`ContentBlock` is `{type:'text', text}`, `{type:'tool_use', id, name, input}` or
`{type:'tool_result', tool_use_id, content, is_error?}`. Assistant blocks are echoed back exactly as received. The
server accepts only `role` and `content` on a message.

Response: server-sent events. Each frame is `data: {json}` followed by a blank line; the last is `data: [DONE]`. Frame keys
(a frame may carry several; unknown keys are ignored):

| Key | Meaning |
|---|---|
| `meta` | `{ v, model?, provider? }`, first frame |
| `delta` | `string`, a piece of the reply text |
| `toolCall` | `{ id, name, input }`, a tool for the phone to run |
| `assistant` | `{ content: [ContentBlock] }`, the full assistant message of this round |
| `stop` | `end_turn`, `tool_use`, `max_tokens`, `refusal` or `tool_error` |
| `usage` | `{ inputTokens, outputTokens }` |
| `error` | `{ code, message, retryable }` |

A stream that ends without a `stop` frame counts as cut off.

### Chat errors the app handles

| Status or code | Meaning | App behaviour |
|---|---|---|
| 401, `INVALID_TOKEN`, `SESSION_REVOKED` | signed out | "Sign in to talk to Goosie." |
| 403 `INVALID_PLAN` (or 403 with no code) | the account has no Honk plan | explains that Goosie is part of Honk; the plan keeps working |
| 429, `RATE_LIMIT_EXCEEDED` | monthly allowance used | says so; the plan keeps working |
| 5xx, 408 | server trouble | "not available right now", retryable |
| other 4xx | the request was refused | "could not take that request", not retried |
| `error` frame with `retryable: true` | stream failed | "Lost the connection", retryable |
| any other `error` frame | model not available | "not available right now" |
| no network, auth unreachable | offline | "needs a connection", retryable |

More on the chat itself in `docs/honk-chat.md`.

## Not HTTP

Runr and Repr exchange runs and plans on the phone through `@goose/flock-link` and deep links, never through a server;
see `docs/flock-runr.md`.
