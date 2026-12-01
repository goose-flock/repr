// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * An in-memory goose-auth for tests. It mirrors the documented behaviour of
 * src/auth/sso.ts and src/auth/refresh.ts in the goose-auth repo:
 *   - exact-string redirect URI allowlist per client, S256 PKCE only
 *   - single-use authorization codes (60 s)
 *   - /auth/refresh rotates the refresh token; replaying a rotated token
 *     deletes the whole session (refresh_token_replay)
 *   - 15 minute access tokens (JWT), 30 day refresh tokens
 *   - /auth/sso/logout deletes the session behind the refresh token
 *   - a protected API (/api/ping) that answers 401 INVALID_TOKEN for an expired
 *     token and 401 SESSION_REVOKED for a token whose session is gone
 * Time comes from the shared fake clock so expiry is deterministic.
 */
import { createHash } from 'node:crypto'
import { REFRESH_TOKEN_TTL_MS, ACCESS_TOKEN_TTL_MS } from '../config'

export interface FakeClock {
  now(): number
  advance(ms: number): void
}

export function createClock(start = 1_800_000_000_000): FakeClock {
  let t = start
  return { now: () => t, advance: ms => void (t += ms) }
}

interface Session {
  id: string
  userId: string
  refresh: string
  refreshExpiresAt: number
  rotated: Set<string>
}

export interface RequestLog {
  method: string
  path: string
  body: unknown
  authorization: string | null
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')

export function createFakeGooseAuth(opts: { clock: FakeClock; clientId?: string; redirectUris?: string[] }) {
  const { clock } = opts
  const clientId = opts.clientId ?? 'repr-app'
  const redirectUris = opts.redirectUris ?? ['https://repr.gooseapps.eu/auth/callback']
  const sessions = new Map<string, Session>()
  const codes = new Map<string, { userId: string; redirectUri: string; challenge: string; expiresAt: number }>()
  const log: RequestLog[] = []
  let counter = 0
  let browserUser: string | null = null
  let gate: Promise<void> | null = null
  let failures: ({ status: number; body?: unknown } | 'network')[] = []

  const next = (p: string) => `${p}_${(++counter).toString(36)}${Math.random().toString(36).slice(2, 8)}`
  const jsonRes = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const err = (status: number, code: string, message = code) => jsonRes({ error: { code, message } }, status)

  function accessToken(userId: string, sid: string): string {
    const iat = Math.floor(clock.now() / 1000)
    return `${b64({ alg: 'ES256' })}.${b64({ sub: userId, sid, iat, exp: iat + ACCESS_TOKEN_TTL_MS / 1000 })}.sig`
  }

  function decode(token: string): { sub: string; sid: string; exp: number } | null {
    try {
      return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    } catch {
      return null
    }
  }

  function startSession(userId: string) {
    const s: Session = {
      id: next('ses'),
      userId,
      refresh: next('rt'),
      refreshExpiresAt: clock.now() + REFRESH_TOKEN_TTL_MS,
      rotated: new Set(),
    }
    sessions.set(s.id, s)
    return s
  }

  async function handle(url: string, init: RequestInit = {}): Promise<Response> {
    const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]
    const method = init.method ?? 'GET'
    const headers = (init.headers ?? {}) as Record<string, string>
    const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : undefined
    log.push({ method, path, body, authorization: headers.Authorization ?? null })

    const injected = failures.shift()
    if (injected === 'network') throw new TypeError('Network request failed')
    if (injected) return jsonRes(injected.body ?? { error: { code: 'SERVER_ERROR', message: 'boom' } }, injected.status)

    if (method === 'POST' && path === '/auth/sso/exchange') {
      const code = codes.get(body?.code)
      if (body?.clientId !== clientId) return err(400, 'INVALID_CLIENT')
      if (!redirectUris.includes(body?.redirectUri)) return err(400, 'REDIRECT_URI_MISMATCH')
      codes.delete(body?.code)
      if (!code || code.expiresAt < clock.now()) return err(401, 'INVALID_AUTH_CODE')
      if (code.redirectUri !== body.redirectUri) return err(400, 'REDIRECT_URI_MISMATCH')
      const challenge = createHash('sha256').update(String(body.codeVerifier)).digest('base64url')
      if (challenge !== code.challenge) return err(400, 'INVALID_CODE_CHALLENGE')
      const s = startSession(code.userId)
      return jsonRes({ accessToken: accessToken(s.userId, s.id), refreshToken: s.refresh, sessionId: s.id, userId: s.userId })
    }

    if (method === 'POST' && path === '/auth/refresh') {
      if (gate) await gate
      const rt = body?.refreshToken
      if (!rt) return err(400, 'MISSING_TOKEN')
      const live = [...sessions.values()].find(s => s.refresh === rt)
      if (!live) {
        const victim = [...sessions.values()].find(s => s.rotated.has(rt))
        if (victim) sessions.delete(victim.id) // refresh_token_replay: whole family revoked
        return err(401, 'INVALID_TOKEN', 'Invalid or expired refresh token.')
      }
      if (live.refreshExpiresAt < clock.now()) {
        sessions.delete(live.id)
        return err(401, 'INVALID_TOKEN', 'Invalid or expired refresh token.')
      }
      live.rotated.add(live.refresh)
      live.refresh = next('rt')
      live.refreshExpiresAt = clock.now() + REFRESH_TOKEN_TTL_MS
      return jsonRes({ accessToken: accessToken(live.userId, live.id), refreshToken: live.refresh, sessionId: live.id })
    }

    if (method === 'POST' && path === '/auth/sso/logout') {
      const s = [...sessions.values()].find(x => x.refresh === body?.refreshToken)
      if (s) sessions.delete(s.id)
      return jsonRes({ ok: true, clearedBrowserSession: false, revokedSessionId: s?.id ?? null })
    }

    if (path.startsWith('/api/')) {
      const token = (headers.Authorization ?? '').replace(/^Bearer /, '')
      const claims = decode(token)
      if (!claims) return err(401, 'INVALID_TOKEN')
      if (!sessions.has(claims.sid)) return err(401, 'SESSION_REVOKED', 'Session has been revoked.')
      if (claims.exp * 1000 <= clock.now()) return err(401, 'INVALID_TOKEN', 'Token expired.')
      return jsonRes({ ok: true, user: claims.sub, echo: body ?? null })
    }
    return err(404, 'NOT_FOUND')
  }

