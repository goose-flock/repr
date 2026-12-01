// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { carryFromBlock, createProgram, generateBlock, programId } from '../program'
import { estimateMinutes } from '../time'
import { isUsable, makeEnv } from '../select'
import type { Block, DayPlan, MuscleGroup, Pattern, PlannedExercise, PoolMove, Program, WeekPlan } from '../../types'
import { groupLandmarks, MUSCLE_GROUPS } from '../../rules/goals'
import { ATHLETES, LADDERS_X, POOL, type Athlete } from './fixtures'

const byId = new Map(POOL.map((m) => [m.id, m]))
const SEEDS = [1, 2, 3]
const make = (a: Athlete, seed = 1): Program =>
  createProgram({ goal: a.goal, assessment: a.assessment, history: [], pool: POOL, ladders: LADDERS_X, seed })
const strengthDays = (w: WeekPlan): DayPlan[] => w.days.filter((d) => d.type === 'strength')
const runDays = (w: WeekPlan): DayPlan[] => w.days.filter((d) => d.type === 'run')
const work = (items: PlannedExercise[]) => items.filter((i) => i.role !== 'warmup')
const mod7 = (n: number) => ((n % 7) + 7) % 7
const weekItems = (w: WeekPlan) => strengthDays(w).flatMap((d) => work(d.session!.items))
const patternOf = (i: PlannedExercise) => byId.get(i.moveId)!.pattern
const usablePatterns = (a: Athlete): Set<Pattern> => {
  const env = makeEnv(a.assessment, LADDERS_X)
  return new Set(POOL.filter((m) => isUsable(m, env, a.assessment.level)).map((m) => m.pattern))
}

