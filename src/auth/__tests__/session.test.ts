// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { AuthApiError } from '../client'
import type { AuthEvent, SignedOutReason } from '../session'
import { decodeClaims } from '../session'
import { DAY, MIN, setup, signedIn } from './harness'

const types = (events: AuthEvent[]) => events.map(e => e.type)

describe('happy path', () => {
  it('signs in through the browser, stores the session and serves the token without refreshing', async () => {
    const h = setup()
    expect(h.session.getSnapshot().status).toBe('loading')
    const outcome = await h.native.signIn()
    expect(outcome).toEqual({ status: 'signed-in', userId: 'usr_1' })

    expect(h.session.getSnapshot()).toMatchObject({ status: 'signed-in', userId: 'usr_1' })
    expect(types(h.events)).toEqual(['ready', 'signed-in'])
    expect(h.store.snapshot()).toMatchObject({ userId: 'usr_1', accessExpiresAt: h.clock.now() + 15 * MIN })
    expect(h.browser.opened[0]).toContain('/auth/sso/authorize?clientId=repr-app')
    expect(new URL(h.browser.opened[0]).searchParams.get('redirectUri')).toBe('https://repr.gooseapps.eu/auth/callback')
    expect(await h.pending.load()).toBeNull() // the verifier is gone once redeemed

    const t1 = await h.session.getAccessToken()
    const t2 = await h.session.getAccessToken()
    expect(t1).toBe(t2)
    expect(decodeClaims(t1!)).toMatchObject({ sub: 'usr_1' })
    expect(h.fake.refreshCalls()).toBe(0)
    const ping = await h.fake.fetch('https://x/api/ping', { headers: { Authorization: `Bearer ${t1}` } })
    expect(ping.status).toBe(200)
  })

  it('restores the session after an app restart', async () => {
    const h = await signedIn()
    const { AuthSession } = await import('../session')
    const revived = new AuthSession({ client: h.client, store: h.store, pending: h.pending, random: () => new Uint8Array(0), now: h.clock.now })
    await revived.init()
    expect(revived.getSnapshot()).toMatchObject({ status: 'signed-in', userId: 'usr_1' })
    expect(await revived.getAccessToken()).toBe(await h.session.getAccessToken())
  })
})

describe('access token lifecycle', () => {
  it('refreshes shortly before expiry and persists the rotated refresh token', async () => {
    const h = await signedIn()
    const first = h.store.snapshot()!
    h.clock.advance(13 * MIN)
    await h.session.getAccessToken()
    expect(h.fake.refreshCalls()).toBe(0) // still more than a minute left
    h.clock.advance(90_000)
    const fresh = await h.session.getAccessToken()
    expect(h.fake.refreshCalls()).toBe(1)
    const stored = h.store.snapshot()!
    expect(stored.accessToken).toBe(fresh)
    expect(stored.refreshToken).not.toBe(first.refreshToken)
    expect(stored.sessionId).toBe(first.sessionId)
    expect(stored.userId).toBe('usr_1') // refresh responses carry no userId
    expect(types(h.events)).toContain('refreshed')
  })

  it('measures the lifetime from the token, not from the phone clock', async () => {
    const h = await signedIn()
    // exp - iat is 15 minutes whatever the device clock says
    expect(h.store.snapshot()!.accessExpiresAt - h.clock.now()).toBe(15 * MIN)
  })

  it('keeps a still-valid token when the refresh fails for network reasons', async () => {
    const h = await signedIn()
    const before = await h.session.getAccessToken()
    h.clock.advance(14 * MIN + 30_000) // inside the skew window, not yet expired
    h.fake.failNext('network')
    expect(await h.session.getAccessToken()).toBe(before)
    expect(h.session.getSnapshot().status).toBe('signed-in')
  })

  it('throws, but stays signed in, when the token expired and goose-auth is unreachable', async () => {
    const h = await signedIn()
    h.clock.advance(20 * MIN)
    h.fake.failNext('network')
    await expect(h.session.getAccessToken()).rejects.toBeInstanceOf(AuthApiError)
    expect(h.session.getSnapshot().status).toBe('signed-in')
    expect(h.store.snapshot()).not.toBeNull()
    // and recovers
    const t = await h.session.getAccessToken()
    expect(t).toBeTruthy()
    expect(h.fake.refreshCalls()).toBe(2)
  })

  it.each([['rate limit', { status: 429, body: { error: { code: 'RATE_LIMITED', message: 'x' } } }], ['server error', { status: 503 }]])(
    'treats a %s on refresh as transient',
    async (_n, failure) => {
      const h = await signedIn()
      h.clock.advance(20 * MIN)
      h.fake.failNext(failure)
      await expect(h.session.getAccessToken()).rejects.toMatchObject({ transient: true })
      expect(h.session.getSnapshot().status).toBe('signed-in')
    },
  )
})

