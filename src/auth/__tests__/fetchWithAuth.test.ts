// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { createMemoryStore, SyncClient } from '../../data/sync/client'
import type { LocalSyncStore } from '../../data/sync/types'
import { asTokenProvider, createFetchWithAuth, ForbiddenOriginError, NotSignedInError, resetOnSignOut } from '../fetchWithAuth'
import { AuthSession } from '../session'
import { MIN, rnd, setup, signedIn } from './harness'

const API = 'https://api.test/api/ping'

async function withApi() {
  const h = await signedIn()
  const apiCalls: (string | null)[] = []
  const fetchWithAuth = createFetchWithAuth(h.session, {
    allowedOrigins: ['https://api.test'],
    fetch: async (url, init) => {
      const auth = ((init?.headers ?? {}) as Record<string, string>).Authorization ?? null
      apiCalls.push(auth)
      return h.fake.fetch(url, init)
    },
  })
  return { ...h, fetchWithAuth, apiCalls }
}

describe('createFetchWithAuth', () => {
  it('attaches the bearer token and keeps the caller headers and body', async () => {
    const h = await withApi()
    const res = await h.fetchWithAuth(API, { method: 'POST', headers: { 'X-Test': '1' }, body: JSON.stringify({ a: 1 }) })
    expect(res.status).toBe(200)
    expect((await res.json()).echo).toEqual({ a: 1 })
    expect(h.apiCalls[0]).toBe(`Bearer ${await h.session.getAccessToken()}`)
  })

  it('refreshes proactively before sending when the token is about to expire', async () => {
    const h = await withApi()
    h.clock.advance(14 * MIN + 30_000)
    expect((await h.fetchWithAuth(API)).status).toBe(200)
    expect(h.fake.refreshCalls()).toBe(1)
    expect(h.apiCalls).toHaveLength(1)
  })

  it('recovers from a 401 with one refresh and one retry', async () => {
    const h = await withApi()
    const stale = (await h.session.getAccessToken())!
    h.clock.advance(16 * MIN) // the app was asleep; the stored token expired and we have not noticed
    const spy = h.session
    // Force the stale token through: send it explicitly like SyncClient does.
    const res = await h.fetchWithAuth(API, { headers: { Authorization: `Bearer ${stale}` } })
    expect(res.status).toBe(200)
    expect(h.fake.refreshCalls()).toBe(1)
    expect(h.apiCalls).toEqual([`Bearer ${stale}`, `Bearer ${await spy.getAccessToken()}`])
  })

  it('five parallel 401s cause exactly one refresh', async () => {
    const h = await withApi()
    const stale = (await h.session.getAccessToken())!
    h.clock.advance(16 * MIN)
    const release = h.fake.holdRefresh()
    const all = Array.from({ length: 5 }, () => h.fetchWithAuth(API, { headers: { Authorization: `Bearer ${stale}` } }))
    await new Promise(r => setTimeout(r, 0))
    release()
    const results = await Promise.all(all)
    expect(results.map(r => r.status)).toEqual([200, 200, 200, 200, 200])
    expect(h.fake.refreshCalls()).toBe(1)
    expect(h.session.getSnapshot().status).toBe('signed-in')
  })

  it('does not refresh on SESSION_REVOKED, ends the session and returns the 401', async () => {
    const h = await withApi()
    h.fake.revokeSession(h.store.snapshot()!.sessionId)
    const res = await h.fetchWithAuth(API)
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('SESSION_REVOKED')
    expect(h.fake.refreshCalls()).toBe(0)
    expect(h.session.getSnapshot().status).toBe('signed-out')
    expect(h.events.at(-1)).toEqual({ type: 'signed-out', reason: 'revoked' })
  })

  it('returns the original 401 and signs out when the refresh token is rejected', async () => {
    const h = await withApi()
    const stale = (await h.session.getAccessToken())!
    h.clock.advance(31 * 24 * 60 * MIN)
    const res = await h.fetchWithAuth(API, { headers: { Authorization: `Bearer ${stale}` } })
    expect(res.status).toBe(401)
    expect(h.session.getSnapshot().status).toBe('signed-out')
    expect(h.apiCalls).toHaveLength(1) // no retry with nothing to retry with
  })

  it('does not loop when the retried request is also refused', async () => {
    const h = await withApi()
    const stale = (await h.session.getAccessToken())!
    h.clock.advance(16 * MIN)
    let n = 0
    const f = createFetchWithAuth(h.session, {
    allowedOrigins: ['https://api.test'],
      fetch: async () => {
        n++
        return new Response(JSON.stringify({ error: { code: 'INVALID_TOKEN' } }), { status: 401 })
      },
    })
    const res = await f(API, { headers: { Authorization: `Bearer ${stale}` } })
    expect(res.status).toBe(401)
    expect(n).toBe(2)
  })

  it('never sends the token to an origin outside the allowlist', async () => {
    const h = await withApi()
    await expect(h.fetchWithAuth('https://evil.test/steal')).rejects.toBeInstanceOf(ForbiddenOriginError)
    expect(h.apiCalls).toHaveLength(0)
  })

  it('throws NotSignedInError without a session', async () => {
    const h = setup()
    const f = createFetchWithAuth(h.session, { fetch: h.fake.fetch, allowedOrigins: ['https://api.test'] })
    await expect(f(API)).rejects.toBeInstanceOf(NotSignedInError)
  })
})

