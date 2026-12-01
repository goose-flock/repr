// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { createMemoryStore, createStubTokenProvider, SyncClient } from '../sync/client'
import { collectChanges, createRepoSyncStore, syncRepos } from '../sync/repoStore'
import { toPushPayload } from '../sync/queue'
import { ROW_COLLECTIONS, SINGLETON_COLLECTIONS } from '../sync/types'
import { bundledCatalog } from '../catalog/bundled'
import { loadCatalog } from '../catalog/loader'
import { seedExercises } from '../catalog/seed'
import { openMemoryDb } from '../testDb'
import { createRepos } from '../repo'
import { logDone } from './helpers'

/** A repr-api stand-in: per-collection rows, strict newer-wins, pull filtered by updated_at. */
function fakeServer() {
  const rows = new Map<string, { id: string; data: unknown; updated_at: number; deleted: boolean }>()
  const singles = new Map<string, { data: unknown; updated_at: number }>()
  const fetch = async (url: string, init?: RequestInit) => {
    const json = (b: unknown) => new Response(JSON.stringify(b))
    if (url.includes('/sync/push')) {
      const p = JSON.parse(init!.body as string) as Record<string, unknown>
      for (const [c, v] of Object.entries(p)) {
        if ((ROW_COLLECTIONS as readonly string[]).includes(c)) {
          for (const r of v as { id: string; data: unknown; updated_at: number; deleted?: boolean }[]) {
            const k = `${c}|${r.id}`
            const cur = rows.get(k)
            if (!cur || r.updated_at > cur.updated_at) rows.set(k, { id: r.id, data: r.data, updated_at: r.updated_at, deleted: !!r.deleted })
          }
        } else {
          const s = v as { data: unknown; updated_at: number }
          const cur = singles.get(c)
          if (!cur || s.updated_at > cur.updated_at) singles.set(c, s)
        }
      }
      return json({ ok: true })
    }
    const since = Number(new URL(url).searchParams.get('since'))
    const out: Record<string, unknown> = { pulledAt: 1 }
    for (const c of ROW_COLLECTIONS) out[c] = [...rows.entries()].filter(([k, r]) => k.startsWith(`${c}|`) && r.updated_at > since).map(([, r]) => r)
    for (const c of SINGLETON_COLLECTIONS) out[c] = singles.get(c) ?? null
    return json(out)
  }
  return { fetch, rows, singles }
}

async function device(server: ReturnType<typeof fakeServer>, start: number) {
  const db = await openMemoryDb()
  let t = start
  const now = () => (t += 1)
  const repos = createRepos(db, { now })
  const store = createMemoryStore()
  const local = createRepoSyncStore(db)
  const client = new SyncClient({
    baseUrl: 'https://api.test', tokens: createStubTokenProvider('tok'), store: createMemoryStore(), local,
    fetch: server.fetch, now: () => t, pullOverlapMs: 0,
  })
  return { db, repos, store, local, client, sync: () => syncRepos({ db, client, store, local }) }
}