describe('refresh answered by a non-definitive 4xx', () => {
  it.each([[403, '<html>captive portal</html>'], [400, '{"error":{"code":"MISSING_TOKEN"}}']])(
    'a %s keeps the session and the tokens',
    async (status, body) => {
      const h = await signedIn()
      h.clock.advance(20 * MIN)
      h.fake.failNext({ status, body })
      await expect(h.session.getAccessToken()).rejects.toBeInstanceOf(AuthApiError)
      expect(h.session.getSnapshot().status).toBe('signed-in')
      expect(h.store.snapshot()).not.toBeNull()
      expect(await h.session.getAccessToken()).toBeTruthy()
    },
  )
})

describe('refresh race', () => {
  it('shares one refresh between concurrent callers', async () => {
    const h = await signedIn()
    const stale = (await h.session.getAccessToken())!
    h.clock.advance(16 * MIN)
    const release = h.fake.holdRefresh()
    const calls = [
      h.session.getAccessToken(),
      h.session.getAccessToken(),
      h.session.refreshAfterUnauthorized(stale),
      h.session.refreshAfterUnauthorized(stale),
      h.session.getAccessToken(),
    ]
    await Promise.resolve()
    release()
    const tokens = await Promise.all(calls)
    expect(h.fake.refreshCalls()).toBe(1)
    expect(new Set(tokens).size).toBe(1)
    expect(tokens[0]).not.toBe(stale)
    expect(h.session.getSnapshot().status).toBe('signed-in')
  })

  it('a request that 401s late picks up the winner token instead of refreshing again', async () => {
    const h = await signedIn()
    const stale = (await h.session.getAccessToken())!
    h.clock.advance(16 * MIN)
    const winner = await h.session.getAccessToken()
    expect(await h.session.refreshAfterUnauthorized(stale)).toBe(winner)
    expect(h.fake.refreshCalls()).toBe(1)
  })

  it('shows why: two refreshes with the same refresh token kill the session', async () => {
    const h = await signedIn()
    const rt = h.store.snapshot()!.refreshToken
    await h.client.refresh(rt)
    await expect(h.client.refresh(rt)).rejects.toMatchObject({ kind: 'rejected' })
    expect(h.fake.sessions.size).toBe(0)
  })
})

describe('expired and revoked sessions', () => {
  it('signs out when the 30-day refresh token has expired', async () => {
    const h = await signedIn()
    const reasons: SignedOutReason[] = []
    h.session.addSignOutCleanup(r => void reasons.push(r))
    h.clock.advance(31 * DAY)
    expect(await h.session.getAccessToken()).toBeNull()
    expect(h.session.getSnapshot().status).toBe('signed-out')
    expect(h.store.snapshot()).toBeNull()
    expect(reasons).toEqual(['expired'])
    expect(h.events.at(-1)).toEqual({ type: 'signed-out', reason: 'expired' })
    expect(await h.session.getAccessToken()).toBeNull()
    expect(h.fake.refreshCalls()).toBe(1) // no retries with a dead token
  })

  it('signs out when the server revoked the session before the refresh', async () => {
    const h = await signedIn()
    h.fake.revokeSession(h.store.snapshot()!.sessionId)
    h.clock.advance(16 * MIN)
    expect(await h.session.getAccessToken()).toBeNull()
    expect(h.events.at(-1)).toEqual({ type: 'signed-out', reason: 'expired' })
  })

  it('markRevoked ends the session without any network call', async () => {
    const h = await signedIn()
    const token = (await h.session.getAccessToken())!
    const calls = h.fake.log.length
    await h.session.markRevoked(token)
    expect(h.session.getSnapshot().status).toBe('signed-out')
    expect(h.events.at(-1)).toEqual({ type: 'signed-out', reason: 'revoked' })
    expect(h.fake.log.length).toBe(calls)
  })

  it('ignores a revoked report for a token from an older session', async () => {
    const h = await signedIn()
    const forged = `a.${Buffer.from(JSON.stringify({ sid: 'ses_other', exp: 9e9, iat: 1 })).toString('base64url')}.c`
    await h.session.markRevoked(forged)
    expect(h.session.getSnapshot().status).toBe('signed-in')
  })
})