describe('SyncClient on top of AuthSession', () => {
  const noLocal: LocalSyncStore = {
    getUpdatedAt: async () => null,
    applyRemoteRows: async () => {},
    applyRemoteSingleton: async () => {},
  }

  async function withSync() {
    const h = await signedIn()
    const client = new SyncClient({
      baseUrl: 'https://api.test/api',
      tokens: asTokenProvider(h.session),
      store: createMemoryStore(),
      local: noLocal,
      fetch: (url, init) => h.fake.fetch(url, init),
      now: h.clock.now,
    })
    return { ...h, sync: client }
  }

  it('syncs with the session token', async () => {
    const h = await withSync()
    expect((await h.sync.sync()).status).toBe('idle')
    expect(h.fake.log.at(-1)?.authorization).toBe(`Bearer ${await h.session.getAccessToken()}`)
  })

  it('recovers from a 401 mid-sync with a single refresh', async () => {
    // The phone believes the token lives an hour longer than the server does (wrong device clock).
    const h = await withSync()
    const snap = h.store.snapshot()!
    await h.store.save({ ...snap, accessExpiresAt: snap.accessExpiresAt + 60 * MIN })
    const session = new AuthSession({ client: h.client, store: h.store, pending: h.pending, random: rnd, now: h.clock.now })
    const sync = new SyncClient({
      baseUrl: 'https://api.test/api',
      tokens: asTokenProvider(session),
      store: createMemoryStore(),
      local: noLocal,
      fetch: (url, init) => h.fake.fetch(url, init),
      now: h.clock.now,
    })
    h.clock.advance(16 * MIN)
    const r = await sync.sync()
    expect(r.status).toBe('idle')
    expect(h.fake.refreshCalls()).toBe(1)
    expect(h.fake.log.filter(l => l.path === '/api/sync/pull').map(l => l.authorization)).toHaveLength(2) // 401, then the retry
    expect(session.getSnapshot().status).toBe('signed-in')
  })

  it('a revoked session ends the session and reports signed-out to the sync client', async () => {
    const h = await withSync()
    h.fake.revokeSession(h.store.snapshot()!.sessionId)
    const r = await h.sync.sync()
    expect(r.status).toBe('signed-out')
    expect(h.session.getSnapshot().status).toBe('signed-out')
    expect(h.events.at(-1)).toEqual({ type: 'signed-out', reason: 'revoked' })
  })

  it('a transient auth outage backs the sync off instead of signing out', async () => {
    const h = await withSync()
    h.clock.advance(20 * MIN)
    h.fake.failNext('network')
    const r = await h.sync.sync()
    expect(r.status).toBe('backing-off')
    expect(r.error?.kind).toBe('server')
    expect(h.session.getSnapshot().status).toBe('signed-in')
  })

  it('sign-out resets the outbox and cursor', async () => {
    const h = await withSync()
    await h.sync.enqueue({ collection: 'workouts', id: 'w1', data: {}, updated_at: 1 })
    expect(await h.sync.outbox.size()).toBe(1)
    resetOnSignOut(h.session, h.sync)
    await h.session.signOut()
    expect(await h.sync.outbox.size()).toBe(0)
  })
})
