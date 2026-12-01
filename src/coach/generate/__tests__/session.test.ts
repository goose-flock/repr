// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { generateSession, type GenerateContext } from '../session'
import { estimateMinutes } from '../time'
import { isUsable, makeEnv } from '../select'
import type { CheckIn, CoachState, Performance, PlannedExercise } from '../../types'
import { ATHLETES, LADDERS_X, POOL, emptyState } from './fixtures'

const byId = new Map(POOL.map((m) => [m.id, m]))
const NOW = 1_800_000_000_000
const H = 3600 * 1000
const ctx = (extra: Partial<GenerateContext> = {}): GenerateContext => ({ pool: POOL, ladders: LADDERS_X, seed: 11, now: NOW, ...extra })
const check = (c: Partial<CheckIn> = {}): CheckIn => ({ at: NOW, scope: 'before', soreness: [], source: 'tap', ...c })
const work = (items: PlannedExercise[]) => items.filter((i) => i.role !== 'warmup')
const pats = (items: PlannedExercise[]) => work(items).map((i) => byId.get(i.moveId)!.pattern)
const totalSets = (items: PlannedExercise[]) => work(items).reduce((x, i) => x + i.sets, 0)

describe.each(ATHLETES)('guided session for $name', (a) => {
  const state = emptyState(a.assessment.level)
  it('is deterministic and marked generated', () => {
    const s1 = generateSession(a.goal, a.assessment, state, undefined, ctx())
    const s2 = generateSession(a.goal, a.assessment, state, undefined, ctx())
    expect(s1).toEqual(s2)
    expect(s1.source).toBe('generated')
    expect(s1.items.length).toBeGreaterThan(0)
  })
  it('uses only usable equipment and never exceeds any time budget', () => {
    const env = makeEnv(a.assessment, LADDERS_X)
    for (const minutes of [8, 12, 15, 20, 30, 45, 60, 90]) {
      const assess = { ...a.assessment, minutesPerSession: 90 }
      const s = generateSession(a.goal, assess, state, check({ timeAvailableMin: minutes }), ctx())
      expect(s.estMin, `${minutes} min`).toBeLessThanOrEqual(minutes)
      expect(s.estMin).toBe(estimateMinutes(s))
      expect(s.budgetMin).toBe(minutes)
      for (const i of s.items) expect(isUsable(byId.get(i.moveId)!, env, a.assessment.level)).toBe(true)
    }
  })
  it('does not pile up one side of the body', () => {
    const p = pats(generateSession(a.goal, a.assessment, state, undefined, ctx()).items)
    const lower = p.filter((x) => ['squat', 'hinge', 'lunge'].includes(x)).length
    expect(lower).toBeLessThanOrEqual(2)
  })
})

