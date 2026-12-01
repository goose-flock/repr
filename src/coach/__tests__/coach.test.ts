// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { bundledCatalog } from '../../data/catalog/bundled'
import { loadCatalog } from '../../data/catalog/loader'
import { seedExercises } from '../../data/catalog/seed'
import { setup } from '../../data/__tests__/helpers'
import { createCoach, type Coach, type NextSession } from '../index'
import { programWeekOf } from '../engine'
import type { Assessment, Goal, SessionPlan } from '../types'

const MON = Date.UTC(2026, 10, 9, 7)
const DAY = 86_400_000
const goal: Goal = { archetype: 'hybrid' }
const hybrid: Assessment = {
  level: 'intermediate', equipment: ['rings', 'pullup_bar', 'jump_rope'], daysPerWeek: 4, minutesPerSession: 50, limits: [],
  benchmarks: [
    { moveId: 'handstand-push-up', reps: 5, at: MON }, { moveId: 'ring-pull-up', reps: 8, at: MON }, { moveId: 'ring-dip', reps: 8, at: MON },
    { moveId: 'bodyweight-squat', reps: 30, at: MON }, { moveId: 'plank', holdSec: 60, at: MON },
  ],
  run: { continuousMin: 20, weeklyMin: 40, easyPaceSecPerKm: 360 },
}

async function world() {
  const { repos } = await setup()
  await seedExercises(repos.exercises, await loadCatalog({ bundled: bundledCatalog }))
  let clock = MON
  const coach = createCoach(repos, { now: () => clock, utcOffsetMin: 0 })
  return { repos, coach, at: (d: number) => { clock = MON + d * DAY } }
}

/** Do a planned session as written, every set at the top of its range. */
async function doSession(w: Awaited<ReturnType<typeof world>>, plan: SessionPlan, finishedAt: number): Promise<string> {
  const sid = await w.coach.startSession(plan)
  const s = (await w.repos.sessions.get(sid))!
  const work = plan.items.filter((i) => i.role !== 'warmup')
  expect(s.exercises).toHaveLength(work.length)
  for (const [i, e] of s.exercises.entries()) {
    const it = work[i]!
    for (const st of e.sets) {
      await w.repos.sessions.completeSet(st.id, {
        ...(it.reps ? { reps: it.reps[1] } : {}), ...(it.holdSec ? { durationSec: it.holdSec } : {}),
        ...(typeof it.loadKg === 'number' ? { weightKg: it.loadKg } : {}),
      })
    }
  }
  await w.repos.sessions.finish(sid, { completedAt: finishedAt })
  return sid
}

const session = (n: NextSession): SessionPlan => { if (n.kind !== 'session') throw new Error(`expected a session, got ${n.kind}`); return n.plan }

