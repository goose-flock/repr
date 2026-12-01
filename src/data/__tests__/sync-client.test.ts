// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { createMemoryStore, createStubTokenProvider, SyncClient } from '../sync/client'
import { backoffDelay, Outbox, toPushPayload } from '../sync/queue'
import type { Collection, LocalSyncStore, SyncRow, SyncSingleton } from '../sync/types'

const emptyPull = (pulledAt = 1000, extra: Record<string, unknown> = {}) => ({
  workouts: [], plans: [], programs: [], journeys: [], conversations: [], customExercises: [], reprAdoptionRecords: [],
  profile: null, appSettings: null, aiCoachSettings: null, pulledAt, ...extra,
})
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers })

function fakeLocal() {
  const rows = new Map<string, SyncRow>()
  const singles = new Map<string, SyncSingleton>()
  const local: LocalSyncStore = {
    getUpdatedAt: async (c: Collection, id?: string) =>
      (id === undefined ? singles.get(c)?.updated_at : rows.get(`${c}:${id}`)?.updated_at) ?? null,
    applyRemoteRows: async (c, rs) => void rs.forEach(r => rows.set(`${c}:${r.id}`, r)),
    applyRemoteSingleton: async (c, v) => void singles.set(c, v),
  }
  return { local, rows, singles }
}

function setup(handler: (url: string, init: RequestInit) => Response | Promise<Response>, tokenOpts: { token?: string | null } = {}) {
  const calls: { url: string; init: RequestInit }[] = []
  let t = 0
  const { local, rows, singles } = fakeLocal()
  const tokens = createStubTokenProvider(tokenOpts.token === undefined ? 'tok' : tokenOpts.token)
  const client = new SyncClient({
    baseUrl: 'https://api.test', tokens, store: createMemoryStore(), local,
    fetch: async (url, init) => { calls.push({ url, init: init ?? {} }); return handler(url, init ?? {}) },
    now: () => t, pullOverlapMs: 0, backoff: { baseMs: 1000, maxMs: 60000 },
  })
  return { client, calls, rows, singles, tokens, advance: (ms: number) => { t += ms } }
}