describe('guided session rules', () => {
  const a = ATHLETES[2]!                                    // barbell gym, 75 minutes
  const state = emptyState('intermediate')

  it('turns anything under 15 minutes into a short circuit', () => {
    const s = generateSession(a.goal, a.assessment, state, check({ timeAvailableMin: 10 }), ctx())
    expect(s.items.length).toBeGreaterThanOrEqual(2)
    expect(s.items.every((i) => i.group === 'circuit')).toBe(true)
    expect(s.items.some((i) => i.role === 'warmup')).toBe(false)
  })

  it('fits shorter time than planned and says so', () => {
    const s = generateSession(a.goal, a.assessment, state, check({ timeAvailableMin: 25 }), ctx())
    expect(s.explanation?.code).toBe('time_short')
    expect(s.explanation!.text.length).toBeLessThanOrEqual(140)
    expect(s.budgetMin).toBe(25)
  })

  it('goes one set lighter with a notch more in reserve at readiness 2', () => {
    const base = generateSession(a.goal, a.assessment, state, undefined, ctx())
    const low = generateSession(a.goal, a.assessment, state, check({ readiness: 2 }), ctx())
    expect(totalSets(low.items)).toBeLessThan(totalSets(base.items))
    expect(Math.min(...work(low.items).map((i) => i.rir))).toBeGreaterThan(Math.min(...work(base.items).map((i) => i.rir)))
    expect(low.explanation?.code).toBe('readiness_low')
    expect(low.explanation!.text).toMatch(/beat up/)
  })

  it('offers mobility instead of lifting at readiness 1', () => {
    const s = generateSession(a.goal, a.assessment, state, check({ readiness: 1 }), ctx())
    expect(s.items.length).toBeGreaterThanOrEqual(2)
    expect(s.items.every((i) => byId.get(i.moveId)!.pattern === 'mobility')).toBe(true)
    expect(s.estMin).toBeLessThanOrEqual(20)
    expect(s.explanation?.code).toBe('recovery')
  })

  it('still produces a session at readiness 1 when the pool has no mobility work', () => {
    const noMob = POOL.filter((m) => m.pattern !== 'mobility')
    const s = generateSession(a.goal, a.assessment, state, check({ readiness: 1 }), ctx({ pool: noMob }))
    expect(s.items.length).toBeGreaterThan(0)
  })

  it('skips patterns whose muscles are sore when it has alternatives', () => {
    const s = generateSession(a.goal, a.assessment, state, check({ soreness: ['chest', 'triceps'] }), ctx())
    expect(pats(s.items)).not.toContain('h_push')
    expect(s.explanation?.code).toBe('soreness')
  })

  it('picks the patterns furthest below this week\'s targets', () => {
    const done = { target: 10, done: 10 }
    const st = emptyState('intermediate', { chest: done, triceps: done, delts: done, quads: done, glutes: done, hamstrings: done, abs: done })
    const s = generateSession(a.goal, a.assessment, st, undefined, ctx())
    const mains = work(s.items).filter((i) => i.role === 'main').map((i) => byId.get(i.moveId)!.pattern)
    expect(mains).toContain('h_pull')
    expect(mains).toContain('v_pull')
  })

  it('avoids patterns trained hard in the last 48 hours', () => {
    const squat = byId.get('back-squat')!
    const hist: Performance[] = [{
      sessionId: 's1', at: NOW - 20 * H, moveId: squat.id,
      planned: { moveId: squat.id, role: 'main', sets: 3, rir: 2, restSec: 180 }, sets: [{ reps: 5, loadKg: 100 }],
    }]
    const s = generateSession(a.goal, a.assessment, state, undefined, ctx({ history: hist }))
    expect(pats(s.items)).not.toContain('squat')
    const old = generateSession(a.goal, a.assessment, state, undefined, ctx({ history: [{ ...hist[0]!, at: NOW - 80 * H }], seed: 11 }))
    expect(old.items.length).toBeGreaterThan(0)
  })

  it('uses the load and rep target the coach holds for a move', () => {
    const st: CoachState = emptyState('intermediate')
    for (const id of ['back-squat', 'bench-press', 'deadlift', 'overhead-press', 'barbell-row', 'lat-pulldown', 'leg-press', 'db-walking-lunge', 'hip-thrust']) {
      st.moves[id] = { moveId: id, loadKg: 77.5, reps: [4, 6], hitStreak: 0, missStreak: 0, topStreak: 0, painAt: [] }
    }
    const s = generateSession(a.goal, a.assessment, st, undefined, ctx())
    const loaded = work(s.items).filter((i) => st.moves[i.moveId])
    expect(loaded.length).toBeGreaterThan(0)
    for (const i of loaded) { expect(i.loadKg).toBe(77.5); expect(i.reps).toEqual([4, 6]) }
  })

  it('never picks a pain-flagged move or one that stresses an excluded area', () => {
    const st: CoachState = emptyState('intermediate')
    const clean = generateSession(a.goal, a.assessment, st, undefined, ctx())
    const flagged = work(clean.items)[0]!.moveId
    st.moves[flagged] = { moveId: flagged, reps: [5, 8], hitStreak: 0, missStreak: 0, topStreak: 0, painAt: [NOW - 24 * H], painAreas: ['shoulder'] }
    st.exclusions = [{ area: 'knee', until: NOW + 10 * 24 * H }]
    const s = generateSession(a.goal, a.assessment, st, undefined, ctx())
    expect(s.items.map((i) => i.moveId)).not.toContain(flagged)
    for (const i of s.items) expect(byId.get(i.moveId)!.stresses).not.toContain('knee')
    st.exclusions = [{ area: 'knee', until: NOW - 1 }]                                     // expired
    expect(generateSession(a.goal, a.assessment, st, undefined, ctx()).items.length).toBeGreaterThan(0)
  })

  it('continues from the rung the user is on', () => {
    const hybrid = ATHLETES[0]!
    const st = emptyState('intermediate')
    const hist: Performance[] = [{
      sessionId: 's1', at: NOW - 100 * H, moveId: 'ring-row',
      planned: { moveId: 'ring-row', role: 'accessory', sets: 3, rir: 2, restSec: 75 }, sets: [{ reps: 12 }],
    }]
    const seen = new Set<string>()
    for (let seed = 0; seed < 12; seed++) {
      for (const i of work(generateSession(hybrid.goal, hybrid.assessment, st, undefined, ctx({ history: hist, seed })).items)) seen.add(i.moveId)
    }
    expect(seen.has('ring-row')).toBe(true)
    expect(seen.has('inverted-row') || seen.has('archer-ring-row')).toBe(false)         // the ladder stays on the user's rung
  })

  it('opens with skill work for a skill goal when there is time', () => {
    const cal = ATHLETES[6]!
    const s = generateSession(cal.goal, cal.assessment, emptyState('intermediate'), undefined, ctx())
    expect(work(s.items)[0]!.role).toBe('skill')
    expect(work(s.items)[0]!.ladder?.id).toBe('pull-to-muscle-up')
    const short = generateSession(cal.goal, cal.assessment, emptyState('intermediate'), check({ timeAvailableMin: 20 }), ctx())
    expect(short.items.some((i) => i.role === 'skill')).toBe(false)
  })

  it('differs across seeds but not across calls', () => {
    const ids = new Set<string>()
    for (let seed = 0; seed < 10; seed++) ids.add(generateSession(a.goal, a.assessment, state, undefined, ctx({ seed })).items.map((i) => i.moveId).join())
    expect(ids.size).toBeGreaterThan(1)
  })

  it('works for a hybrid athlete with rings and no barbell', () => {
    const hybrid = ATHLETES[0]!
    const s = generateSession(hybrid.goal, hybrid.assessment, emptyState('intermediate'), check({ timeAvailableMin: 30 }), ctx())
    for (const i of s.items) expect(byId.get(i.moveId)!.equipment.every((e) => ['rings', 'pullup_bar', 'jump_rope', 'none'].includes(e))).toBe(true)
    expect(s.estMin).toBeLessThanOrEqual(30)
    expect(s.explanation!.text.length).toBeLessThanOrEqual(140)
  })
})

