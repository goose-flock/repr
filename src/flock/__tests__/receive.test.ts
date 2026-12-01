// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { coachPlanOf, receiveFlockEvent } from '../receive'
import { DAY, MON, dayOf, runCompleted, world } from './world'
import type { RunResult } from '../../coach/types'

const runsOf = (w: Awaited<ReturnType<typeof world>>) => w.repos.kv.get<RunResult[]>('coach.runs', [])
const deps = (w: Awaited<ReturnType<typeof world>>) => ({ repos: w.repos, coach: w.coach })

describe('receiving runr.run.completed', () => {
  it('imports a Run session on the catalog Run exercise and reports it to the coach for a coach day', async () => {
    const w = await world()
    const planned = { ref: 'coach:2026-11-10', kind: 'easy' as const, zone: 2 as const, durationSec: 1800, paceRangeSecPerKm: [340, 370] as [number, number] }
    const r = await receiveFlockEvent(runCompleted('run-1', MON + DAY + 3_600_000, { planned, feel: 'too_hard' }), deps(w))
    expect(r).toMatchObject({ kind: 'imported', created: true, coach: true })
    if (r.kind !== 'imported') throw new Error('not imported')
    const stored = await w.repos.sessions.get(r.sessionId)
    expect([stored?.source, stored?.name, stored?.durationSec]).toEqual(['runr', 'Morning run', 1900])
    expect(await w.repos.sessions.list({ limit: 10 })).toHaveLength(1)
    const runs = await runsOf(w)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      distanceM: 5000, durationSec: 1800, avgPaceSecPerKm: 360, feel: 'too_hard', ref: 'coach:2026-11-10',
      origin: { source: 'runr', externalId: 'run-1' }, planned: { kind: 'easy', zone: 2, durationSec: 1800, paceSecPerKm: [340, 370] },
    })
  })

  it('works on a database where the catalog was never seeded (it makes one Run exercise)', async () => {
    const w = await world(false)
    expect(await receiveFlockEvent(runCompleted('run-1', MON), deps(w))).toMatchObject({ kind: 'imported', created: true })
    expect(await receiveFlockEvent(runCompleted('run-2', MON + DAY), deps(w))).toMatchObject({ kind: 'imported', created: true })
    const runExercises = (await w.repos.exercises.list({ search: 'Run' })).filter((e) => e.name === 'Run')
    expect(runExercises).toHaveLength(1)
  })

  it('never counts a run twice: the same report again changes nothing', async () => {
    const w = await world()
    const ev = runCompleted('run-1', MON + DAY, { planned: { ref: 'coach:2026-11-10', kind: 'easy', zone: 2, durationSec: 1800 } })
    await receiveFlockEvent(ev, deps(w))
    const again = await receiveFlockEvent(ev, deps(w))
    expect(again).toMatchObject({ kind: 'imported', created: false })
    expect(await w.repos.sessions.list({ limit: 10 })).toHaveLength(1)
    expect(await runsOf(w)).toHaveLength(1)
  })

  it('replaces a run logged by hand with "I ran it" for the same day', async () => {
    const w = await world()
    // Tuesday 10 Nov: "I ran it" (28 minutes, no distance), then runr's report for the same day arrives
    await w.coach.reportRun({ at: MON + DAY + 2 * 3_600_000, durationSec: 28 * 60 })
    expect(await runsOf(w)).toMatchObject([{ ref: 'coach:2026-11-10' }])
    await receiveFlockEvent(runCompleted('run-1', MON + DAY + 3_600_000, { planned: { ref: 'coach:2026-11-10', kind: 'easy', zone: 2, durationSec: 1800 } }), deps(w))
    const runs = await runsOf(w)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ origin: { source: 'runr' }, distanceM: 5000 })
  })

  it('keeps a hand-logged run on another day, and a hand-logged run of the same day when runr names no coach day', async () => {
    const w = await world()
    await w.coach.reportRun({ at: MON + 2 * DAY, durationSec: 1500 })
    await w.coach.reportRun({ at: MON + DAY, durationSec: 1500 })
    await receiveFlockEvent(runCompleted('run-1', MON + DAY + 3_600_000), deps(w))
    expect(await runsOf(w)).toHaveLength(2) // no planned ref: imported into History only, the coach is not told
    await receiveFlockEvent(runCompleted('run-2', MON + DAY + 7_200_000, { planned: { ref: 'coach:2026-11-10' } }), deps(w))
    const runs = await runsOf(w)
    expect(runs.map((r) => [r.ref, !!r.origin])).toEqual([['coach:2026-11-10', true], ['coach:2026-11-11', false]])
  })

  it('a run from runr makes today count as run, so Today shows it done and the slab goes', async () => {
    const w = await world()
    const d = await dayOf(w, 'run')
    w.at(d, 10 * 3_600_000)
    expect((await w.coach.today()).done).toBe(false)
    const date = new Date(w.now()).toISOString().slice(0, 10)
    await receiveFlockEvent(runCompleted('run-1', w.now() - 3_600_000, { planned: { ref: `coach:${date}`, kind: 'easy', zone: 2, durationSec: 1800 } }), deps(w))
    expect((await w.coach.today()).done).toBe(true)
  })

  it('drops an unknown program day instead of losing the run', async () => {
    const w = await world()
    const r = await receiveFlockEvent(runCompleted('run-1', MON, { programDayId: 'pd_gone' }), deps(w))
    expect(r).toMatchObject({ kind: 'imported', created: true })
  })

  it('validates: garbage, a wrong type and a broken event come back as invalid or ignored, nothing written', async () => {
    const w = await world()
    expect(await receiveFlockEvent('nope', deps(w))).toMatchObject({ kind: 'invalid' })
    expect(await receiveFlockEvent({ v: 1, type: 'x.y', id: 'a', source: 'x', issuedAt: 1 }, deps(w))).toEqual({ kind: 'ignored', reason: 'unknown-type' })
    const bad = runCompleted('run-1', MON)
    bad.run.distanceM = -1
    expect(await receiveFlockEvent(bad, deps(w))).toMatchObject({ kind: 'invalid' })
    const wrongSource = { ...runCompleted('run-2', MON), source: 'repr' }
    expect((await receiveFlockEvent(wrongSource, deps(w))).kind).toBe('invalid')
    expect(await w.repos.sessions.list({ limit: 10 })).toHaveLength(0)
    expect(await runsOf(w)).toHaveLength(0)
  })

  it('coachPlanOf only maps what the coach needs', () => {
    expect(coachPlanOf(undefined)).toBeUndefined()
    expect(coachPlanOf({ ref: 'coach:2026-11-10', description: 'Own target', distanceM: 8000 })).toBeUndefined()
    expect(coachPlanOf({ kind: 'intervals', zone: 4, durationSec: 1500, intervals: { reps: 5, workSec: 240, restSec: 120 } })).toEqual({
      kind: 'intervals', zone: 4, durationSec: 1500, intervals: { reps: 5, workSec: 240, restSec: 120 },
    })
  })
})