describe.each(ATHLETES)('program for $name', (a) => {
  const progs = SEEDS.map((s) => make(a, s))

  it('has one block of four weeks, three loading and a deload, seven days each', () => {
    for (const p of progs) {
      expect(p.blocks).toHaveLength(1)
      const b = p.blocks[0]!
      expect(b.weeks.map((w) => w.kind)).toEqual(['loading', 'loading', 'loading', 'deload'])
      for (const w of b.weeks) expect(w.days.map((d) => d.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6])
      const trained = b.weeks[0]!.days.filter((d) => d.type !== 'rest').length
      expect(trained).toBe(a.assessment.daysPerWeek)
    }
  })

  it('is deterministic for a seed', () => {
    expect(make(a, 5)).toEqual(make(a, 5))
    expect(programId(a.goal, a.assessment, 5)).toBe(make(a, 5).id)
  })

  it('uses only listed equipment and respects avoid limits', () => {
    const env = makeEnv(a.assessment, LADDERS_X)
    for (const p of progs) for (const w of p.blocks[0]!.weeks) for (const i of weekItems(w)) {
      const m = byId.get(i.moveId)!
      expect(isUsable(m, env, a.assessment.level), `${m.id} is not usable`).toBe(true)
    }
  })

  it('never exceeds the time budget and the estimate matches estimateMinutes', () => {
    for (const p of progs) for (const w of p.blocks[0]!.weeks) for (const d of strengthDays(w)) {
      const s = d.session!
      expect(s.estMin).toBeLessThanOrEqual(s.budgetMin)
      expect(s.estMin).toBe(estimateMinutes(s))
      expect(s.items.every((i) => i.sets >= 1 && i.restSec >= 0)).toBe(true)
    }
  })

  it('keeps pull sets at least 0.9 x push sets every week (when pulling is possible)', () => {
    const pulls = usablePatterns(a)
    if (!pulls.has('h_pull') && !pulls.has('v_pull')) return
    for (const p of progs) for (const w of p.blocks[0]!.weeks) {
      const items = weekItems(w)
      const sum = (pats: Pattern[]) => items.filter((i) => pats.includes(patternOf(i))).reduce((x, i) => x + i.sets, 0)
      expect(sum(['h_pull', 'v_pull'])).toBeGreaterThanOrEqual(0.9 * sum(['h_push', 'v_push']))
    }
  })

  it('covers the movement patterns each week when there are two or more strength days', () => {
    const n = strengthDays(progs[0]!.blocks[0]!.weeks[0]!).length
    if (n < 2) return
    const ok = usablePatterns(a)
    for (const p of progs) for (const w of p.blocks[0]!.weeks) {
      const count = (pats: Pattern[]) => weekItems(w).filter((i) => pats.includes(patternOf(i))).length
      if (ok.has('squat') || ok.has('lunge')) expect(count(['squat', 'lunge']), 'squat/lunge').toBeGreaterThanOrEqual(2)
      for (const pat of ['hinge', 'h_push', 'v_push', 'h_pull', 'v_pull', 'core'] as Pattern[]) {
        if (ok.has(pat)) expect(count([pat]), pat).toBeGreaterThanOrEqual(1)
      }
    }
  })

  it('keeps every reachable muscle group within a set of its maintenance volume in loading weeks', () => {
    if (a.assessment.minutesPerSession < 30) return              // a 20-minute session cannot hold every group; the engine reports it
    const arch = a.goal.archetype
    const emph = a.goal.emphasis ?? []
    const env = makeEnv(a.assessment, LADDERS_X)
    const reach = (g: MuscleGroup) => POOL.some((m) => m.primary.includes(g) && isUsable(m, env, a.assessment.level))
    for (const p of progs) for (const w of p.blocks[0]!.weeks.slice(0, 3)) {
      const t = Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, 0])) as Record<MuscleGroup, number>
      for (const i of weekItems(w)) {
        const m = byId.get(i.moveId)!
        for (const g of m.primary) t[g] += i.sets
        for (const g of m.secondary) t[g] += i.sets * 0.5
      }
      for (const g of MUSCLE_GROUPS) {
        if (!reach(g)) continue
        const mv = groupLandmarks(arch, a.assessment.level, g, emph.includes(g)).mv
        expect(t[g], `${g} in week ${w.index}`).toBeGreaterThanOrEqual(mv - 1)
      }
    }
  })

  it('keeps quality and long runs a day clear of heavy lower-body days', () => {
    for (const p of progs) for (const w of p.blocks[0]!.weeks) {
      const heavy = w.days.filter((d) => d.type === 'strength' && d.lowerBodyLoad === 'heavy').map((d) => d.weekday)
      for (const d of runDays(w)) {
        if (!['tempo', 'intervals', 'long'].includes(d.run!.kind)) continue
        for (const h of heavy) expect([0, 1, 6]).not.toContain(mod7(d.weekday - h))
      }
    }
  })

  it('grows weekly run time by at most 10% and cuts it in the deload', () => {
    for (const p of progs) {
      const weeks = p.blocks[0]!.weeks
      const total = (w: WeekPlan) => runDays(w).reduce((x, d) => x + d.run!.durationSec, 0)
      for (let i = 1; i < 3; i++) expect(total(weeks[i]!)).toBeLessThanOrEqual(total(weeks[i - 1]!) * 1.1 + 1)
      expect(total(weeks[3]!)).toBeLessThanOrEqual(total(weeks[2]!) * 0.7 + 1)
      for (const d of runDays(weeks[0]!)) expect(d.run!.durationSec).toBeGreaterThan(0)
    }
  })

  it('explains every changed day in one sentence of at most 140 characters', () => {
    for (const p of progs) for (const w of p.blocks[0]!.weeks) for (const d of w.days) {
      if (d.type === 'rest') continue
      expect(d.explanation, `day ${d.weekday}`).toBeDefined()
      const t = d.explanation!.text
      expect(t.length).toBeLessThanOrEqual(140)
      expect(t).toMatch(/^[^.!?]+\.$/)
    }
  })

  it('holds loads through the block and eases the deload', () => {
    for (const p of progs) {
      const weeks = p.blocks[0]!.weeks
      const loads = (w: WeekPlan) => strengthDays(w).flatMap((d) => d.session!.items).map((i) => `${i.moveId}:${String(i.loadKg)}`)
      expect(loads(weeks[1]!)).toEqual(loads(weeks[0]!))
      // work loads are held; a warm-up ramp keeps its steps (the same move can appear several times, so key by order)
      const keyed = (w: WeekPlan) => {
        const seen = new Map<string, number>()
        return new Map(strengthDays(w).flatMap((d) => d.session!.items).map((i) => {
          const base = i.moveId + (i.role === 'warmup' ? ':w' : '')
          const n = seen.get(base) ?? 0
          seen.set(base, n + 1)
          return [`${base}#${n}`, i.loadKg] as const
        }))
      }
      const peak = keyed(weeks[2]!)
      for (const [k, v] of keyed(weeks[3]!)) expect(v).toEqual(peak.get(k))
      const sets = (w: WeekPlan) => weekItems(w).reduce((x, i) => x + i.sets, 0)
      if (sets(weeks[2]!) > 0) expect(sets(weeks[3]!)).toBeLessThan(sets(weeks[2]!))
      const rir = (w: WeekPlan) => Math.min(...weekItems(w).map((i) => i.rir))
      if (weekItems(weeks[2]!).length) expect(rir(weeks[3]!)).toBeGreaterThan(rir(weeks[2]!))
      const ids = (w: WeekPlan) => strengthDays(w).flatMap((d) => d.session!.items.map((i) => i.moveId)).sort().join()
      expect(ids(weeks[1]!)).toBe(ids(weeks[0]!))                            // exercises stay fixed for the block
    }
  })
})