describe('createCoach', () => {
  it('plans a program for a hybrid athlete, saves it as the active coach program, and hands out the days', async () => {
    const w = await world()
    const program = await w.coach.plan(goal, hybrid, { seed: 7 })
    expect(program.blocks).toHaveLength(1)
    const rows = await w.repos.programs.list('active')
    expect(rows).toHaveLength(1)
    expect((await w.repos.programs.get(rows[0]!.id))?.source).toBe('coach')
    expect(await w.coach.program()).toEqual(program)

    const kinds: string[] = []
    for (let d = 0; d < 7; d++) { w.at(d); kinds.push((await w.coach.nextSession()).kind) }
    expect(kinds.filter((k) => k === 'session')).toHaveLength(2)
    expect(kinds.filter((k) => k === 'run')).toHaveLength(2)
    expect(kinds.filter((k) => k === 'rest')).toHaveLength(3)
  })

  it('needs a plan first', async () => {
    const w = await world()
    await expect(w.coach.nextSession()).rejects.toThrow(/plan/)
  })

  it('logs a session, reads the tap, and says what changes, in sentences of at most 140 characters', async () => {
    const w = await world()
    await w.coach.plan(goal, hybrid, { seed: 7 })
    w.at(3)
    const plan = session(await w.coach.nextSession())
    const sid = await doSession(w, plan, MON + 3 * DAY + 3_000_000)
    const r = await w.coach.adapt(sid, { scope: 'exercise', moveId: 'ring-dip', feel: 'too_easy' })
    expect(r.sentences.length).toBeGreaterThan(0)
    expect(r.sentences.some((t) => /ring dip/.test(t))).toBe(true)
    for (const t of r.sentences) expect(t.length).toBeLessThanOrEqual(140)
    expect(await w.repos.checkIns.list({ sessionId: sid })).toHaveLength(1)

    // next week the ring dip asks for more than it did this week
    w.at(10)
    const next = session(await w.coach.nextSession())
    const dip = (p: SessionPlan) => p.items.find((i) => i.moveId === 'ring-dip' && i.role === 'main')!
    expect(dip(next).reps![0]).toBeGreaterThan(dip(plan).reps![0])
  })

  it('refuses a session it did not hand out', async () => {
    const w = await world()
    await w.coach.plan(goal, hybrid, { seed: 7 })
    const s = await w.repos.sessions.start({ name: 'mine', startedAt: MON })
    await expect(w.coach.adapt(s.id)).rejects.toThrow(/not started from a coach plan/)
  })

  it('extends the program by a block when the last one is over, and keeps handing out sessions', async () => {
    const w = await world()
    await w.coach.plan(goal, hybrid, { seed: 7 })
    w.at(29)                                  // week 5
    const n = await w.coach.nextSession()
    expect(['session', 'run', 'rest']).toContain(n.kind)
    expect((await w.coach.program())!.blocks).toHaveLength(2)
  })

  it('builds a guided workout on a rest day', async () => {
    const w = await world()
    await w.coach.plan(goal, hybrid, { seed: 7 })
    w.at(2)
    const g = await w.coach.guidedSession({ before: { scope: 'before', timeAvailableMin: 30 } })
    expect(g.source).toBe('generated')
    expect(g.estMin).toBeLessThanOrEqual(30)
    const sid = await w.coach.startSession(g)
    expect(await w.repos.sessions.get(sid)).not.toBeNull()
  })
})

describe('the worked example in docs/README-coach.md', () => {
  it('gives a hybrid athlete the first week and the "too easy" change the README shows', async () => {
    const w = await world()
    await w.coach.plan(goal, hybrid, { seed: 7 })
    w.at(0)
    const mon = await w.coach.nextSession()
    expect(mon.kind === 'run' && [mon.run.kind, mon.run.durationSec]).toEqual(['easy', 22 * 60])
    w.at(1)
    const tue = await w.coach.nextSession()
    expect(tue.kind === 'run' && [tue.run.kind, tue.run.durationSec]).toEqual(['tempo', 17.5 * 60])
    w.at(3)
    const thu = session(await w.coach.nextSession())
    const dip = (p: SessionPlan) => p.items.find((i) => i.moveId === 'ring-dip' && i.role === 'main')!
    expect([dip(thu).sets, dip(thu).reps, dip(thu).rir]).toEqual([3, [4, 5], 3])
    w.at(5)
    const sat = session(await w.coach.nextSession())
    const hspu = sat.items.find((i) => i.moveId === 'handstand-push-up' && i.role === 'main')!
    expect([hspu.sets, hspu.reps]).toEqual([3, [2, 3]])
    const sid = await doSession(w, thu, MON + 3 * DAY + 3_000_000)
    const r = await w.coach.adapt(sid, { scope: 'exercise', moveId: 'ring-dip', feel: 'too_easy' })
    expect(r.sentences).toContain('You called ring dip too easy, so the target moves from 4-5 to 5-6 reps.')
    w.at(10)
    const thu2 = session(await w.coach.nextSession())
    expect([dip(thu2).sets, dip(thu2).reps, dip(thu2).rir]).toEqual([3, [5, 6], 2])
  })
})

