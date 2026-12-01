// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The sign-in session: one object owns the tokens, the refresh and the
 * lifecycle. goose-auth facts it is built around (goose-auth src/jwt.ts,
 * src/auth/refresh.ts):
 *
 *   - access token: RS256 JWT, 15 minutes, claims sub / sid / iat / exp
 *   - refresh token: 30 days, SINGLE USE. /auth/refresh rotates it, and
 *     presenting an already-rotated token revokes the whole session. So two
 *     overlapping refreshes would sign the user out: refresh is single-flight.
 *   - refresh failure with 401 (INVALID_TOKEN) means expired, revoked or
 *     replayed: the session is gone, sign in again. Network errors, 5xx and
 *     429 mean nothing about the token: keep it and retry later.
 */
import { AuthApiError } from './client'
import type { AuthClient, SsoPrompt } from './client'
import { ACCESS_TOKEN_TTL_MS, PENDING_SIGN_IN_TTL_MS } from './config'
import { base64UrlDecode, createPkce } from './pkce'
import type { RandomBytes } from './pkce'
import type { PendingStore, StoredSession, TokenStore } from './storage'

export type AuthStatus = 'loading' | 'signed-out' | 'signed-in'

/**
 * - user: signOut() was called
 * - expired: goose-auth rejected the refresh token (30 days passed, or the session was revoked/replayed)
 * - revoked: an API answered 401 SESSION_REVOKED
 * - replaced: a different account signed in over this one
 */
export type SignedOutReason = 'user' | 'expired' | 'revoked' | 'replaced'

export type AuthEvent =
  /** init() finished: the stored session (or its absence) is now in the snapshot. */
  | { type: 'ready' }
  | { type: 'signed-in'; userId: string; sessionId: string }
  | { type: 'refreshed'; sessionId: string }
  | { type: 'signed-out'; reason: SignedOutReason }
  /** Persisting failed; the in-memory session still works until the app restarts. */
  | { type: 'storage-error'; error: unknown }

export interface AuthSnapshot {
  readonly status: AuthStatus
  readonly userId: string | null
  readonly sessionId: string | null
}

export type SignInOutcome =
  | { status: 'signed-in'; userId: string }
  | { status: 'cancelled' }
  /** prompt=none and goose-auth has no browser session. */
  | { status: 'login_required' }
  /** Callback did not belong to a sign-in we started, or the pending sign-in expired. Nothing changed. */
  | { status: 'ignored'; reason: 'no-pending' | 'not-callback' | 'state-mismatch' | 'missing-code' }
  | { status: 'error'; error: AuthApiError | Error }

export interface AuthSessionOptions {
  client: AuthClient
  store: TokenStore
  pending: PendingStore
  random: RandomBytes
  now?: () => number
  /** Refresh this long before the access token expires. Default 60 s. */
  refreshSkewMs?: number
  pendingTtlMs?: number
}

type Listener = (event: AuthEvent, snapshot: AuthSnapshot) => void
type Cleanup = (reason: SignedOutReason) => void | Promise<void>

export class AuthSession {
  private readonly client: AuthClient
  private readonly store: TokenStore
  private readonly pending: PendingStore
  private readonly random: RandomBytes
  private readonly now: () => number
  private readonly skew: number
  private readonly pendingTtl: number

  private current: StoredSession | null = null
  private snapshot: AuthSnapshot = { status: 'loading', userId: null, sessionId: null }
  private initPromise: Promise<void> | null = null
  private refreshing: Promise<string | null> | null = null
  private completing: { url: string; promise: Promise<SignInOutcome> } | null = null
  /** Bumped on every sign-out/replace so in-flight work can tell it is stale. */
  private generation = 0
  private listeners = new Set<Listener>()
  private cleanups = new Set<Cleanup>()

  constructor(opts: AuthSessionOptions) {
    this.client = opts.client
    this.store = opts.store
    this.pending = opts.pending
    this.random = opts.random
    this.now = opts.now ?? Date.now
    this.skew = opts.refreshSkewMs ?? 60_000
    this.pendingTtl = opts.pendingTtlMs ?? PENDING_SIGN_IN_TTL_MS
  }

  // ── observation ────────────────────────────────────────────────────────────

  /** Stable between changes, so it works directly as a useSyncExternalStore snapshot. */
  getSnapshot(): AuthSnapshot {
    return this.snapshot
  }

  /** Events for the UI. Listener errors never reach the session. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /**
   * Run before any sign-out is announced (user, expired, revoked, replaced):
   * the place to reset sync state, wipe per-user data and cancel schedules.
   * Awaited; a throwing cleanup does not block the others or the sign-out.
   */
  addSignOutCleanup(fn: Cleanup): () => void {
    this.cleanups.add(fn)
    return () => void this.cleanups.delete(fn)
  }

  // ── start-up ───────────────────────────────────────────────────────────────