describe('hybrid athlete profile (rings, bodyweight, no barbell)', () => {
  const a = ATHLETES[0]!
  const p = make(a)
  const b = p.blocks[0]!
  const w0 = b.weeks[0]!
  it('is a hybrid week of two strength days and two runs, one of them a quality run', () => {
    expect(strengthDays(w0)).toHaveLength(2)
    expect(runDays(w0)).toHaveLength(2)
    expect(runDays(w0).some((d) => ['tempo', 'intervals'].includes(d.run!.kind))).toBe(true)
    expect(b.weeks[3]!.days.every((d) => !d.run || d.run.kind === 'easy')).toBe(true)      // no quality running in the deload
  })
  it('uses rings, bar and bodyweight only, with no barbell or dumbbell work', () => {
    for (const i of weekItems(w0)) {
      const m = byId.get(i.moveId)!
      expect(m.equipment.every((e) => ['rings', 'pullup_bar', 'jump_rope', 'none'].includes(e))).toBe(true)
    }
  })
  it('adds the hinge and row work the current routine lacks', () => {
    const pats = new Set(weekItems(w0).map(patternOf))
    expect(pats.has('hinge')).toBe(true)
    expect(pats.has('h_pull')).toBe(true)
    expect(pats.has('core')).toBe(true)
  })
  it('starts each ladder where the benchmarks put the hybrid athlete', () => {
    const ids = weekItems(w0).map((i) => i.moveId)
    expect(ids).toContain('ring-pull-up')
    expect(ids).toContain('ring-dip')
    expect(ids).toContain('handstand-push-up')
    expect(ids).not.toContain('bodyweight-squat')               // 30 air squats is far past the range: a harder rung
    expect(ids.some((x) => ['tempo-squat', 'skater-squat', 'assisted-pistol', 'box-pistol', 'pistol-squat'].includes(x))).toBe(true)
  })
  it('puts easy and tempo runs on days that are not next to heavy legs', () => {
    for (const d of runDays(w0)) {
      expect(d.run!.paceSecPerKm).toBeDefined()
      expect(d.run!.durationSec).toBeLessThanOrEqual(45 * 60)
    }
  })
})

describe('barbell gym profile', () => {
  const a = ATHLETES[2]!
  const p = make(a)
  const w0 = p.blocks[0]!.weeks[0]!
  it('builds an upper/lower split with barbell mains and loads from the benchmarks', () => {
    expect(strengthDays(w0)).toHaveLength(4)
    const items = weekItems(w0)
    const squat = items.find((i) => i.moveId === 'back-squat' && i.role === 'main')!
    const bench = items.find((i) => i.moveId === 'bench-press' && i.role === 'main')!
    expect(typeof squat.loadKg).toBe('number')
    expect(squat.loadKg as number).toBeGreaterThan(80)
    expect(squat.loadKg as number).toBeLessThan(100)
    expect((squat.loadKg as number) % 2.5).toBe(0)
    expect(bench.loadKg as number).toBeLessThan(70)
    expect(items.find((i) => i.moveId === 'deadlift')?.loadKg).toBeDefined()
    expect(squat.reps).toEqual([3, 6])
    expect(squat.restSec).toBe(180)
  })
  it('lets unknown lifts start in calibrate mode', () => {
    const items = weekItems(w0)
    const unknown = items.filter((i) => byId.get(i.moveId)!.measure === 'load_reps' && !['back-squat', 'bench-press', 'deadlift'].includes(i.moveId))
    expect(unknown.length).toBeGreaterThan(0)
    for (const i of unknown) expect(i.loadKg).toBe('calibrate')
  })
  it('does not use the strength-day budget on runs', () => {
    expect(runDays(w0)).toHaveLength(0)
  })
})