describe('guided session and the last 48 hours', () => {
  const a = ATHLETES[2]!
  const state = emptyState('intermediate')
  const hit = (moveId: string, hoursAgo: number): Performance => {
    const m = byId.get(moveId)!
    const planned: PlannedExercise = { moveId, role: 'main', sets: 3, reps: [3, 5], rir: 2, restSec: 120 }
    return { sessionId: `s-${moveId}`, at: NOW - hoursAgo * H, moveId, planned, sets: [{ reps: 5, ...(m.measure === 'load_reps' ? { loadKg: 60 } : {}) }] }
  }

  it('keeps patterns trained hard yesterday out, and brings one back only as light work when too few are left', () => {
    const history = [hit('back-squat', 20), hit('bench-press', 20), hit('deadlift', 20), hit('lat-pulldown', 20), hit('overhead-press', 20), hit('barbell-row', 20)]
    const s = generateSession(a.goal, a.assessment, state, undefined, ctx({ history }))
    const recent = new Set(['squat', 'hinge', 'h_push', 'v_pull', 'v_push', 'h_pull'])
    const main = work(s.items).filter((i) => i.role === 'main' || i.role === 'skill')
    for (const i of main) expect(recent.has(byId.get(i.moveId)!.pattern), `${i.moveId} is trained hard again within 48 h`).toBe(false)
    for (const i of work(s.items)) {
      const pat = byId.get(i.moveId)!.pattern
      if (recent.has(pat)) expect(i.role).toBe('accessory')
    }
  })

  it('does not put the skill back in front of a session the day after it was trained', () => {
    const skillGoal = { archetype: 'calisthenics' as const, skill: { ladderId: 'pull-to-muscle-up', stepKey: 'muscle-up' } }
    const cal = ATHLETES.find((x) => x.goal.skill)!
    const history = [hit('chest-to-bar-pull-up', 10)]
    const s = generateSession(cal.goal ?? skillGoal, cal.assessment, emptyState('intermediate'), undefined, ctx({ history }))
    expect(work(s.items).filter((i) => i.role === 'skill')).toHaveLength(0)
  })

  it('goes on from the range the athlete last trained a move at, not the role default', () => {
    const cal = ATHLETES.find((x) => x.goal.skill)!
    const last: Performance = { sessionId: 'x', at: NOW - 100 * H, moveId: 'pull-up', planned: { moveId: 'pull-up', role: 'main', sets: 3, reps: [5, 7], rir: 2, restSec: 120 }, sets: [{ reps: 7 }] }
    const s = generateSession(cal.goal, cal.assessment, emptyState('intermediate'), undefined, ctx({ history: [last] }))
    const pu = s.items.find((i) => i.moveId === 'pull-up' && i.role !== 'warmup')
    expect(pu?.reps).toEqual([5, 7])
  })
})
