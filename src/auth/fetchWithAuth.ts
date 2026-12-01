// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Glue between AuthSession and the rest of the app: an authenticated fetch for
 * any API, and the TokenProvider the sync client (src/data/sync) already takes.
 */
import type { FetchLike } from './client'
import type { AuthSession, SignedOutReason } from './session'
import type { TokenProvider } from '../data/sync/types'

export class NotSignedInError extends Error {
  constructor() {
    super('Not signed in.')
    this.name = 'NotSignedInError'
  }
}

export class ForbiddenOriginError extends Error {
  constructor(origin: string) {
    super(`Refusing to send the access token to ${origin}.`)
    this.name = 'ForbiddenOriginError'
  }
}

function originOf(input: unknown): string | null {
  try {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as { url?: string }).url
    return url ? new URL(url).origin : null
  } catch {
    return null
  }
}

function bearerFrom(headers: RequestInit['headers']): string | null {
  if (!headers) return null
  let v: string | null | undefined
  if (typeof (headers as Headers).get === 'function') v = (headers as Headers).get('Authorization')
  else if (Array.isArray(headers)) v = headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1]
  else {
    const rec = headers as Record<string, string>
    const key = Object.keys(rec).find(k => k.toLowerCase() === 'authorization')
    v = key ? rec[key] : undefined
  }
  return v?.startsWith('Bearer ') ? v.slice(7) : null
}

function withBearer(init: RequestInit | undefined, token: string): RequestInit {
  const out: Record<string, string> = {}
  const h = init?.headers
  if (h) {
    if (typeof (h as Headers).forEach === 'function' && !Array.isArray(h)) (h as Headers).forEach((v, k) => (out[k] = v))
    else if (Array.isArray(h)) for (const [k, v] of h) out[k] = v
    else Object.assign(out, h)
  }
  for (const k of Object.keys(out)) if (k.toLowerCase() === 'authorization') delete out[k]
  out.Authorization = `Bearer ${token}`
  return { ...init, headers: out }
}

async function errorCode(res: Response): Promise<string | null> {
  const body = (await res.clone().json().catch(() => null)) as { error?: { code?: unknown } } | null
  return typeof body?.error?.code === 'string' ? body.error.code : null
}

/**
 * fetch with a bearer token and one automatic recovery from a 401:
 *   - 401 SESSION_REVOKED: the session is ended locally, no retry (refresh could not help)
 *   - any other 401: refresh (single-flight, shared with every other caller;
 *     a request that lost the race just picks up the token the winner got),
 *     then retry once with the new token
 * If the caller already set `Authorization: Bearer ...` (as SyncClient does)
 * that token is the one treated as stale. Because of the retry, request
 * bodies must be re-sendable: strings, ArrayBuffers, FormData; not streams.
 * Throws NotSignedInError when there is no session, and the AuthApiError from
 * the session when goose-auth is unreachable and the token has expired.
 */
export function createFetchWithAuth(session: AuthSession, opts: { fetch?: FetchLike; allowedOrigins: string[] }): FetchLike {
  const base: FetchLike = opts.fetch ?? ((input, init) => fetch(input, init))
  const allowed = new Set(opts.allowedOrigins.map(o => new URL(o).origin))
  return async (input, init) => {
    const origin = originOf(input)
    if (!origin || !allowed.has(origin)) throw new ForbiddenOriginError(origin ?? String(input))
    let token = bearerFrom(init?.headers)
    if (!token) token = await session.getAccessToken()
    if (!token) throw new NotSignedInError()

    const first = await base(input, withBearer(init, token))
    if (first.status !== 401) return first

    if ((await errorCode(first)) === 'SESSION_REVOKED') {
      await session.markRevoked(token)
      return first
    }
    const fresh = await session.refreshAfterUnauthorized(token)
    if (!fresh) return first // rejected refresh already signed the session out

    const second = await base(input, withBearer(init, fresh))
    if (second.status === 401 && (await errorCode(second)) === 'SESSION_REVOKED') await session.markRevoked(fresh)
    return second
  }
}

/**
 * The adapter SyncClient takes as `tokens`. SyncClient does its own 401
 * handling around it, so give it the plain fetch (not createFetchWithAuth).
 */
export function asTokenProvider(session: AuthSession): TokenProvider {
  let last: string | null = null
  return {
    getToken: async () => (last = await session.getAccessToken()),
    // staleToken is the bearer the caller actually sent; falling back to `last`
    // is only right when there is a single caller in flight.
    refresh: async (staleToken?: string | null) => (last = await session.refreshAfterUnauthorized(staleToken ?? last)),
    onSignedOut: reason => {
      if (reason === 'revoked') void session.markRevoked(last)
    },
  }
}

/** Forget per-user sync state (outbox, cursor) whenever the session ends. */
export function resetOnSignOut(session: AuthSession, target: { reset(): Promise<void> | void }): () => void {
  return session.addSignOutCleanup((_reason: SignedOutReason) => target.reset())
}