  return {
    clientId,
    fetch: handle as (input: string, init?: RequestInit) => Promise<Response>,
    log,
    sessions,
    /** Mark the system browser as signed in at the auth origin (goose_sso cookie). */
    browserSignIn(userId: string) {
      browserUser = userId
    },
    /**
     * What the system browser does with the authorize URL: validates it like
     * handleSsoAuthorize and returns the redirect Location (or null when the
     * server would have shown an error page / login form).
     */
    authorize(authorizeUrl: string): string | null {
      const q = new URL(authorizeUrl).searchParams
      if (q.get('clientId') !== clientId) return null
      const redirectUri = new URL(q.get('redirectUri') ?? '').toString()
      if (!redirectUris.includes(redirectUri)) return null
      if (q.get('codeChallengeMethod') !== 'S256') return null
      const state = q.get('state') ?? ''
      if (!browserUser || q.get('prompt') === 'login') {
        if (q.get('prompt') === 'none') return `${redirectUri}?error=login_required&state=${encodeURIComponent(state)}`
        return null // interactive login page; tests call browserSignIn then authorize again
      }
      const code = next('code')
      codes.set(code, { userId: browserUser, redirectUri, challenge: q.get('codeChallenge') ?? '', expiresAt: clock.now() + 60_000 })
      return `${redirectUri}?code=${code}&state=${encodeURIComponent(state)}`
    },
    /** Hold /auth/refresh until release() is called, to stage races. */
    holdRefresh(): () => void {
      let release!: () => void
      gate = new Promise<void>(r => (release = () => { gate = null; r() }))
      return release
    },
    /** Make the next requests fail (network error or an HTTP status). */
    failNext(...f: ({ status: number; body?: unknown } | 'network')[]) {
      failures = f
    },
    revokeSession(id: string) {
      sessions.delete(id)
    },
    refreshCalls: () => log.filter(l => l.path === '/auth/refresh').length,
  }
}
