# Native sign-in (goose-auth browser SSO)

Code: `src/auth/`. Tests: `src/auth/__tests__/` (a fake goose-auth in `fake-goose-auth.ts`).
This page describes the client side only. The endpoints the app calls are listed in `docs/api.md`.

## The flow

```
app                         system browser (Custom Tab)            goose-auth
beginSignIn: verifier, state, challenge -> pending store (1 h)
openAuthSessionAsync(authorizeUrl) ---------->  GET /auth/sso/authorize?clientId=repr-app
                                                  &redirectUri=https://repr.gooseapps.eu/auth/callback
                                                  &state&codeChallenge&codeChallengeMethod=S256[&prompt]
                                                  signed in already?  yes -> redirect to redirectUri?code&state
                                                                      no  -> sign-in page, then the same redirect
https://repr.gooseapps.eu/auth/callback?code&state  <------  (Android App Link: the verified intent filter in app.json opens Repr)
completeSignIn: check state, POST /auth/sso/exchange {clientId, redirectUri, code, codeVerifier} ------> {accessToken, refreshToken, sessionId, userId}
store in SecureStore; refresh with POST /auth/refresh (rotation); sign out with POST /auth/sso/logout
```

The code is single use and lives 60 seconds, so the app exchanges it immediately.

## Decision: the redirect URI is an Android App Link

The redirect URI is `https://repr.gooseapps.eu/auth/callback`, and Android hands it to Repr only after verifying the app against `https://repr.gooseapps.eu/.well-known/assetlinks.json`.

Why not a custom scheme such as `com.repr.app://auth/callback`: a custom scheme is not verified, so any app can claim it. PKCE, the `state` check and the 60 s single-use code only protect against interception of Repr's own code: an app that steals the redirect holds a code but not the verifier. They do **not** stop client impersonation (RFC 8252 section 8.6). The server hands out a code with no prompt to any authorize request from a browser that is already signed in. An app that claims the scheme could open its own Custom Tab with `client_id=repr-app`, its own PKCE challenge and `prompt=none`, receive the redirect and redeem the code for Repr tokens. A verified https App Link closes that: Android delivers the callback only to an app whose signing certificate is listed in `assetlinks.json`.

Pieces:

| Piece | Where |
|---|---|
| Callback URL | `https://repr.gooseapps.eu/auth/callback` (`REDIRECT_URI` in `src/auth/config.ts`, with `REDIRECT_HOST` and `REDIRECT_PATH`) |
| Intent filter | `android.intentFilters` in `app.json`: `VIEW`, `autoVerify`, categories `BROWSABLE` and `DEFAULT`, scheme `https`, host `repr.gooseapps.eu`, exact `path` `/auth/callback` (never `pathPrefix`). It appears in the manifest after `expo prebuild --clean`. |
| Link scheme | `scheme` in `app.json` is `repr` only, for expo-router deep links. The old `com.repr.app` scheme is no longer registered. |
| Digital Asset Links file | `https://repr.gooseapps.eu/.well-known/assetlinks.json`, served by the static host for `repr.gooseapps.eu` (a separate repository). It lists package `com.repr.app` and the SHA-256 fingerprint of each certificate that may sign it. It must answer 200 over https with no redirect. |
| Fallback page | `https://repr.gooseapps.eu/auth/callback` is also a static page, shown only when Android does not hand the link to Repr (the app is missing or not verified, or "Open supported links" is off). It has no script and no link that carries the code; it tells the user to close the tab and tap Sign in again. |
| Other builds | A build with another package id (a directly distributed build, for example) must use its own path, such as `/auth/direct/callback`, so two installed builds never claim the same URL. |

How `expo-web-browser` behaves on Android: it opens a Custom Tab and waits for either the app coming back to the foreground or a `url` event from Linking that starts with the redirect URI. It never sees the tab's own navigation, so whether the https URL leaves the browser is decided by Android's link verification and the browser. When the hand-off works, `native.ts` completes sign-in from the `url` event; if the foreground event wins the race, `signIn` returns `cancelled` and the pending sign-in is completed by the global deep link listener. `completeSignIn` is deduplicated, so the code is redeemed once.

`handleDeepLink` ignores anything that is not exactly the callback URL (scheme, host and path are compared, case-insensitively). A legacy `com.repr.app://auth/callback` is therefore ignored (`not-callback`).

### Certificates

- Debug-signed builds are for testing only; official builds are signed with a release key that is listed in https://repr.gooseapps.eu/.well-known/assetlinks.json.
- Only certificates that really sign `com.repr.app` belong in the file. Read a fingerprint with `apksigner verify --print-certs`, or from the Play Console (App integrity) for Play app signing.
- Whoever controls the static host project or the `gooseapps.eu` DNS controls `assetlinks.json`, so the security of those accounts now also protects sign-in.
- Android caches verification results. After changing the file, run `adb shell pm verify-app-links --re-verify com.repr.app` on a test device and check `adb shell pm get-app-links com.repr.app` shows `repr.gooseapps.eu: verified`.

### Residual risks

