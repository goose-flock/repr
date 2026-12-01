// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { applyRemote, changedSince } from '../repo/base'
import { DEFAULT_SETTINGS } from '../repo/profile'
import { setup } from './helpers'

describe('check-in repo', () => {
  it('stores session and exercise check-ins with soreness and readiness', async () => {
    const r = await setup()
    const e = (await r.repos.exercises.createCustom({ name: 'E' })).id
    const s = await r.repos.sessions.start({})
    const sx = await r.repos.sessions.addExercise(s.id, e)
    await r.repos.checkIns.add({ scope: 'before', readiness: 2, soreness: ['quads'], timeAvailableMin: 30 })
    await r.repos.checkIns.add({ scope: 'exercise', sessionId: s.id, sessionExerciseId: sx, feel: 'too_easy' })
    await r.repos.checkIns.add({ scope: 'session', sessionId: s.id, feel: 'pain', painArea: 'left knee', notes: 'sharp on the way down' })
    expect((await r.repos.checkIns.list({ sessionId: s.id })).map((c) => c.scope).sort()).toEqual(['exercise', 'session'])
    expect(await r.repos.checkIns.latest()).toMatchObject({ scope: 'session', feel: 'pain', painArea: 'left knee' })
    expect(await r.repos.checkIns.latest('before')).toMatchObject({ readiness: 2, soreness: ['quads'], timeAvailableMin: 30 })
    await expect(r.repos.checkIns.add({ scope: 'before', readiness: 9 })).rejects.toThrow('1..5')
  })
})

describe('profile, goals, settings', () => {
  it('profile merges patches and starts empty', async () => {
    const r = await setup()
    expect(await r.repos.profile.getProfile()).toMatchObject({ onboarded: false, equipment: [] })
    await r.repos.profile.saveProfile({ name: 'Chris', level: 'intermediate', equipment: ['barbell', 'rings'], daysPerWeek: 4, body: { weightKg: 82 } })
    const p = await r.repos.profile.saveProfile({ onboarded: true, body: { heightCm: 180 } })
    expect(p).toMatchObject({ name: 'Chris', daysPerWeek: 4, onboarded: true, equipment: ['barbell', 'rings'], body: { weightKg: 82, heightCm: 180 } })
  })

  it('goals keep an order and a primary', async () => {
    const r = await setup()
    const a = await r.repos.profile.addGoal({ archetype: 'hybrid-athlete' })
    const b = await r.repos.profile.addGoal({ archetype: 'strength' })
    expect((await r.repos.profile.primaryGoal())!.id).toBe(a.id)
    await r.repos.profile.setPrimaryGoal(b.id)
    expect((await r.repos.profile.getGoals()).map((g) => g.archetype)).toEqual(['strength', 'hybrid-athlete'])
    await r.repos.profile.removeGoal(b.id)
    expect((await r.repos.profile.primaryGoal())!.archetype).toBe('hybrid-athlete')
  })

  it('settings default and override', async () => {
    const r = await setup()
    expect(await r.repos.profile.getSettings()).toEqual(DEFAULT_SETTINGS)
    await r.repos.profile.setSetting('weightUnit', 'lb')
    await r.repos.profile.setSetting('defaultRestSec', 120)
    expect(await r.repos.profile.getSettings()).toMatchObject({ weightUnit: 'lb', defaultRestSec: 120, keepAwake: true })
    await expect(r.repos.profile.setSetting('nope' as never, 1 as never)).rejects.toThrow('Unknown setting')
  })
})

describe('sync helpers', () => {
  it('changedSince returns rows including soft-deleted; applyRemote is last-writer-wins', async () => {
    const a = await setup()
    const e = await a.repos.exercises.createCustom({ name: 'Sync me' })
    const cursor = a.now()
    await a.repos.exercises.remove(e.id)
    const changes = await changedSince({ db: a.db, now: a.now }, cursor, ['exercise'])
    expect(changes.exercise).toHaveLength(1)
    expect(changes.exercise[0]).toMatchObject({ id: e.id, deleted: 1 })

    const b = await setup(1_800_000_000_000)
    const ctx = { db: b.db, now: b.now }
    const all = await changedSince({ db: a.db, now: a.now }, 0, ['exercise'])
    expect(await applyRemote(ctx, 'exercise', all.exercise)).toBe(1)
    expect(await applyRemote(ctx, 'exercise', all.exercise)).toBe(0) // same updated_at: not newer
    expect(await b.repos.exercises.get(e.id)).toBeNull() // arrived deleted
  })
})
