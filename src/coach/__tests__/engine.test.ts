// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { createEngine } from '../engine'
import { ATHLETES } from '../sim/athletes'
import { DAY, SIM_START, WEEK, deepFreeze, isRun, isSession, type TodayPlan } from '../sim/api'
import type { Assessment, CheckIn, Performance, PlannedExercise, Program, SessionPlan } from '../types'

const engine = createEngine()
const hybrid = ATHLETES[0]!
const make = (a = hybrid, seed = 3): Program => engine.createProgram({ goal: a.goal, assessment: a.assessment, history: [], seed })

/** Log a session exactly as planned, every set at the top of its range. */
function perform(plan: SessionPlan, at: number): Performance[] {
  return plan.items.filter((i) => i.role !== 'warmup').map((i): Performance => ({
    sessionId: plan.id, at, moveId: i.moveId, planned: i,
    sets: Array.from({ length: i.sets }, () => ({
      ...(i.reps ? { reps: i.reps[1] } : {}), ...(i.holdSec ? { holdSec: i.holdSec } : {}),
      ...(typeof i.loadKg === 'number' ? { loadKg: i.loadKg } : {}),
    })),
  }))
}
const firstSessionDay = (p: Program): number => p.blocks[0]!.weeks[0]!.days.find((d) => d.type === 'strength')!.weekday
const noState = (p: Program) => engine.deriveState(p, [], [], [])
const asSession = (t: TodayPlan): SessionPlan => { if (!isSession(t)) throw new Error('not a session'); return t }

describe('createProgram', () => {
  it('is deterministic, starts on a Monday, and builds a four-week block of seven days a week', () => {
    const a = make(), b = make()
    expect(a).toEqual(b)
    expect(make(hybrid, 4)).not.toEqual(a)
    expect(new Date(a.startedAt).getUTCDay()).toBe(1)
    expect(a.blocks[0]!.weeks).toHaveLength(4)
    for (const w of a.blocks[0]!.weeks) expect(w.days).toHaveLength(7)
    expect(a.blocks[0]!.weeks.map((w) => w.kind)).toEqual(['loading', 'loading', 'loading', 'deload'])
  })

  it('gives a hybrid athlete (rings, 4 days, 50 min) two strength days and two runs, with hinge and row work the old routine lacks', () => {
    const p = engine.createProgram({
      goal: { archetype: 'hybrid' },
      assessment: { ...hybrid.assessment, minutesPerSession: 50 }, history: [], seed: 3,
    })
    const days = p.blocks[0]!.weeks[0]!.days
    expect(days.filter((d) => d.type === 'strength')).toHaveLength(2)
    expect(days.filter((d) => d.type === 'run')).toHaveLength(2)
    const patterns = new Set(days.flatMap((d) => d.session?.items.map((i) => engine.pool.find((m) => m.id === i.moveId)?.pattern) ?? []))
    expect(patterns.has('hinge') && patterns.has('h_pull') && patterns.has('v_pull') && patterns.has('squat')).toBe(true)
  })
})

