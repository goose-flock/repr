// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * goose-auth HTTP client for the browser SSO flow. No state, no storage:
 * `fetch` is injected, every call maps to one documented route.
 *
 *   GET  /auth/sso/authorize   (opened in the system browser, built here)
 *   POST /auth/sso/exchange    { clientId, redirectUri, code, codeVerifier }
 *   POST /auth/refresh         { refreshToken } -> rotated pair
 *   POST /auth/sso/logout      { refreshToken } -> revokes that app session
 */

import { constantTimeEqual } from './pkce'

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface AuthTokens {
  accessToken: string
  refreshToken: string
  sessionId: string
  userId: string
}

/** /auth/refresh does not return userId; the session keeps the one from the exchange. */
export interface RefreshedTokens {
  accessToken: string
  refreshToken: string
  sessionId: string
}

/**
 * - rejected: goose-auth says the credential is dead (401, or INVALID_TOKEN,
 *   USER_NOT_FOUND, SESSION_REVOKED, INVALID_AUTH_CODE). Do not retry it.
 * - rate-limited / network / server: transient, keep the credential and retry.
 * - client: any other 4xx (bad redirect URI, bad challenge, malformed body).
 */
export type AuthFailureKind = 'rejected' | 'rate-limited' | 'network' | 'server' | 'client'

export class AuthApiError extends Error {
  readonly kind: AuthFailureKind
  readonly status: number | null
  readonly code: string | null
  constructor(message: string, kind: AuthFailureKind, status: number | null = null, code: string | null = null) {
    super(message)
    this.name = 'AuthApiError'
    this.kind = kind
    this.status = status
    this.code = code
  }
  get transient(): boolean {
    return this.kind === 'network' || this.kind === 'server' || this.kind === 'rate-limited'
  }
}

export type SsoPrompt = 'none' | 'login'

export type CallbackResult =
  | { kind: 'code'; code: string }
  /** goose-auth redirected with ?error=... (login_required for prompt=none). */
  | { kind: 'error'; error: string }
  | { kind: 'invalid'; reason: 'not-callback' | 'state-mismatch' | 'missing-code' }

export interface AuthClientOptions {
  baseUrl: string
  clientId: string
  redirectUri: string
  fetch: FetchLike
}

export interface AuthClient {
  readonly redirectUri: string
  authorizeUrl(args: { challenge: string; state: string; prompt?: SsoPrompt }): string
  parseCallback(url: string, expectedState: string): CallbackResult
  exchange(args: { code: string; verifier: string }): Promise<AuthTokens>
  refresh(refreshToken: string): Promise<RefreshedTokens>
  logout(refreshToken: string): Promise<{ revokedSessionId: string | null }>
}

const REJECTED_CODES = new Set(['INVALID_TOKEN', 'USER_NOT_FOUND', 'SESSION_REVOKED', 'INVALID_AUTH_CODE'])

export function createAuthClient(opts: AuthClientOptions): AuthClient {
  const base = opts.baseUrl.replace(/\/+$/, '')
  const enc = encodeURIComponent

  async function post<T>(path: string, body: unknown): Promise<T> {
    let res: Response
    try {
      res = await opts.fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      })
    } catch (e) {
      throw new AuthApiError(e instanceof Error ? e.message : 'Network error', 'network')
    }
    if (res.ok) {
      try {
        return (await res.json()) as T
      } catch {
        throw new AuthApiError('goose-auth returned an unreadable response.', 'server', res.status)
      }
    }
    const parsed = (await res.json().catch(() => ({}))) as { error?: { code?: unknown; message?: unknown } }
    const code = typeof parsed.error?.code === 'string' ? parsed.error.code : null
    const message = typeof parsed.error?.message === 'string' ? parsed.error.message : `goose-auth error ${res.status}`
    throw new AuthApiError(message, classify(res.status, code), res.status, code)
  }

  return {
    redirectUri: opts.redirectUri,

    authorizeUrl({ challenge, state, prompt }) {
      const q = [
        ['clientId', opts.clientId],
        ['redirectUri', opts.redirectUri],
        ['state', state],
        ['codeChallenge', challenge],
        ['codeChallengeMethod', 'S256'],
      ]
      if (prompt) q.push(['prompt', prompt])
      return `${base}/auth/sso/authorize?${q.map(([k, v]) => `${k}=${enc(v)}`).join('&')}`
    },

    parseCallback(url, expectedState) {
      return parseCallbackUrl(url, opts.redirectUri, expectedState)
    },

    async exchange({ code, verifier }) {
      const r = await post<Partial<AuthTokens>>('/auth/sso/exchange', {
        clientId: opts.clientId,
        redirectUri: opts.redirectUri,
        code,
        codeVerifier: verifier,
      })
      if (!isStr(r.accessToken) || !isStr(r.refreshToken) || !isStr(r.sessionId) || !isStr(r.userId)) {
        throw new AuthApiError('Exchange response is missing fields.', 'server')
      }
      return { accessToken: r.accessToken, refreshToken: r.refreshToken, sessionId: r.sessionId, userId: r.userId }
    },

    async refresh(refreshToken) {
      const r = await post<Partial<RefreshedTokens>>('/auth/refresh', { refreshToken })
      if (!isStr(r.accessToken) || !isStr(r.refreshToken) || !isStr(r.sessionId)) {
        throw new AuthApiError('Refresh response is missing fields.', 'server')
      }
      return { accessToken: r.accessToken, refreshToken: r.refreshToken, sessionId: r.sessionId }
    },

    async logout(refreshToken) {
      const r = await post<{ revokedSessionId?: string | null }>('/auth/sso/logout', { refreshToken })
      return { revokedSessionId: isStr(r.revokedSessionId) ? r.revokedSessionId : null }
    },
  }
}

function classify(status: number, code: string | null): AuthFailureKind {
  if (status === 429 || code === 'RATE_LIMITED') return 'rate-limited'
  if (status >= 500) return 'server'
  if (status === 401 || (code !== null && REJECTED_CODES.has(code))) return 'rejected'
  return 'client'
}

function isStr(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0
}

/**
 * Hermes' URL/URLSearchParams support is partial, so this parses by hand.
 * The state check is constant time; an error redirect must carry our state too.
 */
export function parseCallbackUrl(url: string, redirectUri: string, expectedState: string): CallbackResult {
  const noHash = url.split('#')[0]
  const q = noHash.indexOf('?')
  const base = q === -1 ? noHash : noHash.slice(0, q)
  if (base.toLowerCase() !== redirectUri.toLowerCase()) {
    return { kind: 'invalid', reason: 'not-callback' }
  }
  const params: Record<string, string> = {}
  if (q !== -1) {
    for (const pair of noHash.slice(q + 1).split('&')) {
      if (!pair) continue
      const eq = pair.indexOf('=')
      const rawKey = eq === -1 ? pair : pair.slice(0, eq)
      const rawVal = eq === -1 ? '' : pair.slice(eq + 1)
      try {
        const k = decodeURIComponent(rawKey.replace(/\+/g, ' '))
        if (!(k in params)) params[k] = decodeURIComponent(rawVal.replace(/\+/g, ' '))
      } catch {
        return { kind: 'invalid', reason: 'not-callback' }
      }
    }
  }
  if (!params.state || !constantTimeEqual(params.state, expectedState)) return { kind: 'invalid', reason: 'state-mismatch' }
  if (params.error) return { kind: 'error', error: params.error }
  if (!params.code) return { kind: 'invalid', reason: 'missing-code' }
  return { kind: 'code', code: params.code }
}
