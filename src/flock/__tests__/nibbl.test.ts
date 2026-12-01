// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { validateSessionFinished, type SessionFinishedEvent } from '@goose/flock-events'
import { KV_NIBBL_SENT, NIBBL_WINDOW_MS, syncSessionsToNibbl, type NibblLink } from '../nibbl'
import { world, type World } from './world'

const NOW = Date.UTC(2026, 11, 1, 12)
const DAY = 86_400_000

function fakeLink(o: { installed?: boolean; results?: ('delivered' | 'not_installed' | 'rejected')[] } = {}) {
  const sent: SessionFinishedEvent[] = []
  let installedCalls = 0
  const results = [...(o.results ?? [])]
  const link: NibblLink = {
    installed: async () => { installedCalls++; return o.installed ?? true },
    send: async (json) => {
      const r = results.shift() ?? 'delivered'
      if (r === 'delivered') sent.push(JSON.parse(json))
      return r
    },
  }
  return { link, sent, installedCalls: () => installedCalls }
}

async function exerciseId(w: World): Promise<string> {
  return (await w.repos.exercises.createCustom({ name: 'Bench', category: 'strength', measurementType: 'weight_and_reps' })).id
}
const deps = (w: World, link: NibblLink) => ({ repos: w.repos, link, kv: w.repos.localKv, tzOffsetMin: 0 })

/** A session finished `agoMs` before NOW, with one completed set. */
async function finished(w: World, ex: string, agoMs: number, kg = 60) {
  const startedAt = NOW - agoMs - 3_600_000
  const s = await w.repos.sessions.start({ name: 'T', startedAt })
  const sx = await w.repos.sessions.addExercise(s.id, ex, { sets: 0 })
  await w.repos.sessions.completeSet(await w.repos.sessions.addSet(sx), { reps: 5, weightKg: kg })
  return w.repos.sessions.finish(s.id, { completedAt: startedAt + 3_600_000 })
}

describe('syncSessionsToNibbl', () => {
  it('sends the sessions finished in the last 3 days, oldest first, and nothing older', async () => {
    const w = await world()
    const ex = await exerciseId(w)
    const old = await finished(w, ex, 4 * DAY)
    const a = await finished(w, ex, 2 * DAY)
    const b = await finished(w, ex, 1 * DAY)
    const l = fakeLink()
    expect(await syncSessionsToNibbl(deps(w, l.link), NOW)).toEqual({ sent: 2, waiting: 0 })
    expect(l.sent.map((e) => e.sessionId)).toEqual([a.id, b.id])
    expect(l.sent.every((e) => validateSessionFinished(e).ok)).toBe(true)
    expect(l.sent.some((e) => e.sessionId === old.id)).toBe(false)
  })

  it('does not send an unchanged session again', async () => {
    const w = await world()
    const ex = await exerciseId(w)
    await finished(w, ex, DAY)
    const l = fakeLink()
    await syncSessionsToNibbl(deps(w, l.link), NOW)
    expect(await syncSessionsToNibbl(deps(w, l.link), NOW + 1000)).toEqual({ sent: 0, waiting: 0 })
    expect(l.sent).toHaveLength(1)
  })

  it('sends an edited session again, with the same sessionId and a new id', async () => {
    const w = await world()
    const ex = await exerciseId(w)
    const s = await finished(w, ex, DAY)
    const l = fakeLink()
    await syncSessionsToNibbl(deps(w, l.link), NOW)
    const full = (await w.repos.sessions.get(s.id))!
    const setId = full.exercises[0]!.sets[0]!.id
    await w.repos.sessions.updateSet(setId, { weightKg: 65 })
    expect(await syncSessionsToNibbl(deps(w, l.link), NOW + 1000)).toEqual({ sent: 1, waiting: 0 })
    expect(l.sent).toHaveLength(2)
    expect(l.sent[1]!.sessionId).toBe(l.sent[0]!.sessionId)
    expect(l.sent[1]!.id).not.toBe(l.sent[0]!.id)
  })

  it('when Nibbl is not installed nothing is sent and nothing is stored', async () => {
    const w = await world()
    const ex = await exerciseId(w)
    await finished(w, ex, DAY)
    const l = fakeLink({ installed: false })
    expect(await syncSessionsToNibbl(deps(w, l.link), NOW)).toEqual({ sent: 0, waiting: 0 })
    expect(l.sent).toHaveLength(0)
    expect(await w.repos.localKv.get(KV_NIBBL_SENT, null)).toBeNull()
  })

  it('a rejected send stops the pass; the rest wait and the failed one is not marked sent', async () => {
    const w = await world()
    const ex = await exerciseId(w)
    const a = await finished(w, ex, 2 * DAY)
    const b = await finished(w, ex, 1 * DAY, 62)
    const l = fakeLink({ results: ['rejected'] })
    expect(await syncSessionsToNibbl(deps(w, l.link), NOW)).toEqual({ sent: 0, waiting: 2 })
    expect(l.sent).toHaveLength(0)
    expect(await w.repos.localKv.get(KV_NIBBL_SENT, {})).toEqual({})
    // next time both go, a first
    expect(await syncSessionsToNibbl(deps(w, l.link), NOW + 1000)).toEqual({ sent: 2, waiting: 0 })
    expect(l.sent.map((e) => e.sessionId)).toEqual([a.id, b.id])
  })

  it('keeps what was delivered when a later send fails', async () => {
    const w = await world()
    const ex = await exerciseId(w)
    await finished(w, ex, 2 * DAY)
    await finished(w, ex, 1 * DAY, 62)
    const l = fakeLink({ results: ['delivered', 'not_installed'] })
    expect(await syncSessionsToNibbl(deps(w, l.link), NOW)).toEqual({ sent: 1, waiting: 1 })
    expect(Object.keys(await w.repos.localKv.get(KV_NIBBL_SENT, {}))).toHaveLength(1)
  })

  it('prunes the sent map to sessions still in the window', async () => {
    const w = await world()
    const ex = await exerciseId(w)
    const s = await finished(w, ex, DAY)
    await w.repos.localKv.set(KV_NIBBL_SENT, { gone_session: 'abc', [s.id]: 'stale' })
    const l = fakeLink()
    await syncSessionsToNibbl(deps(w, l.link), NOW)
    const map = await w.repos.localKv.get<Record<string, string>>(KV_NIBBL_SENT, {})
    expect(Object.keys(map)).toEqual([s.id])
    expect(map[s.id]).not.toBe('stale') // the stale fingerprint differs, so it was sent again
    // later, with the session out of the window, the map empties
    await syncSessionsToNibbl(deps(w, l.link), NOW + NIBBL_WINDOW_MS + 2 * DAY)
    expect(await w.repos.localKv.get(KV_NIBBL_SENT, null)).toEqual({})
  })

  it('the sent marker lives in the local kv, not in the synced setting table', async () => {
    const w = await world()
    const ex = await exerciseId(w)
    await finished(w, ex, DAY)
    await syncSessionsToNibbl(deps(w, fakeLink().link), NOW)
    expect(Object.keys(await w.repos.localKv.get(KV_NIBBL_SENT, {}))).toHaveLength(1)
    expect(await w.repos.kv.get(KV_NIBBL_SENT, null)).toBeNull()
  })

  it('two overlapping runs send a session once', async () => {
    const w = await world()
    const ex = await exerciseId(w)
    await finished(w, ex, DAY)
    const l = fakeLink()
    await Promise.all([syncSessionsToNibbl(deps(w, l.link), NOW), syncSessionsToNibbl(deps(w, l.link), NOW)])
    expect(l.sent).toHaveLength(1)
  })
})