describe('push', () => {
  it('sends queued rows with bearer auth, then clears the outbox', async () => {
    const s = setup(url => (url.includes('/pull') ? json(emptyPull()) : json({ ok: true })))
    await s.client.enqueue({ collection: 'workouts', id: 'w1', data: { a: 1 }, updated_at: 5 })
    await s.client.enqueue({ collection: 'profile', data: { units: 'kg' }, updated_at: 6 })
    const r = await s.client.sync()
    expect(r.status).toBe('idle')
    expect(r.pushed).toBe(2)
    const push = s.calls[0]!
    expect(push.url).toBe('https://api.test/sync/push')
    expect((push.init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    expect(JSON.parse(push.init.body as string)).toEqual({
      workouts: [{ id: 'w1', data: { a: 1 }, updated_at: 5 }],
      profile: { data: { units: 'kg' }, updated_at: 6 },
    })
    expect(await s.client.outbox.size()).toBe(0)
  })

  it('sends deletions as tombstones', () => {
    const p = toPushPayload([{ key: 'plans:p', collection: 'plans', id: 'p', data: null, updated_at: 3, deleted: true }])
    expect(p.plans).toEqual([{ id: 'p', data: null, updated_at: 3, deleted: true }])
  })

  it('splits into batches', async () => {
    const s = setup(url => (url.includes('/pull') ? json(emptyPull()) : json({ ok: true })))
    ;(s.client as unknown as { opts: { pushBatchSize: number } }).opts.pushBatchSize = 2
    for (let i = 0; i < 5; i++) await s.client.enqueue({ collection: 'workouts', id: `w${i}`, data: i, updated_at: i + 1 })
    const r = await s.client.sync()
    expect(r.pushed).toBe(5)
    expect(s.calls.filter(c => c.url.endsWith('/sync/push'))).toHaveLength(3)
  })
})

describe('outbox', () => {
  it('coalesces by key, keeps newest, and persists across instances', async () => {
    const store = createMemoryStore()
    const a = new Outbox(store)
    await a.enqueue({ collection: 'workouts', id: 'w', data: 'old', updated_at: 1 })
    await a.enqueue({ collection: 'workouts', id: 'w', data: 'new', updated_at: 3 })
    await a.enqueue({ collection: 'workouts', id: 'w', data: 'stale', updated_at: 2 })
    const b = new Outbox(store)
    const items = await b.peek(10)
    expect(items).toHaveLength(1)
    expect(items[0]!.data).toBe('new')
  })

  it('keeps a newer write that arrived while the push was in flight', async () => {
    const o = new Outbox(createMemoryStore())
    await o.enqueue({ collection: 'plans', id: 'p', data: 1, updated_at: 1 })
    const sent = await o.peek(10)
    await o.enqueue({ collection: 'plans', id: 'p', data: 2, updated_at: 2 })
    await o.ack(sent)
    expect(await o.size()).toBe(1)
  })

  it('backoff grows and is capped', () => {
    expect(backoffDelay(1, { baseMs: 1000, maxMs: 5000 })).toBe(1000)
    expect(backoffDelay(3, { baseMs: 1000, maxMs: 5000 })).toBe(4000)
    expect(backoffDelay(10, { baseMs: 1000, maxMs: 5000 })).toBe(5000)
  })
})

describe('retry', () => {
  it('keeps the outbox on 500 and backs off until the timer passes', async () => {
    let fail = true
    const s = setup(url => (url.includes('/pull') ? json(emptyPull()) : fail ? json({}, 500) : json({ ok: true })))
    await s.client.enqueue({ collection: 'workouts', id: 'w', data: 1, updated_at: 1 })
    expect((await s.client.sync()).status).toBe('backing-off')
    expect(await s.client.outbox.size()).toBe(1)
    const callsAfterFail = s.calls.length
    expect((await s.client.sync()).status).toBe('backing-off') // timer not due
    expect(s.calls.length).toBe(callsAfterFail)
    fail = false
    s.advance(1500)
    const r = await s.client.sync()
    expect(r.status).toBe('idle')
    expect(await s.client.outbox.size()).toBe(0)
  })

  it('force ignores the backoff timer; network errors are retryable', async () => {
    let n = 0
    const s = setup(url => { if (n++ === 0) throw new Error('offline'); return url.includes('/pull') ? json(emptyPull()) : json({ ok: true }) })
    await s.client.enqueue({ collection: 'workouts', id: 'w', data: 1, updated_at: 1 })
    expect((await s.client.sync()).status).toBe('backing-off')
    expect((await s.client.sync({ force: true })).status).toBe('idle')
  })

  it('429 honors Retry-After', async () => {
    const s = setup(() => json({ error: { code: 'RATE_LIMITED' } }, 429, { 'Retry-After': '30' }))
    await s.client.enqueue({ collection: 'workouts', id: 'w', data: 1, updated_at: 1 })
    await s.client.sync()
    expect(await s.client.outbox.nextAttemptAt()).toBe(30000)
  })
})

describe('auth', () => {
  it('stays idle-safe when signed out and keeps queued data', async () => {
    const s = setup(() => json({}), { token: null })
    await s.client.enqueue({ collection: 'workouts', id: 'w', data: 1, updated_at: 1 })
    const r = await s.client.sync()
    expect(r.status).toBe('signed-out')
    expect(s.calls).toHaveLength(0)
    expect(await s.client.outbox.size()).toBe(1)
  })

  it('refreshes once on 401 and retries', async () => {
    let first = true
    const s = setup((url, init) => {
      const auth = (init.headers as Record<string, string>).Authorization
      if (auth === 'Bearer tok') { first = false; return json({ error: { code: 'INVALID_TOKEN' } }, 401) }
      return url.includes('/pull') ? json(emptyPull()) : json({ ok: true })
    })
    s.tokens.refresh = async () => 'fresh'
    await s.client.enqueue({ collection: 'workouts', id: 'w', data: 1, updated_at: 1 })
    const r = await s.client.sync()
    expect(first).toBe(false)
    expect(r.status).toBe('idle')
    expect(await s.client.outbox.size()).toBe(0)
  })

  it('revoked session signs out without retry and keeps the outbox', async () => {
    let reason = ''
    const s = setup(() => json({ error: { code: 'SESSION_REVOKED' } }, 401))
    s.tokens.onSignedOut = r => { reason = r }
    s.tokens.refresh = async () => { throw new Error('must not refresh') }
    await s.client.enqueue({ collection: 'workouts', id: 'w', data: 1, updated_at: 1 })
    const r = await s.client.sync()
    expect(r.status).toBe('signed-out')
    expect(reason).toBe('revoked')
    expect(s.calls).toHaveLength(1)
    expect(await s.client.outbox.size()).toBe(1)
  })

  it('401 with failed refresh is signed-out', async () => {
    const s = setup(() => json({ error: { code: 'INVALID_TOKEN' } }, 401))
    expect((await s.client.sync()).status).toBe('signed-out')
  })

  it('storage limit stops without backoff churn', async () => {
    const s = setup(() => json({ error: { code: 'STORAGE_LIMIT_EXCEEDED', details: { scope: 'total' } } }, 403))
    await s.client.enqueue({ collection: 'conversations', id: 'c', data: 1, updated_at: 1 })
    const r = await s.client.sync()
    expect(r.status).toBe('storage-limit')
    expect(r.error?.details).toEqual({ scope: 'total' })
    expect(await s.client.outbox.size()).toBe(1)
  })
})

describe('pull and last-write-wins', () => {
  it('applies newer remote rows, skips older or equal, advances the cursor', async () => {
    const s = setup(url => json(emptyPull(9000, {
      workouts: [
        { id: 'a', data: 'remote', updated_at: 10, deleted: false },
        { id: 'b', data: 'remote', updated_at: 5, deleted: false },
        { id: 'c', data: 'remote', updated_at: 7, deleted: false },
      ],
      profile: { data: { u: 'lb' }, updated_at: 4 },
    })))
    s.rows.set('workouts:a', { id: 'a', data: 'local', updated_at: 8, deleted: false })
    s.rows.set('workouts:b', { id: 'b', data: 'local', updated_at: 5, deleted: false })
    s.singles.set('profile', { data: { u: 'kg' }, updated_at: 20 })
    const r = await s.client.sync()
    expect(r.pulled).toBe(2) // a (newer) and c (new)
    expect(r.skipped).toBe(2) // b tie, profile older
    expect(s.rows.get('workouts:a')!.data).toBe('remote')
    expect(s.rows.get('workouts:b')!.data).toBe('local')
    expect(s.singles.get('profile')!.data).toEqual({ u: 'kg' })
    expect(await s.client.getCursor()).toBe(9000)
  })

  it('applies tombstones and uses the cursor for since', async () => {
    const s = setup(() => json(emptyPull(2000, { plans: [{ id: 'p', data: null, updated_at: 9, deleted: true }] })))
    await s.client.sync()
    expect(s.rows.get('plans:p')!.deleted).toBe(true)
    await s.client.sync()
    expect(s.calls[1]!.url).toBe('https://api.test/sync/pull?since=2000')
  })

  it('does not advance the cursor when the pull fails', async () => {
    const s = setup(() => json({}, 500))
    await s.client.sync()
    expect(await s.client.getCursor()).toBe(0)
  })

  it('concurrent sync calls share one run', async () => {
    const s = setup(() => json(emptyPull()))
    await Promise.all([s.client.sync(), s.client.sync()])
    expect(s.calls).toHaveLength(1)
  })
})