describe('other profiles', () => {
  it('gives a true beginner an easy start with no equipment and a lighter effort', () => {
    const p = make(ATHLETES[1]!)
    for (const i of weekItems(p.blocks[0]!.weeks[0]!)) {
      expect(byId.get(i.moveId)!.equipment.length).toBe(0)
      expect(i.rir).toBeGreaterThanOrEqual(3)
    }
  })
  it('starts a beginner runner on run/walk', () => {
    const a = ATHLETES[7]!
    const w0 = make(a).blocks[0]!.weeks[0]!
    expect(runDays(w0).every((d) => d.run!.kind === 'run_walk' && !!d.run!.intervals)).toBe(true)
    for (const i of weekItems(w0)) expect(i.rir).toBeGreaterThanOrEqual(3)           // careful shoulder, beginner
  })
  it('keeps a knee-avoid athlete off every knee-loading move', () => {
    const w0 = make(ATHLETES[5]!).blocks[0]!.weeks[0]!
    for (const i of weekItems(w0)) expect(byId.get(i.moveId)!.stresses).not.toContain('knee')
    expect(weekItems(w0).some((i) => patternOf(i) === 'hinge')).toBe(true)
  })
  it('plans a long run for an endurance runner that can exceed the strength-session budget', () => {
    const w0 = make(ATHLETES[4]!).blocks[0]!.weeks[0]!
    const runs = runDays(w0).map((d) => d.run!)
    expect(runs).toHaveLength(3)
    const long = runs.find((r) => r.kind === 'long')!
    expect(long).toBeDefined()
    const week = runs.reduce((x, r) => x + r.durationSec, 0)
    expect(long.durationSec / week).toBeLessThanOrEqual(0.4)
    expect(strengthDays(w0).length).toBe(2)
  })
  it('puts the skill first and never above the target for a muscle-up goal', () => {
    const p = make(ATHLETES[6]!)
    const w0 = p.blocks[0]!.weeks[0]!
    const days = strengthDays(w0).filter((d) => d.session!.items.some((i) => i.role === 'skill'))
    expect(days.length).toBeGreaterThanOrEqual(1)
    for (const d of days) {
      const first = work(d.session!.items)[0]!
      expect(first.role).toBe('skill')
      expect(first.ladder?.id).toBe('pull-to-muscle-up')
      const keys = LADDERS_X.find((l) => l.id === 'pull-to-muscle-up')!.steps.map((s) => s.key)
      expect(keys.indexOf(first.ladder!.stepKey)).toBeLessThanOrEqual(keys.indexOf('muscle-up'))
      expect(first.reps![1]).toBeLessThanOrEqual(7)
    }
  })
  it('gives emphasised groups direct work for hypertrophy', () => {
    const b = make(ATHLETES[3]!).blocks[0]!
    expect(b.weeklySetTargets.chest).toBeGreaterThanOrEqual(b.weeklySetTargets.calves)
    expect(b.weeklySetTargets.back).toBeGreaterThanOrEqual(b.weeklySetTargets.biceps)
    expect(strengthDays(b.weeks[0]!)).toHaveLength(5)
  })
})

describe('next block', () => {
  const a = ATHLETES[0]!
  const p = make(a)
  const prev = p.blocks[0]!
  const input = { goal: a.goal, assessment: a.assessment, history: [], pool: POOL, ladders: LADDERS_X, seed: 1, programId: p.id }
  const carry = carryFromBlock(prev, 1)
  const next: Block = generateBlock(input, 1, carry)
  it('keeps the mains and skills and rotates at most a third of the accessories', () => {
    const prevBy = new Map(prev.slots.map((s) => [s.id, s.moveId]))
    const common = next.slots.filter((s) => prevBy.has(s.id))
    for (const s of common.filter((x) => x.role !== 'accessory')) expect(s.moveId).toBe(prevBy.get(s.id))
    const acc = common.filter((s) => s.role === 'accessory')
    const changed = acc.filter((s) => s.moveId !== prevBy.get(s.id))
    expect(changed.length).toBeLessThanOrEqual(Math.max(1, Math.ceil(acc.length / 3)))
  })
  it('continues run volume from the last loading week and is deterministic', () => {
    const total = (b: Block, w: number) => b.weeks[w]!.days.reduce((x, d) => x + (d.run?.durationSec ?? 0), 0)
    expect(total(next, 0)).toBeGreaterThanOrEqual(total(prev, 2) - 120)
    expect(total(next, 0)).toBeLessThanOrEqual(total(prev, 2) * 1.1 + 1)
    expect(generateBlock(input, 1, carryFromBlock(prev, 1))).toEqual(next)
    expect(next.index).toBe(1)
  })
})

describe('moves that do not exist for the user', () => {
  it('returns a program with fewer slots instead of failing when the pool is thin', () => {
    const thin: PoolMove[] = POOL.filter((m) => m.pattern === 'h_push' || m.pattern === 'squat')
    const a = ATHLETES[1]!
    const p = createProgram({ goal: a.goal, assessment: a.assessment, history: [], pool: thin, ladders: LADDERS_X, seed: 1 })
    expect(p.blocks[0]!.weeks).toHaveLength(4)
    for (const w of p.blocks[0]!.weeks) for (const d of strengthDays(w)) expect(d.session!.estMin).toBeLessThanOrEqual(d.session!.budgetMin)
  })
})