describe('sync client serialises repository rows', () => {
  it('collects session, template, custom exercise and profile rows into the right collections', async () => {
    const server = fakeServer()
    const d = await device(server, 1_700_000_000_000)
    await d.repos.exercises.createCustom({ name: 'Zercher Squat' })
    await d.repos.profile.saveProfile({ name: 'Ana', onboarded: true })
    await d.repos.profile.setSetting('weightUnit', 'lb')
    const { changes } = await collectChanges(d.db, 0)
    const cols = new Set(changes.map((c) => c.collection))
    expect(cols).toEqual(new Set(['customExercises', 'profile', 'appSettings']))
    const payload = toPushPayload(changes.map((c) => ({ key: '', ...c })) as never)
    expect(payload.customExercises?.[0]?.id).toMatch(/^exercise:/)
  })

  it('does not sync the shipped catalog', async () => {
    const server = fakeServer()
    const d = await device(server, 1_700_000_000_000)
    await seedExercises(d.repos.exercises, await loadCatalog({ bundled: bundledCatalog }))
    expect((await collectChanges(d.db, 0)).changes).toEqual([])
  })

  it('round-trips a finished session, a custom exercise, profile and settings between two devices', async () => {
    const server = fakeServer()
    const a = await device(server, 1_700_000_000_000)
    const b = await device(server, 1_700_000_100_000)
    const ex = await a.repos.exercises.createCustom({ name: 'Zercher Squat' })
    const done = await logDone(
      { repos: a.repos } as never, ex.id, [{ weightKg: 80, reps: 5 }, { weightKg: 85, reps: 5 }], 1_700_000_000_000,
    )
    await a.repos.profile.saveProfile({ name: 'Ana', onboarded: true })
    await a.repos.profile.setSetting('weightUnit', 'lb')
    const ra = await a.sync()
    expect(ra.status).toBe('idle')
    expect(ra.pushed).toBeGreaterThan(5)

    const rb = await b.sync()
    expect(rb.status).toBe('idle')
    expect(rb.pulled).toBeGreaterThan(5)
    expect(b.local.rejected).toBe(0)
    expect((await b.repos.exercises.get(ex.id))?.name).toBe('Zercher Squat')
    const got = await b.repos.sessions.get(done.id)
    expect(got?.exercises[0]?.sets.map((s) => s.weightKg)).toEqual([80, 85])
    expect(got?.prs.length).toBe(done.prs.length)
    expect((await b.repos.profile.getProfile()).name).toBe('Ana')
    expect((await b.repos.profile.getSettings()).weightUnit).toBe('lb')
  })

  it('carries deletions as tombstones and keeps the newer edit', async () => {
    const server = fakeServer()
    const a = await device(server, 1_700_000_000_000)
    const b = await device(server, 1_700_000_100_000)
    const ex = await a.repos.exercises.createCustom({ name: 'Zercher Squat' })
    await a.sync()
    await b.sync()
    await b.repos.exercises.remove(ex.id) // newer clock on b
    await b.sync()
    await a.sync()
    expect(await a.repos.exercises.get(ex.id)).toBeNull()
    // second sync with nothing new pushes nothing
    expect((await a.sync()).pushed).toBe(0)
  })

  it('applies pulled rows whose parents arrive in a later collection', async () => {
    const server = fakeServer()
    const a = await device(server, 1_700_000_000_000)
    const b = await device(server, 1_700_000_100_000)
    const ex = await a.repos.exercises.createCustom({ name: 'Zercher Squat' })
    const done = await logDone({ repos: a.repos } as never, ex.id, [{ weightKg: 80, reps: 5 }], 1_700_000_000_000)
    await a.sync()
    await b.sync() // workouts are applied before customExercises: needs FK checks off during apply
    expect(await b.repos.sessions.get(done.id)).not.toBeNull()
    expect((await b.db.get<{ n: number }>('PRAGMA foreign_keys'))).toEqual({ foreign_keys: 1 })
  })

  it('rejects malformed or hostile remote rows without breaking the pull', async () => {
    const server = fakeServer()
    const b = await device(server, 1_700_000_100_000)
    const good = { v: 2, table: 'exercise', row: { id: 'x1', name: 'Ok', normalized_name: 'ok', source: 'custom', updated_at: 5, deleted: 0 } }
    const evil = { v: 2, table: 'exercise', row: { id: 'x2', 'name) VALUES (1); DROP TABLE exercise; --': 'x', updated_at: 6 } }
    server.rows.set('customExercises|exercise:x1', { id: 'exercise:x1', data: good, updated_at: 5, deleted: false })
    server.rows.set('customExercises|exercise:x2', { id: 'exercise:x2', data: evil, updated_at: 6, deleted: false })
    server.rows.set('customExercises|bad', { id: 'bad', data: { v: 2, table: 'sqlite_master', row: {} }, updated_at: 7, deleted: false })
    server.rows.set('plans|exercise:x3', { id: 'exercise:x3', data: good, updated_at: 8, deleted: false }) // wrong collection
    const r = await b.sync()
    expect(r.status).toBe('idle')
    expect((await b.repos.exercises.get('x1'))?.name).toBe('Ok')
    expect(await b.repos.exercises.get('x2')).toBeNull()
    expect(b.local.rejected).toBeGreaterThanOrEqual(3)
    expect((await b.db.get<{ n: number }>('SELECT COUNT(*) n FROM exercise'))?.n).toBe(1)
  })
})