describe('sign out', () => {
  it('clears local state, runs cleanups first and revokes the session on the server', async () => {
    const h = await signedIn()
    const order: string[] = []
    h.session.addSignOutCleanup(r => void order.push(`cleanup:${r}`))
    h.session.subscribe(e => e.type === 'signed-out' && order.push('event'))
    const rt = h.store.snapshot()!.refreshToken

    expect(await h.session.signOut()).toEqual({ revoked: true })
    expect(order).toEqual(['cleanup:user', 'event'])
    expect(h.store.snapshot()).toBeNull()
    expect(h.session.getSnapshot()).toMatchObject({ status: 'signed-out', userId: null })
    expect(h.fake.sessions.size).toBe(0)
    await expect(h.client.refresh(rt)).rejects.toMatchObject({ kind: 'rejected' })
    expect(await h.session.getAccessToken()).toBeNull()
  })

  it('signs out locally even when goose-auth cannot be reached', async () => {
    const h = await signedIn()
    h.fake.failNext('network')
    expect(await h.session.signOut()).toEqual({ revoked: false })
    expect(h.session.getSnapshot().status).toBe('signed-out')
    expect(h.store.snapshot()).toBeNull()
  })

  it('a failing cleanup does not keep the user signed in', async () => {
    const h = await signedIn()
    let ran = false
    h.session.addSignOutCleanup(() => {
      throw new Error('boom')
    })
    h.session.addSignOutCleanup(() => void (ran = true))
    await h.session.signOut()
    expect(ran).toBe(true)
    expect(h.session.getSnapshot().status).toBe('signed-out')
  })

  it('is harmless when already signed out', async () => {
    const h = setup()
    await h.session.init()
    expect(await h.session.signOut()).toEqual({ revoked: false })
    expect(types(h.events)).toEqual(['ready'])
  })

  it('discards a refresh that finishes after sign-out and retires the token it minted', async () => {
    const h = await signedIn()
    h.clock.advance(16 * MIN)
    const release = h.fake.holdRefresh()
    const pending = h.session.getAccessToken()
    await new Promise(r => setTimeout(r, 0))
    await h.session.signOut() // old refresh token may already be rotated server-side
    release()
    expect(await pending).toBeNull()
    expect(h.session.getSnapshot().status).toBe('signed-out')
    expect(h.store.snapshot()).toBeNull()
    await new Promise(r => setTimeout(r, 0))
    expect(h.fake.sessions.size).toBe(0)
  })

  it('forces the login screen next time on request (account switching)', async () => {
    const h = await signedIn()
    await h.session.signOut()
    const { url } = await h.session.beginSignIn({ prompt: 'login' })
    expect(url).toContain('prompt=login')
  })
})