- **Android 6 to 11** (the app supports Android 7 and up): if Repr is not verified or not installed, another app that declares the same https path can appear in a chooser and the user would have to pick it. Raising the minimum Android version to 12 would remove this. Decided (2026-11-30): accepted, the minimum stays Android 7 (API 24); the risk needs a malicious app already installed and a choice by the user, while Android 12 as the minimum would exclude a noticeable share of phones.
- **Browser gesture rule:** some browsers may keep a script- or redirect-initiated https navigation inside the browser unless the user tapped. If a device shows the fallback page after sign-in, the person can close the tab and tap Sign in again.
- **Manual approval on Android 12 and later:** when no verified app holds `repr.gooseapps.eu`, a user can approve the domain for an unverified app under Open by default > Add link. An impostor could talk a user who does not have Repr installed into doing that. Verification by a listed release certificate does not prevent it on such phones.
- **A failed hand-off leaves the code in the browser history and in host logs.** It is single use, lives 60 s and is bound to the PKCE verifier, which never leaves the app, so it cannot be redeemed.

Expo Go cannot test sign-in (its scheme is `exp://` and it cannot hold a verified App Link); use a dev client or the standalone APK.

## Token lifecycle (as implemented)

| Server behaviour | Handling |
|---|---|
| Access token: a JWT, about 15 min, with claims `sub`, `sid`, `iat`, `exp` | Expiry = receipt time + (`exp` - `iat`), so a wrong phone clock cannot cause a refresh on every call. Refresh 60 s before expiry. |
| Refresh token: 30 days, rotated by every `/auth/refresh`; replaying a rotated token ends the whole session | Refresh is **single flight** in `AuthSession`. A request that 401s after another already refreshed picks up the new token (`refreshAfterUnauthorized(staleToken)`). The rotated pair is saved before the new token is returned. |
| 401 `INVALID_TOKEN` / `USER_NOT_FOUND` on refresh (expired, revoked or replayed) | Definitive: clear everything, run sign-out cleanups, emit `signed-out` with reason `expired`. Never retried. |
| 401 `SESSION_REVOKED` from an API | `markRevoked`: sign out with reason `revoked`, no refresh attempt. A token from an older session id is ignored. |
| Any 4xx other than 401 on refresh (403 from a WAF or captive portal, 400) | Transient, same as below: only a definitive `rejected` (401) signs out. |
| Network error before the server answered, 5xx, 429 | Transient: tokens kept. `getAccessToken` returns the cached token while it has not expired, else throws `AuthApiError` (`transient: true`); `SyncClient` turns that into its normal backoff. |
| Sign out | Local state, pending sign-in and sync state are cleared first (works offline), then `POST /auth/sso/logout {refreshToken}` revokes the app session. Result `{ revoked }` says whether the server heard it. A refresh in flight at that moment is discarded and the token it minted is retired. |
| `goose_sso` cookie lives in the system browser | Cannot be cleared from the app. The next plain sign-in may silently reuse it. For "switch account" call `beginSignIn({ prompt: 'login' })` / `native.signIn({ prompt: 'login' })`. |
| An interactive login can outlive the server's 10 min resume; it then comes back via `restartUrl` with the original state and challenge | The pending sign-in (state, verifier) is persisted for 1 hour (`PENDING_SIGN_IN_TTL_MS`). A stray callback with the wrong state is ignored and does not destroy it. |

## Modules

| File | What |
|---|---|
| `config.ts` | `AUTH_BASE_URL` `https://auth.gooseapps.eu`, `SSO_CLIENT_ID`, `REDIRECT_URI`, TTL constants |
| `pkce.ts` | verifier/challenge/state, pure SHA-256, base64url, `RandomBytes` injection, `webCryptoRandomBytes()` (throws rather than use `Math.random`) |
| `client.ts` | `createAuthClient({ baseUrl, clientId, redirectUri, fetch })`: `authorizeUrl`, `parseCallback`, `exchange`, `refresh`, `logout`; `AuthApiError` with `kind` rejected / rate-limited / network / server / client |
| `storage.ts` | `TokenStore` + `PendingStore` interfaces, memory impls, `createSecureTokenStore(SecureStore)` / `createSecurePendingStore(SecureStore)` taking the module as an argument |
| `session.ts` | `AuthSession`: `init`, `beginSignIn`, `completeSignIn`, `getAccessToken`, `refreshAfterUnauthorized`, `markRevoked`, `signOut`, `getSnapshot`/`subscribe` (events: ready, signed-in, refreshed, signed-out{reason}, storage-error), `addSignOutCleanup` |
| `native.ts` | `createNativeAuth({ session, webBrowser })`: `signIn`, `handleDeepLink`, `isAuthCallback`; `WebBrowserLike` |
| `fetchWithAuth.ts` | `createFetchWithAuth(session)`, `asTokenProvider(session)` for `SyncClient`, `resetOnSignOut(session, syncClient)` |
| `../app/+native-intent.ts` | stops expo-router showing "unmatched route" for the callback URL |

Nothing in `src/auth` imports an Expo package, so tests and `tsc` need none of them installed.

## Wiring it up (the snippet below is the shape, the code is `src/auth/instance.ts`)