describe('the second review\'s index.ts fixes', () => {
  it('a second plan() replaces the first: program() returns the new one and the old row is archived', async () => {
    const w = await world()
    const first = await w.coach.plan(goal, hybrid, { seed: 7 })
    const second = await w.coach.plan({ archetype: 'strength' }, hybrid, { seed: 7 })
    expect((await w.coach.program())!.id).toBe(second.id)
    expect((await w.coach.program())!.goal.archetype).toBe('strength')
    const rows = await w.repos.programs.list()
    expect(rows.filter((r) => r.status === 'active')).toHaveLength(1)
    expect(rows.filter((r) => r.status === 'archived')).toHaveLength(1)
    expect(first.id).not.toBe(second.id)
  })

  it('a program started on a Thursday gets its second block on the Monday of week 5, not days later', async () => {
    const w = await world()
    w.at(3)                                                // Thursday 12 November
    await w.coach.plan(goal, hybrid, { seed: 7 })
    w.at(28)                                               // Monday 7 December: program week 4, block 1
    const n = await w.coach.nextSession()
    expect((await w.coach.program())!.blocks).toHaveLength(2)
    if (n.kind === 'session') expect(n.plan.id).not.toMatch(/-b0-/)
  })

  it('reads the day in the user\'s zone: Tuesday 00:30 at UTC+2 is Tuesday, not Monday', async () => {
    const { repos } = await setup()
    await seedExercises(repos.exercises, await loadCatalog({ bundled: bundledCatalog }))
    let clock = MON
    const local = createCoach(repos, { now: () => clock, utcOffsetMin: 120 })
    await local.plan(goal, hybrid, { seed: 7 })
    clock = Date.UTC(2026, 10, 9, 22, 30)                  // Monday 22:30 UTC = Tuesday 00:30 at UTC+2
    const tue = await local.nextSession()
    expect(tue.kind === 'run' && tue.run.kind).toBe('tempo')
  })

  it('counts weeks across a daylight saving change by the calendar', () => {
    const dst = (t: number) => (t >= Date.UTC(2027, 2, 28, 1) ? 120 : 60)   // CET -> CEST on 28 March 2027
    const start = Date.UTC(2027, 2, 22, 7)                                    // Monday 22 March, 08:00 local
    expect(programWeekOf(start, Date.UTC(2027, 2, 28, 22, 30), dst)).toBe(1) // Monday 29 March, 00:30 local
    expect(programWeekOf(start, Date.UTC(2027, 2, 28, 21, 30), dst)).toBe(0) // Sunday 28 March, 23:30 local
  })

  it('keeps a session in the coach\'s history when another device overwrites the program row', async () => {
    const w = await world()
    await w.coach.plan(goal, hybrid, { seed: 7 })
    const row = (await w.repos.programs.list('active'))[0]!
    const stale = (await w.repos.programs.get(row.id))!
    w.at(3)
    const plan = session(await w.coach.nextSession())
    const sid = await doSession(w, plan, MON + 3 * DAY + 3_000_000)
    expect((await w.repos.sessions.get(sid))!.coachPlan).toBeDefined()
    // last-write-wins: the other device's copy of the program row (written before this session) lands on top
    await w.repos.programs.save({ id: stale.id, name: stale.name, description: stale.description, goal: stale.goal, level: stale.level, source: 'coach', weeks: [] })
    const r = await w.coach.adapt(sid, { scope: 'exercise', moveId: 'ring-dip', feel: 'too_easy' })
    expect(r.sentences).toContain('You called ring dip too easy, so the target moves from 4-5 to 5-6 reps.')
    w.at(10)
    const dip = (p: SessionPlan) => p.items.find((i) => i.moveId === 'ring-dip' && i.role === 'main')!
    expect(dip(session(await w.coach.nextSession())).reps).toEqual([5, 6])
  })
})

describe('Coach type', () => {
  it('is what the README promises', () => {
    const shape: (keyof Coach)[] = ['plan', 'nextSession', 'guidedSession', 'startSession', 'adapt', 'adaptWeek', 'program']
    expect(shape).toHaveLength(7)
  })
})
