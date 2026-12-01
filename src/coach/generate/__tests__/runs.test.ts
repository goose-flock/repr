// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { planBlockRuns, runSubstitute } from '../runs'
import type { Assessment } from '../../types'
import { createProgram } from '../program'
import { ATHLETES, LADDERS_X, POOL } from './fixtures'

const base: Assessment = {
  level: 'intermediate', equipment: ['dumbbells'], daysPerWeek: 4, minutesPerSession: 45, limits: [], benchmarks: [],
  run: { continuousMin: 25, weeklyMin: 75, easyPaceSecPerKm: 350 },
}
const plan = (a: Assessment, kinds: ('easy' | 'quality' | 'long')[], level = a.level) =>
  planBlockRuns({ kinds, downgraded: kinds.map(() => false), archetype: 'hybrid', level, assessment: a })
const hardSec = (r: { kind: string; intervals?: { reps: number; workSec: number } }) =>
  (r.kind === 'tempo' || r.kind === 'intervals') && r.intervals ? r.intervals.reps * r.intervals.workSec : 0

describe('run plans', () => {
  it('caps a single run near what the athlete runs in one go, growing 10% a loading week', () => {
    const w = plan(base, ['easy', 'quality'])
    for (const [i, week] of w.slice(0, 3).entries()) {
      for (const r of week) expect(r.durationSec, `week ${i}`).toBeLessThanOrEqual(25 * 60 * 1.1 * 1.1 ** i + 30)
    }
    const runner = plan({ ...base, run: { continuousMin: 40, weeklyMin: 130, easyPaceSecPerKm: 330 } }, ['easy', 'quality', 'long'], 'intermediate')
    for (const r of runner[0]!) expect(r.durationSec).toBeLessThanOrEqual(44 * 60)
  })

  it('keeps the hard part of the week near a fifth of its minutes and the quality run a cruise-interval run', () => {
    for (const [weekly, cont] of [[36, 20], [75, 25], [130, 40], [180, 45]] as const) {
      const a = { ...base, run: { continuousMin: cont, weeklyMin: weekly, easyPaceSecPerKm: 340 } }
      const w = plan(a, ['easy', 'quality'])
      for (const week of w.slice(0, 3)) {
        const total = week.reduce((x, r) => x + r.durationSec, 0)
        const hard = week.reduce((x, r) => x + hardSec(r), 0)
        expect(hard, `${weekly} min base`).toBeLessThanOrEqual(0.2 * total + 30)
        for (const r of week) if (r.kind === 'tempo') {
          expect(r.intervals, 'tempo is cruise intervals, not a continuous block').toBeDefined()
          expect(r.intervals!.workSec).toBeLessThanOrEqual(480)
        }
      }
    }
  })

  it('has no hard run for a beginner who can already run continuously', () => {
    const a: Assessment = { ...base, level: 'beginner', run: { continuousMin: 10, weeklyMin: 30, easyPaceSecPerKm: 400 } }
    for (const week of plan(a, ['easy', 'quality'])) for (const r of week) expect(['easy']).toContain(r.kind)
  })

  it('makes the long run at least as long as an easy one', () => {
    const a: Assessment = { ...base, run: { continuousMin: 40, weeklyMin: 130, easyPaceSecPerKm: 330 } }
    for (const week of plan(a, ['easy', 'quality', 'long']).slice(0, 3)) {
      const long = week.find((r) => r.kind === 'long')!
      const easy = week.find((r) => r.kind === 'easy')!
      expect(long.durationSec).toBeGreaterThanOrEqual(easy.durationSec)
    }
  })

  it('swaps running for the bike, the rower or a walk when the knee or ankle is on the avoid list', () => {
    const knee = { area: 'knee' as const, severity: 'avoid' as const, note: 'patellar tendon' }
    expect(runSubstitute({ ...base, limits: [knee] })).toBe('walk')
    expect(runSubstitute({ ...base, limits: [knee], equipment: ['bike'] })).toBe('bike')
    expect(runSubstitute({ ...base, limits: [{ ...knee, area: 'ankle' }], equipment: ['rower'] })).toBe('rower')
    expect(runSubstitute({ ...base, limits: [{ ...knee, severity: 'careful' }] })).toBeUndefined()
    const w = plan({ ...base, limits: [knee] }, ['easy', 'quality'])
    for (const week of w) for (const r of week) {
      expect(r.modality).toBe('walk')
      expect(r.kind).toBe('easy')
      expect(r.paceSecPerKm).toBeUndefined()
    }
  })

  it('allows only easy runs with a careful knee', () => {
    const a = { ...base, limits: [{ area: 'knee' as const, severity: 'careful' as const }] }
    for (const week of plan(a, ['easy', 'quality', 'long'])) for (const r of week) {
      expect(r.kind).toBe('easy')
      expect(r.modality).toBeUndefined()
    }
  })

  it('shows up in the program for the athlete with an avoid knee, with a sentence that says so', () => {
    const a = ATHLETES.find((x) => x.name.includes('avoid-knee'))!
    const p = createProgram({ goal: a.goal, assessment: a.assessment, history: [], pool: POOL, ladders: LADDERS_X, seed: 1 })
    const runs = p.blocks[0]!.weeks.flatMap((w) => w.days.filter((d) => d.type === 'run'))
    expect(runs.length).toBeGreaterThan(0)
    for (const d of runs) {
      expect(d.run!.modality).toBeDefined()
      expect(d.explanation!.code).toBe('run_swapped')
      expect(d.explanation!.text.length).toBeLessThanOrEqual(140)
    }
  })
})