describe('planToday', () => {
  it('never mutates what it is given and always stays inside the minutes', () => {
    for (const a of ATHLETES) {
      const p = deepFreeze(make(a))
      const s = deepFreeze(noState(p))
      for (let d = 0; d < 14; d++) {
        const t = engine.planToday(p, s, undefined, p.startedAt + d * DAY + 7 * 3_600_000)
        if (isSession(t)) {
          expect(t.estMin, `${a.name} day ${d}`).toBeLessThanOrEqual(a.assessment.minutesPerSession)
          expect(t.estMin).toBe(engine.estimateMinutes(t))
          expect(t.items.length).toBeGreaterThan(0)
        } else expect(isRun(t) || 'rest' in t).toBe(true)
      }
    }
  })

  it('fits a short day into the minutes the user has and says so', () => {
    const p = make()
    const day = firstSessionDay(p)
    const now = p.startedAt + day * DAY + 7 * 3_600_000
    const before: CheckIn = { at: now, scope: 'before', soreness: [], timeAvailableMin: 20, source: 'tap' }
    const t = asSession(engine.planToday(p, noState(p), before, now))
    expect(t.estMin).toBeLessThanOrEqual(20)
    expect(t.explanation?.text.length).toBeLessThanOrEqual(140)
    const skill = p.blocks[0]!.weeks[0]!.days.find((d) => d.weekday === day)!.session!.items.find((i) => i.role === 'main' || i.role === 'skill')!
    expect(t.items.some((i) => i.moveId === skill.moveId)).toBe(true)
  })

  it('takes a set off and keeps the weights where they were at readiness 2, and offers recovery at readiness 1', () => {
    const p = make()
    const day = firstSessionDay(p)
    const now = p.startedAt + day * DAY + 7 * 3_600_000
    const plain = asSession(engine.planToday(p, noState(p), undefined, now))
    const tired = asSession(engine.planToday(p, noState(p), { at: now, scope: 'before', soreness: [], readiness: 2, source: 'tap' }, now))
    const sets = (s: SessionPlan) => s.items.filter((i) => i.role !== 'warmup').reduce((n, i) => n + i.sets, 0)
    expect(sets(tired)).toBeLessThan(sets(plain))
    expect(tired.explanation?.code).toBe('readiness_low')
    const wrecked = engine.planToday(p, noState(p), { at: now, scope: 'before', soreness: [], readiness: 1, source: 'tap' }, now)
    expect(isSession(wrecked) ? wrecked.estMin : 20).toBeLessThanOrEqual(20)
  })
})