describe('sign-in edge cases', () => {
  it('prompt=none without a browser session reports login_required', async () => {
    const h = setup({ signedInBrowser: false })
    expect(await h.native.signIn({ prompt: 'none' })).toEqual({ status: 'login_required' })
    expect(h.session.getSnapshot().status).toBe('signed-out')
  })

  it('a closed browser is a cancel and leaves the pending sign-in for a late deep link', async () => {
    const h = setup({ signedInBrowser: false })
    expect(await h.native.signIn()).toEqual({ status: 'cancelled' })
    expect(await h.pending.load()).not.toBeNull()
    // the user finishes in the browser afterwards; Android delivers the link
    h.fake.browserSignIn('usr_1')
    const cb = h.fake.authorize(h.browser.opened[0])!
    expect(await h.native.handleDeepLink(cb)).toEqual({ status: 'signed-in', userId: 'usr_1' })
  })

  it('ignores a callback with the wrong state and keeps the real sign-in alive', async () => {
    const h = setup()
    const { url, state } = await h.session.beginSignIn()
    const cb = h.fake.authorize(url)!
    const forged = cb.replace(`state=${state}`, 'state=forged')
    expect(await h.session.completeSignIn(forged)).toEqual({ status: 'ignored', reason: 'state-mismatch' })
    expect(await h.pending.load()).not.toBeNull()
    expect(await h.session.completeSignIn(cb)).toEqual({ status: 'signed-in', userId: 'usr_1' })
  })

  it('ignores callbacks when no sign-in was started or it is older than an hour', async () => {
    const h = setup()
    expect(await h.native.handleDeepLink('https://repr.gooseapps.eu/auth/callback?code=x&state=y')).toEqual({ status: 'ignored', reason: 'no-pending' })
    const { url } = await h.session.beginSignIn()
    const cb = h.fake.authorize(url)!
    h.clock.advance(61 * MIN)
    expect(await h.session.completeSignIn(cb)).toEqual({ status: 'ignored', reason: 'no-pending' })
  })

  it('still redeems a sign-in that took longer than goose-auth\'s 10 minute resume', async () => {
    const h = setup()
    const { url } = await h.session.beginSignIn()
    h.clock.advance(25 * MIN) // restartUrl path: the code is minted late but for the same state
    const cb = h.fake.authorize(url)!
    expect(await h.session.completeSignIn(cb)).toEqual({ status: 'signed-in', userId: 'usr_1' })
  })

  it('redeems a callback delivered twice only once', async () => {
    const h = setup()
    const { url } = await h.session.beginSignIn()
    const cb = h.fake.authorize(url)!
    const [a, b] = await Promise.all([h.native.handleDeepLink(cb), h.native.handleDeepLink(cb)])
    const later = await h.native.handleDeepLink(cb)
    expect(a).toEqual({ status: 'signed-in', userId: 'usr_1' })
    expect(b).toEqual(a)
    expect(later).toEqual({ status: 'ignored', reason: 'no-pending' })
    expect(h.fake.log.filter(l => l.path === '/auth/sso/exchange')).toHaveLength(1)
    expect(h.fake.sessions.size).toBe(1)
  })

  it('keeps the pending sign-in after a transient exchange failure so the callback can be retried', async () => {
    const h = setup()
    const { url } = await h.session.beginSignIn()
    const cb = h.fake.authorize(url)!
    h.fake.failNext('network')
    const first = await h.session.completeSignIn(cb)
    expect(first).toMatchObject({ status: 'error' })
    expect(await h.session.completeSignIn(cb)).toEqual({ status: 'signed-in', userId: 'usr_1' })
  })

  it('does not double-start the browser when the button is tapped twice', async () => {
    const h = setup()
    const [a, b] = await Promise.all([h.native.signIn(), h.native.signIn()])
    expect(b).toBe(a)
    expect(h.browser.opened).toHaveLength(1)
  })

  it('a locked browser session is an error, not a crash', async () => {
    const h = setup()
    h.browser.openAuthSessionAsync = async () => ({ type: 'locked' })
    expect(await h.native.signIn()).toMatchObject({ status: 'error' })
  })

  it('an exception from the browser module becomes an error outcome', async () => {
    const h = setup()
    h.browser.openAuthSessionAsync = async () => {
      throw new Error('no activity')
    }
    expect(await h.native.signIn()).toMatchObject({ status: 'error', error: { message: 'no activity' } })
  })

  it('ignores unrelated deep links', async () => {
    const h = setup()
    expect(await h.native.handleDeepLink('https://repr.gooseapps.eu/plan/123')).toEqual({ status: 'ignored', reason: 'not-callback' })
  })

  it('ignores the legacy custom-scheme callback', async () => {
    const h = setup()
    expect(await h.native.handleDeepLink('com.repr.app://auth/callback?code=x&state=y')).toEqual({ status: 'ignored', reason: 'not-callback' })
  })
})

describe('switching accounts', () => {
  it('a different user signing in over the session runs cleanups with reason replaced', async () => {
    const h = await signedIn()
    const reasons: SignedOutReason[] = []
    h.session.addSignOutCleanup(r => void reasons.push(r))
    h.fake.browserSignIn('usr_2')
    expect(await h.native.signIn({ prompt: 'none' })).toEqual({ status: 'signed-in', userId: 'usr_2' })
    expect(reasons).toEqual(['replaced'])
    expect(h.session.getSnapshot().userId).toBe('usr_2')
    expect(types(h.events)).toEqual(['ready', 'signed-in', 'signed-out', 'signed-in'])
  })

  it('the same user signing in again keeps sync state and retires the old device session', async () => {
    const h = await signedIn()
    const reasons: SignedOutReason[] = []
    h.session.addSignOutCleanup(r => void reasons.push(r))
    const oldSession = h.store.snapshot()!.sessionId
    expect(await h.native.signIn()).toEqual({ status: 'signed-in', userId: 'usr_1' })
    await new Promise(r => setTimeout(r, 0))
    expect(reasons).toEqual([])
    expect(h.fake.sessions.has(oldSession)).toBe(false)
    expect(h.fake.sessions.size).toBe(1)
  })
})

describe('storage trouble', () => {
  it('stays signed in for the run and reports when the store cannot be written', async () => {
    const h = setup()
    h.store.save = async () => {
      throw new Error('keystore locked')
    }
    expect(await h.native.signIn()).toEqual({ status: 'signed-in', userId: 'usr_1' })
    expect(h.events.some(e => e.type === 'storage-error')).toBe(true)
    expect(await h.session.getAccessToken()).toBeTruthy()
  })

  it('an unreadable store means signed out, not a crash', async () => {
    const h = setup()
    h.store.load = async () => {
      throw new Error('keystore locked')
    }
    await h.session.init()
    expect(h.session.getSnapshot().status).toBe('signed-out')
    expect(h.events.some(e => e.type === 'storage-error')).toBe(true)
  })
})
