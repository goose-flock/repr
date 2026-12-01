// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { bundledCatalog } from '../../../data/catalog/bundled'
import { loadCatalog } from '../../../data/catalog/loader'
import { seedExercises } from '../../../data/catalog/seed'
import { logDone, setup } from '../../../data/__tests__/helpers'
import { DEFAULT_DRAFT } from '../draft'
import { suggestSetup } from '../suggest'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 20, 12)

async function world() {
  const w = await setup()
  await seedExercises(w.repos.exercises, await loadCatalog({ bundled: bundledCatalog }))
  /** Log a finished session `daysAgo` days back: [exerciseId, sets][] */
  const log = async (daysAgo: number, exerciseId: string, sets: Record<string, number>[]) => logDone(w, exerciseId, sets, Math.round(NOW - daysAgo * DAY))
  return { ...w, log }
}

describe('suggestSetup', () => {
  it('without history: general fitness, nothing, 3 days, 45 minutes, beginner', async () => {
    const w = await world()
    const d = await suggestSetup(w.repos, NOW)
    expect(d).toEqual({ ...DEFAULT_DRAFT })
    expect(d).toMatchObject({ archetype: 'general', equipment: [], daysPerWeek: 3, minutes: 45, level: 'beginner', from: 'defaults' })
  })

  it('ignores sessions older than twelve weeks', async () => {
    const w = await world()
    await w.log(120, 'barbell-squat', [{ reps: 5, weightKg: 100 }])
    expect((await suggestSetup(w.repos, NOW)).from).toBe('defaults')
  })

  it('runs and bodyweight work: Hybrid, with the run it has done', async () => {
    const w = await world()
    for (const d of [3, 10, 17]) await w.log(d, 'pushups', [{ reps: 20 }, { reps: 18 }])
    await w.log(5, 'running-outdoor', [{ durationSec: 25 * 60, distanceM: 4500 }])
    await w.log(12, 'running-outdoor', [{ durationSec: 20 * 60, distanceM: 3600 }])
    const d = await suggestSetup(w.repos, NOW)
    expect(d.from).toBe('history')
    expect(d.archetype).toBe('hybrid')
    expect(d.equipment).toEqual([])
    expect(d.run.continuousMin).toBe(25)
    expect(d.run.weeklyMin).toBe(11)
  })

  it('barbell work: Strength, and the barbell and rack are ticked', async () => {
    const w = await world()
    for (const d of [2, 5, 9]) await w.log(d, 'barbell-squat', [{ reps: 5, weightKg: 100 }])
    const d = await suggestSetup(w.repos, NOW)
    expect(d.archetype).toBe('strength')
    expect(d.equipment).toEqual(expect.arrayContaining(['barbell']))
  })

  it('takes sessions a week and median minutes from the last four weeks', async () => {
    const w = await world()
    // 16 sessions in 28 days, each an hour (logDone finishes one hour after the start).
    for (let i = 0; i < 16; i++) await w.log(1 + i * 1.7, 'pushups', [{ reps: 10 }])
    const d = await suggestSetup(w.repos, NOW)
    expect(d.daysPerWeek).toBe(4)
    expect(d.minutes).toBe(60)
  })

  it('keeps the default days when there are fewer than four sessions in four weeks', async () => {
    const w = await world()
    await w.log(3, 'pushups', [{ reps: 10 }])
    await w.log(9, 'pushups', [{ reps: 10 }])
    expect((await suggestSetup(w.repos, NOW)).daysPerWeek).toBe(3)
  })

  it('levels from best sets where a pool move maps, and prefills those benchmarks', async () => {
    const w = await world()
    await w.log(4, 'pushups', [{ reps: 45 }])
    await w.log(6, 'pullups', [{ reps: 6 }])
    const d = await suggestSetup(w.repos, NOW)
    expect(d.benchmarks).toEqual({ pushUps: 45, pullUps: 6 })
    expect(d.level).toBe('advanced')
  })

  it('says intermediate when there is history but no move maps to a standard', async () => {
    const w = await world()
    await w.log(4, 'barbell-squat', [{ reps: 5, weightKg: 60 }])
    const d = await suggestSetup(w.repos, NOW)
    expect(d.level).toBe('intermediate')
    expect(d.benchmarks).toEqual({})
  })
})