Wired in: `src/auth/instance.ts` (the session, `nativeAuth`, `agentsFetch`, `startAuth()`), `src/auth/useAuth.ts`, the root `_layout.tsx` (`startAuth()` once, a modal `signin` route) and `src/app/signin.tsx`. Used by the Goosie chat only; sync is not wired. **Dependencies:** `expo-web-browser ~58.0.7`, `expo-secure-store ~58.0.2` and `expo-crypto ~58.0.7` (versions from `expo/bundledNativeModules.json`). `expo-crypto` is used only when `globalThis.crypto.getRandomValues` is missing; nothing in `expo` 58 or React Native installs it, so it is the safe default until a device says otherwise. `expo-linking` was already present. The Android intent filter for the App Link appears on the next `expo prebuild --clean`; check the generated `AndroidManifest.xml` for `android:autoVerify="true"` and for the absence of a `com.repr.app` scheme.

Notes: `expo-crypto` only if `globalThis.crypto.getRandomValues` is missing in the Hermes build (check on device; otherwise pass `Crypto.getRandomBytes` as `random`). `expo-auth-session` is not needed: it would only wrap the same two steps and brings its own PKCE.

```ts
// src/auth/instance.ts  (imports Expo packages, so it is the one file tests do not load)
import * as Crypto from 'expo-crypto'
import * as Linking from 'expo-linking'
import * as SecureStore from 'expo-secure-store'
import * as WebBrowser from 'expo-web-browser'
import { AuthSession, createAuthClient, createNativeAuth, createSecurePendingStore, createSecureTokenStore,
  webCryptoRandomBytes, AUTH_BASE_URL, REDIRECT_URI, SSO_CLIENT_ID } from '.'

// Default SecureStore accessibility: there is no background sync yet.
const webRandom = webCryptoRandomBytes()
const random = (length: number) =>
  typeof globalThis.crypto?.getRandomValues === 'function' ? webRandom(length) : Crypto.getRandomBytes(length)

export const session = new AuthSession({
  client: createAuthClient({ baseUrl: AUTH_BASE_URL, clientId: SSO_CLIENT_ID, redirectUri: REDIRECT_URI, fetch: (u, i) => fetch(u, i) }),
  store: createSecureTokenStore(SecureStore),
  pending: createSecurePendingStore(SecureStore),
  random,
})
export const nativeAuth = createNativeAuth({ session, webBrowser: WebBrowser })

// once, at app start (root _layout), see startAuth():
void session.init()
Linking.getInitialURL().then(u => u && nativeAuth.handleDeepLink(u))
Linking.addEventListener('url', e => void nativeAuth.handleDeepLink(e.url))
// other APIs: createFetchWithAuth(session, { allowedOrigins: [...] })
// sync, once wired: new SyncClient({ tokens: asTokenProvider(session), ... });  resetOnSignOut(session, syncClient)
// UI: useSyncExternalStore(cb => session.subscribe(() => cb()), () => session.getSnapshot())
```

`SyncClient` takes `asTokenProvider(session)` and plain `fetch`; it already handles 401 around it. Use `createFetchWithAuth(session)` for every other API (AI coach proxy and so on). The persistent `KeyValueStore` for the outbox is still open (`docs/sync.md`), and sync still needs a scheduler.

## Security notes

- Tokens only in expo-secure-store, as one JSON value under one key, so a save cannot tear (about 2 KB per value limit). Nothing is logged. `decodeClaims` reads claims for timing only and never for trust (the API verifies the JWT).
- The app uses the default SecureStore accessibility. If background sync is added, `AFTER_FIRST_UNLOCK` would let it run with the screen locked; the data is then readable after first unlock until reboot.
- The pending verifier is also in SecureStore and is deleted on success, on a definitive failure and on sign-out/clear.
- One process only: a headless background task and the foreground app are separate JS contexts, each with its own single-flight. If both refresh at once, the loser replays a rotated token and the server revokes the session. Run background sync from the foreground process or serialise it before shipping one.

## Not covered by the automated tests

The tests run against a fake goose-auth, with no device and no network. These need a real Android device with a build signed by a certificate listed in `assetlinks.json`:

1. `pm get-app-links com.repr.app` shows `repr.gooseapps.eu: verified`.
2. `adb shell am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'https://repr.gooseapps.eu/auth/callback?code=t&state=t'` opens Repr, which ignores the callback without an "unmatched route" screen or a crash. The same command with `https://repr.gooseapps.eu/` opens the browser.
3. Silent sign-in (existing `goose_sso` cookie) closes the Custom Tab back to Repr, signed in.
4. Interactive sign-in (passkey, magic link) returns to Repr. A prompt-forced "switch account" sign-in returns too.
5. Killing the app during sign-in and finishing it completes the sign-in.
6. With "Open supported links" off for Repr, the fallback page appears and carries no link with the code. Re-enable it and re-verify afterwards.
7. `com.repr.app://auth/callback?code=x&state=y` no longer resolves to Repr.
8. `crypto.getRandomValues` exists on Hermes, and the SecureStore round trip works.