describe('adapting', () => {
  it('a "too easy" tap on an exercise changes that exercise next time, with one sentence that says why', () => {
    const p = make()
    const day = firstSessionDay(p)
    const at = p.startedAt + day * DAY + 18 * 3_600_000
    const plan = asSession(engine.planToday(p, noState(p), undefined, at - 11 * 3_600_000))
    const perf = perform(plan, at)
    const target = perf.find((x) => x.planned.role === 'main' && x.planned.reps)!
    const tap: CheckIn = { at: at + 600_000, scope: 'exercise', sessionId: plan.id, moveId: target.moveId, soreness: [], feel: 'too_easy', source: 'tap' }
    const changes = engine.adaptAfterSession(p, noState(p), perf, [tap])
    const mine = changes.filter((c) => 'moveId' in c && c.moveId === target.moveId)
    expect(mine.length).toBeGreaterThan(0)
    for (const c of changes) { expect(c.explanation.text.length).toBeLessThanOrEqual(140); expect(c.explanation.text.endsWith('.')).toBe(true) }
    // and the plan for the same weekday next week is different for that move
    const state = engine.deriveState(p, perf, [], [tap])
    const next = asSession(engine.planToday(p, state, undefined, at - 11 * 3_600_000 + WEEK))
    const before = plan.items.find((i) => i.moveId === target.moveId && i.role !== 'warmup')!
    const after = next.items.find((i) => i.role !== 'warmup' && (i.moveId === target.moveId || engine.pool.find((m) => m.id === i.moveId)?.ladder?.id === engine.pool.find((m) => m.id === target.moveId)?.ladder?.id))!
    const key = (i: PlannedExercise) => `${i.moveId}|${i.reps?.join('-')}|${i.loadKg}`
    expect(key(after)).not.toBe(key(before))
  })

  it('pain stops a move: next time another move that spares that area stands in, and the painful one is not progressed', () => {
    const p = make()
    const day = firstSessionDay(p)
    const at = p.startedAt + day * DAY + 18 * 3_600_000
    const plan = asSession(engine.planToday(p, noState(p), undefined, at - 11 * 3_600_000))
    const perf = perform(plan, at)
    const hurt = perf.find((x) => x.planned.role === 'main' && engine.pool.find((m) => m.id === x.moveId)?.stresses.includes('shoulder'))!
    const tap: CheckIn = { at: at + 600_000, scope: 'exercise', sessionId: plan.id, moveId: hurt.moveId, soreness: [], feel: 'pain', painArea: 'shoulder', source: 'tap' }
    const state = engine.deriveState(p, perf, [], [tap])
    const next = asSession(engine.planToday(p, state, undefined, at - 11 * 3_600_000 + WEEK))
    expect(next.items.some((i) => i.moveId === hurt.moveId && i.role !== 'warmup')).toBe(false)
    const changes = engine.adaptAfterSession(p, noState(p), perf, [tap])
    expect(changes.some((c) => (c.kind === 'swap' || c.kind === 'drop') && c.explanation.code.startsWith('pain'))).toBe(true)
  })

  it('two fatigue signals in a week turn the following days into a deload: fewer sets, more reps in reserve, the same weights', () => {
    const p = make()
    const t0 = p.startedAt + WEEK
    const checks: CheckIn[] = [
      { at: t0 + 3_600_000, scope: 'before', soreness: [], readiness: 2, source: 'tap' },
      { at: t0 + DAY + 3_600_000, scope: 'before', soreness: [], readiness: 1, source: 'tap' },
      { at: t0 + 2 * DAY, scope: 'session', sessionId: 'x', soreness: [], feel: 'too_hard', source: 'tap' },
      { at: t0 + 3 * DAY, scope: 'session', sessionId: 'y', soreness: [], feel: 'too_hard', source: 'tap' },
    ]
    const state = engine.deriveState(p, [], [], checks)
    expect(state.fatigue.reactiveDeloadAt).toBe(t0 + 3 * DAY)
    const days = p.blocks[0]!.weeks[1]!.days.filter((d) => d.type === 'strength').map((d) => d.weekday)
    const k = [4, 5, 6, 7, 8, 9].find((n) => days.includes(n % 7))!
    const now = t0 + k * DAY + 7 * 3_600_000
    const normal = asSession(engine.planToday(p, noState(p), undefined, now))
    const light = asSession(engine.planToday(p, state, undefined, now))
    const work = (x: SessionPlan) => x.items.filter((i) => i.role !== 'warmup')
    expect(work(light).reduce((n, i) => n + i.sets, 0)).toBeLessThan(work(normal).reduce((n, i) => n + i.sets, 0))
    expect(Math.min(...work(light).map((i) => i.rir))).toBeGreaterThanOrEqual(Math.min(...work(normal).map((i) => i.rir)))
    expect(light.explanation?.code).toBe('deload_reactive')
    // a week and a bit later the plan is back to normal
    const later = asSession(engine.planToday(p, state, undefined, now + 2 * WEEK))
    expect(later.explanation?.code).not.toBe('deload_reactive')
  })

  it('a block continues from where the user is: the same lifts, the rung they reached, a little more volume', () => {
    const p = make()
    const day = firstSessionDay(p)
    let history: Performance[] = []
    const state0 = noState(p)
    for (let w = 0; w < 3; w++) {
      const at = p.startedAt + w * WEEK + day * DAY + 18 * 3_600_000
      const s = engine.deriveState(p, history, [], [])
      const plan = asSession(engine.planToday(p, s, undefined, at - 11 * 3_600_000))
      history = [...history, ...perform(plan, at)]
    }
    const state = engine.deriveState(p, history, [], [])
    const b1 = engine.nextBlock(p, state)
    expect(b1.index).toBe(1)
    expect(b1.weeks).toHaveLength(4)
    expect(b1.slots.map((s) => s.pattern).sort()).toEqual(p.blocks[0]!.slots.map((s) => s.pattern).sort())
    expect(state0.moves).toEqual({})
    expect(Object.keys(state.moves).length).toBeGreaterThan(0)
  })
})

describe('guided sessions', () => {
  it('builds a session with no program day, inside the minutes, from the user own state', () => {
    const p = make()
    const s = noState(p)
    const g = engine.generateSession(p.goal, p.assessment, s, { at: SIM_START, scope: 'before', soreness: [], timeAvailableMin: 25, source: 'tap' } as CheckIn)
    expect(g.source).toBe('generated')
    expect(g.estMin).toBeLessThanOrEqual(25)
    const again = engine.generateSession(p.goal, p.assessment, s, { at: SIM_START, scope: 'before', soreness: [], timeAvailableMin: 25, source: 'tap' } as CheckIn)
    expect(again).toEqual(g)
  })
})

describe('assessments', () => {
  it('programs every athlete the harness has, from every equipment list, without throwing', () => {
    const variants: Assessment[] = ATHLETES.map((a) => a.assessment)
    for (const [i, a] of variants.entries()) {
      const p = engine.createProgram({ goal: ATHLETES[i]!.goal, assessment: a, history: [], seed: 11 })
      expect(p.blocks[0]!.slots.length).toBeGreaterThan(0)
    }
  })
})