  /** Load the stored session. Idempotent; every other method awaits it. */
  init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = (async () => {
        let stored: StoredSession | null = null
        try {
          stored = await this.store.load()
        } catch (error) {
          this.emit({ type: 'storage-error', error })
        }
        this.current = stored
        this.emit({ type: 'ready' })
      })()
    }
    return this.initPromise
  }

  // ── sign-in ────────────────────────────────────────────────────────────────

  /**
   * Step 1: make PKCE material, persist it (for an hour: goose-auth may finish
   * a slow interactive login via restartUrl after its own 10-minute resume
   * expired, and the callback then still needs our verifier), return the URL
   * to open in the system browser.
   */
  async beginSignIn(args: { prompt?: SsoPrompt } = {}): Promise<{ url: string; state: string }> {
    await this.init()
    const p = createPkce(this.random)
    await this.pending.save({ state: p.state, verifier: p.verifier, startedAt: this.now() })
    return { url: this.client.authorizeUrl({ challenge: p.challenge, state: p.state, prompt: args.prompt }), state: p.state }
  }

  /**
   * Step 2: feed the callback URL (from the browser session result, or from a
   * deep link after the app was killed). Safe to call twice with the same URL.
   */
  completeSignIn(callbackUrl: string): Promise<SignInOutcome> {
    if (this.completing?.url === callbackUrl) return this.completing.promise
    const promise = this.doComplete(callbackUrl).finally(() => {
      if (this.completing?.promise === promise) this.completing = null
    })
    this.completing = { url: callbackUrl, promise }
    return promise
  }

  private async doComplete(callbackUrl: string): Promise<SignInOutcome> {
    await this.init()
    const pending = await this.pending.load()
    if (!pending) return { status: 'ignored', reason: 'no-pending' }
    if (this.now() - pending.startedAt > this.pendingTtl) {
      await this.pending.clear().catch(() => {})
      return { status: 'ignored', reason: 'no-pending' }
    }

    const parsed = this.client.parseCallback(callbackUrl, pending.state)
    if (parsed.kind === 'invalid') {
      // A stray or forged callback must not destroy the sign-in that is really under way.
      return { status: 'ignored', reason: parsed.reason }
    }
    if (parsed.kind === 'error') {
      await this.pending.clear().catch(() => {})
      return parsed.error === 'login_required' ? { status: 'login_required' } : { status: 'error', error: new Error(`Sign-in failed: ${parsed.error}`) }
    }

    let tokens
    try {
      tokens = await this.client.exchange({ code: parsed.code, verifier: pending.verifier })
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e))
      // A transient failure keeps the pending record so the same callback can be retried.
      if (!(e instanceof AuthApiError && e.transient)) await this.pending.clear().catch(() => {})
      return { status: 'error', error }
    }
    await this.pending.clear().catch(() => {})

    const previous = this.current
    if (previous && previous.userId !== tokens.userId) await this.clearLocal('replaced')
    else if (previous) void this.client.logout(previous.refreshToken).catch(() => {}) // same user, new device session: retire the old one

    this.generation++
    this.refreshing = null // a refresh of the old session must not be joined by callers of the new one
    this.current = this.fromTokens(tokens)
    await this.persist()
    this.setSnapshot()
    this.emit({ type: 'signed-in', userId: tokens.userId, sessionId: tokens.sessionId })
    return { status: 'signed-in', userId: tokens.userId }
  }

  // ── tokens ─────────────────────────────────────────────────────────────────

  /**
   * A token good for at least refreshSkewMs, refreshing first if needed.
   * null: signed out (or the refresh token was rejected, which signs out).
   * Throws AuthApiError when the token is needed but goose-auth is unreachable
   * and the cached one has already expired. The session stays signed in.
   */
  async getAccessToken(): Promise<string | null> {
    await this.init()
    const s = this.current
    if (!s) return null
    if (s.accessToken && s.accessExpiresAt - this.now() > this.skew) return s.accessToken
    try {
      return await this.refresh()
    } catch (e) {
      if (s.accessToken && s.accessExpiresAt > this.now() && this.current === s) return s.accessToken
      throw e
    }
  }

  /**
   * The server rejected `staleToken` with 401. If another request already
   * replaced it, hand back the current token; otherwise refresh (joining any
   * refresh in flight). null means signed out.
   */
  async refreshAfterUnauthorized(staleToken: string | null): Promise<string | null> {
    await this.init()
    const s = this.current
    if (!s) return null
    if (staleToken && s.accessToken && s.accessToken !== staleToken) return s.accessToken
    return this.refresh()
  }

  /** An API said 401 SESSION_REVOKED for this token: the session is gone, do not try to refresh. */
  async markRevoked(token?: string | null): Promise<void> {
    await this.init()
    const s = this.current
    if (!s) return
    const sid = token ? decodeClaims(token)?.sid : undefined
    if (sid && sid !== s.sessionId) return // a token from an older session
    await this.clearLocal('revoked')
  }

  private refresh(): Promise<string | null> {
    if (!this.refreshing) {
      const p = this.doRefresh().finally(() => {
        if (this.refreshing === p) this.refreshing = null
      })
      this.refreshing = p
    }
    return this.refreshing
  }

  private async doRefresh(): Promise<string | null> {
    const gen = this.generation
    const s = this.current
    if (!s) return null
    let r
    try {
      r = await this.client.refresh(s.refreshToken)
    } catch (e) {
      if (gen !== this.generation) return null
      // Only a definitive rejection signs out. A 403 from a WAF/captive portal or other 4xx proves nothing about the token.
      if (e instanceof AuthApiError && e.kind === 'rejected') {
        await this.clearLocal('expired')
        return null
      }
      throw e
    }
    if (gen !== this.generation) {
      // Signed out while the request was in flight: the server rotated the token, retire the new one.
      void this.client.logout(r.refreshToken).catch(() => {})
      return null
    }
    this.current = this.fromTokens({ ...r, userId: s.userId })
    await this.persist()
    this.emit({ type: 'refreshed', sessionId: r.sessionId })
    return this.current.accessToken
  }

  // ── sign-out ───────────────────────────────────────────────────────────────

  /**
   * Clears everything locally first (so the UI and the sync client are signed
   * out even offline), then tells goose-auth to revoke this app session.
   * `revoked: false` means the server could not be reached; the 30-day refresh
   * token is then only dead on this device.
   *
   * The browser's goose_sso cookie lives in the system browser, out of reach
   * of fetch, so the next sign-in may silently reuse it. Pass prompt: 'login'
   * to beginSignIn to force the login screen (account switching).
   */
  async signOut(): Promise<{ revoked: boolean }> {
    await this.init()
    const refreshToken = this.current?.refreshToken ?? null
    await this.clearLocal('user')
    if (!refreshToken) return { revoked: false }
    try {
      await this.client.logout(refreshToken)
      return { revoked: true }
    } catch {
      return { revoked: false }
    }
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private async clearLocal(reason: SignedOutReason): Promise<void> {
    const had = this.current !== null
    this.generation++
    this.current = null
    this.refreshing = null
    await this.store.clear().catch(error => this.emit({ type: 'storage-error', error }))
    await this.pending.clear().catch(() => {})
    this.setSnapshot()
    if (!had) return
    for (const fn of [...this.cleanups]) {
      try {
        await fn(reason)
      } catch {
        // one failing cleanup must not keep the user signed in
      }
    }
    this.emit({ type: 'signed-out', reason })
  }

  private fromTokens(t: { accessToken: string; refreshToken: string; sessionId: string; userId: string }): StoredSession {
    return { ...t, accessExpiresAt: this.expiryOf(t.accessToken) }
  }

  /**
   * exp - iat counted from receipt, not the absolute exp: a phone whose clock
   * is wrong would otherwise refresh on every call.
   */
  private expiryOf(accessToken: string): number {
    const c = decodeClaims(accessToken)
    const lifetime = c?.exp !== undefined && c.iat !== undefined && c.exp > c.iat ? (c.exp - c.iat) * 1000 : ACCESS_TOKEN_TTL_MS
    return this.now() + lifetime
  }

  private async persist(): Promise<void> {
    const s = this.current
    if (!s) return
    try {
      await this.store.save(s)
    } catch (error) {
      this.emit({ type: 'storage-error', error })
    }
  }

  private setSnapshot(): void {
    const s = this.current
    const next: AuthSnapshot = s
      ? { status: 'signed-in', userId: s.userId, sessionId: s.sessionId }
      : { status: 'signed-out', userId: null, sessionId: null }
    if (next.status !== this.snapshot.status || next.userId !== this.snapshot.userId || next.sessionId !== this.snapshot.sessionId) {
      this.snapshot = next
    }
  }

  private emit(event: AuthEvent): void {
    this.setSnapshot()
    for (const l of [...this.listeners]) {
      try {
        l(event, this.snapshot)
      } catch {
        // UI errors stay in the UI
      }
    }
  }
}

export interface AccessClaims {
  sub?: string
  sid?: string
  iat?: number
  exp?: number
}

/** Read the (unverified) claims of a JWT. Only for timing and routing; never for trust. */
export function decodeClaims(token: string): AccessClaims | null {
  const part = token.split('.')[1]
  if (!part) return null
  const bytes = base64UrlDecode(part)
  if (!bytes) return null
  try {
    let json = ''
    for (let i = 0; i < bytes.length; i++) json += String.fromCharCode(bytes[i])
    const c = JSON.parse(json) as Record<string, unknown>
    return {
      sub: typeof c.sub === 'string' ? c.sub : undefined,
      sid: typeof c.sid === 'string' ? c.sid : undefined,
      iat: typeof c.iat === 'number' ? c.iat : undefined,
      exp: typeof c.exp === 'number' ? c.exp : undefined,
    }
  } catch {
    return null
  }
}
