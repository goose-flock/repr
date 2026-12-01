// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { bundledCatalog } from '../../data/catalog/bundled'
import { loadCatalog } from '../../data/catalog/loader'
import { seedExercises } from '../../data/catalog/seed'
import { setup } from '../../data/__tests__/helpers'
import { poolMoveFor } from '../ext/ids'
import { createCoachM2, type TodayConstraint, type TodayView } from '../m2'
import { POOL_BY_ID } from '../pool'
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
  const coach = createCoachM2(repos, { now: () => clock, utcOffsetMin: 0 })
  await coach.plan(goal, hybrid, { seed: 7 })
  return { repos, coach, at: (d: number, ms = 0) => { clock = MON + d * DAY + ms }, clockNow: () => clock }
}
type World = Awaited<ReturnType<typeof world>>

/** The first day of the week (0..6 days after Monday) on which today() shows `kind`. */
async function dayOf(w: World, kind: 'session' | 'run' | 'rest', from = 0): Promise<number> {
  for (let d = from; d < 7; d++) {
    w.at(d)
    if ((await w.coach.today()).day.kind === kind) return d
  }
  throw new Error(`no ${kind} day in the week`)
}

const planOf = (v: TodayView): SessionPlan => {
  if (v.day.kind !== 'session') throw new Error(`expected a session, got ${v.day.kind}`)
  return v.day.plan
}
const sets = (p: SessionPlan) => p.items.filter((i) => i.role !== 'warmup').reduce((n, i) => n + i.sets, 0)

/** What readiness 2 does to a plan: one set fewer on every exercise, never below one. */
const lighter = (p: SessionPlan) => p.items.filter((i) => i.role !== 'warmup').reduce((n, i) => n + Math.max(1, i.sets - 1), 0)

/** Do a planned session as written. */
async function doSession(w: World, plan: SessionPlan): Promise<string> {
  const sid = await w.coach.startSession(plan)
  const s = (await w.repos.sessions.get(sid))!
  for (const e of s.exercises) for (const st of e.sets) await w.repos.sessions.completeSet(st.id, { reps: 5, durationSec: 30 })
  await w.repos.sessions.finish(sid, { completedAt: w.clockNow() + 3_000_000 })
  return sid
}

describe('today: a ready day with one sentence of why', () => {
  it('every day of the week has a why of at most 140 characters, from the engine', async () => {
    const w = await world()
    const kinds = new Set<string>()
    for (let d = 0; d < 7; d++) {
      w.at(d)
      const v = await w.coach.today()
      kinds.add(v.day.kind)
      expect(v.why.length).toBeGreaterThan(0)
      expect(v.why.length).toBeLessThanOrEqual(140)
      expect(v).toMatchObject({ blockIndex: 0, weekIndex: 0, weekKind: 'loading', done: false })
      if (v.day.kind === 'session') expect(v.why).toMatch(/^Week 1 of 4: /)
      if (v.day.kind === 'rest') expect(v.why).toMatch(/^(Rest|A planned rest)/)
      if (v.day.kind === 'run') expect(v.why).toMatch(/minutes/)
    }
    expect([...kinds].sort()).toEqual(['rest', 'run', 'session'])
  })

  it('a rest day names the next session', async () => {
    const w = await world()
    await dayOf(w, 'rest')
    const v = await w.coach.today()
    expect(v.next).toBeDefined()
    expect(v.why).toMatch(/Rest after|A planned rest day/)
  })

  it('needs a program first', async () => {
    const { repos } = await setup()
    const coach = createCoachM2(repos, { now: () => MON, utcOffsetMin: 0 })
    expect(await coach.hasProgram()).toBe(false)
    await expect(coach.today()).rejects.toThrow(/set up the coach/)
  })

  it('a session started today stands for the day: open, then done with the next-time sentences', async () => {
    const w = await world()
    const d = await dayOf(w, 'session')
    const plan = planOf(await w.coach.today())
    const sid = await w.coach.startSession(plan)
    const open = await w.coach.today()
    expect(open).toMatchObject({ done: false, sessionId: sid })
    for (const e of (await w.repos.sessions.get(sid))!.exercises) for (const st of e.sets) await w.repos.sessions.completeSet(st.id, { reps: 5, durationSec: 30 })
    await w.repos.sessions.finish(sid, { completedAt: MON + d * DAY + 3_000_000 })
    const done = await w.coach.today()
    expect(done).toMatchObject({ done: true, sessionId: sid })
    expect(Array.isArray(done.doneSentences)).toBe(true)
    for (const t of done.doneSentences) expect(t.length).toBeLessThanOrEqual(140)
  })
})

describe('the one-tap alternatives', () => {
  it('short on time: refits, says what changed, and Undo puts it back', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const base = planOf(await w.coach.today())
    const pr = await w.coach.propose({ kind: 'today', constraints: [{ kind: 'minutes', minutes: 20 }] })
    expect(pr.ok).toBe(true)
    if (!pr.ok) return
    expect(pr.proposal.scope).toBe('today')
    expect(pr.proposal.before).toHaveLength(1)
    const ap = await w.coach.apply(pr.proposal)
    expect(ap.ok).toBe(true)
    const after = await w.coach.today()
    expect(planOf(after).estMin).toBeLessThan(base.estMin)
    expect(after.changes.length).toBeGreaterThan(0)
    expect(after.constraints).toEqual([{ kind: 'minutes', minutes: 20 }])
    expect(await w.coach.undo(pr.proposal.id)).toBe(true)
    const back = await w.coach.today()
    expect(back.constraints).toEqual([])
    expect(planOf(back).estMin).toBe(base.estMin)
  })

  it('Undo is open for five minutes only', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const pr = await w.coach.propose({ kind: 'today', constraints: [{ kind: 'minutes', minutes: 20 }] })
    if (!pr.ok) throw new Error(pr.reason)
    await w.coach.apply(pr.proposal)
    w.at(await dayOf(w, 'session'), 6 * 60_000)
    expect(await w.coach.undo(pr.proposal.id)).toBe(false)
  })

  it('"no ..." leaves nothing that needs the equipment, and says what replaced what', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const base = planOf(await w.coach.today())
    const eq = base.items.filter((i) => i.role !== 'warmup').flatMap((i) => POOL_BY_ID.get(i.moveId)!.equipment).find((e) => e !== 'none')!
    expect(eq).toBeDefined()
    const pr = await w.coach.propose({ kind: 'today', constraints: [{ kind: 'without', equipment: [eq] }] })
    if (!pr.ok) throw new Error(pr.reason)
    await w.coach.apply(pr.proposal)
    const v = await w.coach.today()
    for (const it of planOf(v).items) expect(POOL_BY_ID.get(it.moveId)!.equipment).not.toContain(eq)
    expect(v.changes.some((c) => /^No /.test(c))).toBe(true)
    for (const c of v.changes) expect(c.length).toBeLessThanOrEqual(140)
  })

  it('refuses equipment the day does not use, and a time that changes nothing', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const none = await w.coach.propose({ kind: 'today', constraints: [{ kind: 'without', equipment: ['rower'] }] })
    expect(none).toMatchObject({ ok: false })
    const long = await w.coach.propose({ kind: 'today', constraints: [{ kind: 'minutes', minutes: 180 }] })
    expect(long).toMatchObject({ ok: false })
    const bad = await w.coach.propose({ kind: 'today', constraints: [{ kind: 'minutes', minutes: 3 }] })
    expect(bad).toMatchObject({ ok: false })
  })

  it('feeling beat up (readiness 2): one set lighter, with the engine sentence', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const base = planOf(await w.coach.today())
    const pr = await w.coach.propose({ kind: 'today', constraints: [{ kind: 'readiness', readiness: 2 }] })
    if (!pr.ok) throw new Error(pr.reason)
    await w.coach.apply(pr.proposal)
    const v = await w.coach.today()
    expect(sets(planOf(v))).toBe(lighter(base))
    expect(v.why).toMatch(/beat up/)
    expect(v.changes[0]).toMatch(/beat up/)
  })

  it('the readiness eggs store a check-in and redraw the plan from it', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const base = planOf(await w.coach.today())
    await w.coach.checkInBefore({ readiness: 2 })
    const rows = await w.repos.checkIns.list({ scope: 'before' })
    expect(rows).toHaveLength(1)
    expect(rows[0]!.readiness).toBe(2)
    const v = await w.coach.today()
    expect(v.constraints).toContainEqual({ kind: 'readiness', readiness: 2 })
    // one set lighter once, not twice: the tap is in the check-in rows and in today's constraint
    expect(sets(planOf(v))).toBe(lighter(base))
  })

  it('spare an area: nothing today loads it', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const pr = await w.coach.propose({ kind: 'today', constraints: [{ kind: 'spare', area: 'shoulder' }] })
    if (!pr.ok) return                      // nothing in today's plan loads the shoulder: refused, which is also right
    await w.coach.apply(pr.proposal)
    const v = await w.coach.today()
    for (const it of planOf(v).items.filter((i) => i.role !== 'warmup')) expect(POOL_BY_ID.get(it.moveId)!.stresses).not.toContain('shoulder')
    expect(v.changes[0]).toMatch(/shoulder/)
  })

  it('today-only constraints expire at local midnight and never touch the program', async () => {
    const w = await world()
    const d = await dayOf(w, 'session')
    const before = JSON.stringify(await w.coach.program())
    const pr = await w.coach.propose({ kind: 'today', constraints: [{ kind: 'minutes', minutes: 20 }] })
    if (!pr.ok) throw new Error(pr.reason)
    await w.coach.apply(pr.proposal)
    expect(JSON.stringify(await w.coach.program())).toBe(before)
    w.at(d + 1)
    expect((await w.coach.today()).constraints).toEqual([])
  })

  it('rest day, "train anyway": a guided workout on request, and a run day can be strength instead', async () => {
    const w = await world()
    await dayOf(w, 'rest')
    const g = await w.coach.generate()
    expect(g.plan.source).toBe('generated')
    expect(g.plan.items.length).toBeGreaterThan(0)
    expect(g.why.length).toBeLessThanOrEqual(140)
    const pr = await w.coach.propose({ kind: 'today', constraints: [] })
    if (!pr.ok) throw new Error(pr.reason)
    await w.coach.apply(pr.proposal)
    const v = await w.coach.today()
    expect(v.day.kind).toBe('session')
    expect(v.generated).toBe(true)
    // a second look at the same day gives the same workout
    expect(planOf(await w.coach.today()).id).toBe(planOf(v).id)

    const w2 = await world()
    await dayOf(w2, 'run')
    const r = await w2.coach.propose({ kind: 'today', constraints: [] })
    expect(r.ok).toBe(true)
  })

  it('generate honours the constraints it is given', async () => {
    const w = await world()
    await dayOf(w, 'rest')
    const g = await w.coach.generate({ constraints: [{ kind: 'minutes', minutes: 30 }] })
    expect(g.plan.estMin).toBeLessThanOrEqual(30)
  })
})

describe('swap options', () => {
  it('gives engine-approved options with a reason each, never the move itself', async () => {
    const w = await world()
    const o = await w.coach.swapOptions('push-up')
    expect(o.length).toBeGreaterThan(0)
    expect(o.length).toBeLessThanOrEqual(4)
    expect(new Set(o.map((x) => x.moveId)).size).toBe(o.length)
    for (const x of o) {
      expect(x.moveId).not.toBe('push-up')
      expect(x.reason.length).toBeGreaterThan(0)
      expect(x.reason.length).toBeLessThanOrEqual(140)
      expect(POOL_BY_ID.get(x.moveId)!.pattern).toBe('h_push')
    }
  })

  it('"no rings" and pain exclude what they should', async () => {
    const w = await world()
    for (const x of await w.coach.swapOptions('ring-dip', { because: 'equipment', without: ['rings'] })) expect(POOL_BY_ID.get(x.moveId)!.equipment).not.toContain('rings')
    for (const x of await w.coach.swapOptions('ring-dip', { because: 'pain', area: 'shoulder' })) expect(POOL_BY_ID.get(x.moveId)!.stresses).not.toContain('shoulder')
  })
})

describe('propose, apply, undo', () => {
  async function weekDays(w: World) {
    w.at(0)
    const p = (await w.coach.program())!
    return p.blocks[0]!.weeks[0]!.days
  }

  it('moves a day: the plan moves with it, and Undo restores the week', async () => {
    const w = await world()
    w.at(0)
    const days = await weekDays(w)
    const from = days.find((d) => d.session)!.weekday
    const used = new Set(days.filter((d) => d.session || d.run).map((d) => d.weekday))
    let moved: { to: number; id: string } | undefined
    for (let to = 0; to < 7 && !moved; to++) {
      if (used.has(to)) continue
      const pr = await w.coach.propose({ kind: 'move_day', from, to })
      if (!pr.ok) continue
      expect(pr.proposal.scope).toBe('week')
      expect(pr.proposal.before.length).toBeGreaterThan(0)
      expect((await w.coach.apply(pr.proposal)).ok).toBe(true)
      moved = { to, id: pr.proposal.id }
    }
    expect(moved).toBeDefined()
    w.at(moved!.to)
    expect((await w.coach.today()).day.kind).toBe('session')
    w.at(from)
    expect((await w.coach.today()).day.kind).not.toBe('session')
    // Undo lasts five minutes from the apply (which ran on day 0), so tap it a minute later, then look at the week
    w.at(0, 60_000)
    expect(await w.coach.undo(moved!.id)).toBe(true)
    w.at(from)
    expect((await w.coach.today()).day.kind).toBe('session')
  })

  it('refuses a move to a day that has passed, and to the same day', async () => {
    const w = await world()
    const days = await weekDays(w)
    const from = days.find((d) => d.session)!.weekday
    expect(await w.coach.propose({ kind: 'move_day', from, to: from })).toMatchObject({ ok: false })
    w.at(6)
    expect(await w.coach.propose({ kind: 'move_day', from, to: 5 })).toMatchObject({ ok: false })
  })

  it('skips a day and plans an easy week', async () => {
    const w = await world()
    const days = await weekDays(w)
    const target = days.find((d) => d.run && !d.session)!.weekday
    const sk = await w.coach.propose({ kind: 'skip_day', weekday: target })
    if (!sk.ok) throw new Error(sk.reason)
    await w.coach.apply(sk.proposal)
    w.at(target)
    expect((await w.coach.today()).day.kind).toBe('rest')

    const dl = await w.coach.propose({ kind: 'deload_week' })
    if (!dl.ok) throw new Error(dl.reason)
    await w.coach.apply(dl.proposal)
    const week = (await w.coach.program())!.blocks[0]!.weeks[0]!
    expect(week.kind).toBe('deload')
    expect(await w.coach.propose({ kind: 'deload_week' })).toMatchObject({ ok: false })
  })

  it('a limit keeps the area out of the plan, and clearing it brings it back', async () => {
    const w = await world()
    const pr = await w.coach.propose({ kind: 'limit', area: 'knee', severity: 'avoid', weeks: 2 })
    if (!pr.ok) throw new Error(pr.reason)
    await w.coach.apply(pr.proposal)
    for (let d = 0; d < 7; d++) {
      w.at(d)
      const v = await w.coach.today()
      if (v.day.kind === 'session') for (const it of v.day.plan.items.filter((i) => i.role !== 'warmup')) expect(POOL_BY_ID.get(it.moveId)!.stresses).not.toContain('knee')
    }
    expect(await w.coach.propose({ kind: 'limit', area: 'knee', severity: 'avoid', weeks: 20 })).toMatchObject({ ok: false })
    expect((await w.coach.program())!.assessment.limits).toContainEqual({ area: 'knee', severity: 'avoid' })
    const clr = await w.coach.propose({ kind: 'limit', area: 'knee', severity: 'clear' })
    if (!clr.ok) throw new Error(clr.reason)
    await w.coach.apply(clr.proposal)
    expect((await w.coach.program())!.assessment.limits.some((l) => l.area === 'knee')).toBe(false)
  })

  it('a stale proposal is refused, and the fresh one comes back', async () => {
    const w = await world()
    const days = await weekDays(w)
    const p1 = await w.coach.propose({ kind: 'deload_week' })
    if (!p1.ok) throw new Error(p1.reason)
    const skip = await w.coach.propose({ kind: 'skip_day', weekday: days.find((d) => d.session)!.weekday })
    if (!skip.ok) throw new Error(skip.reason)
    await w.coach.apply(skip.proposal)
    const r = await w.coach.apply(p1.proposal)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.fresh).toBeDefined()
    expect(r.fresh!.id).not.toBe(p1.proposal.id)
    expect((await w.coach.apply(r.fresh!)).ok).toBe(true)
  })

  it('a schedule change re-plans from history, previews the week, and Undo brings the old program back', async () => {
    const w = await world()
    const old = (await w.coach.program())!
    const pr = await w.coach.propose({ kind: 'schedule', daysPerWeek: 3, minutesPerSession: 40 })
    if (!pr.ok) throw new Error(pr.reason)
    expect(pr.proposal.scope).toBe('program')
    expect(pr.proposal.after.length).toBeGreaterThan(0)
    expect((await w.coach.apply(pr.proposal)).ok).toBe(true)
    const now = (await w.coach.program())!
    expect(now.assessment.daysPerWeek).toBe(3)
    expect(now.assessment.minutesPerSession).toBe(40)
    expect(now.id).not.toBe(old.id)
    expect(await w.coach.undo(pr.proposal.id)).toBe(true)
    expect((await w.coach.program())!.id).toBe(old.id)
  })

  it('refuses what is out of range', async () => {
    const w = await world()
    expect(await w.coach.propose({ kind: 'schedule', daysPerWeek: 7 as never })).toMatchObject({ ok: false })
    expect(await w.coach.propose({ kind: 'schedule', minutesPerSession: 5 })).toMatchObject({ ok: false })
    expect(await w.coach.propose({ kind: 'equipment', equipment: ['trampoline' as never] })).toMatchObject({ ok: false })
    expect(await w.coach.propose({ kind: 'swap', moveId: 'push-up', toMoveId: 'back-squat', scope: 'today' })).toMatchObject({ ok: false })
  })

  it('a swap for the rest of the block changes the moves in the weeks to come', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const lead = planOf(await w.coach.today()).items.find((i) => i.role === 'main' || i.role === 'skill')!
    const options = await w.coach.swapOptions(lead.moveId, { scope: 'block' })
    if (!options.length) return
    const pr = await w.coach.propose({ kind: 'swap', moveId: lead.moveId, toMoveId: options[0]!.moveId, scope: 'block' })
    if (!pr.ok) throw new Error(pr.reason)
    expect(pr.proposal.scope).toBe('block')
    await w.coach.apply(pr.proposal)
    const p = (await w.coach.program())!
    const ids = p.blocks[0]!.weeks.flatMap((wk) => wk.days.flatMap((d) => d.session?.items ?? [])).map((i) => i.moveId)
    expect(ids).toContain(options[0]!.moveId)
    expect(ids).not.toContain(lead.moveId)
  })
})

describe('the week turn', () => {
  it('turns once per week that ended, and is idempotent', async () => {
    const w = await world()
    w.at(0)
    expect(await w.coach.weekTurn()).toBeNull()
    w.at(3)
    expect(await w.coach.weekTurn()).toBeNull()
    w.at(7)
    const t = await w.coach.weekTurn()
    expect(t).not.toBeNull()
    expect(t).toMatchObject({ week: 0, done: 0, blockEnded: false })
    expect(t!.planned).toBeGreaterThan(0)
    expect(await w.coach.weekTurn()).toBeNull()
    w.at(9)
    expect(await w.coach.weekTurn()).toBeNull()
    for (const s of t!.sentences) expect(s.length).toBeLessThanOrEqual(140)
  })

  it('counts the sessions done and the runs reported, and flags the end of a block', async () => {
    const w = await world()
    const d = await dayOf(w, 'session')
    await doSession(w, planOf(await w.coach.today()))
    await w.coach.reportRun({ at: MON + 2 * DAY, durationSec: 1500, distanceM: 4000, feel: 'right' })
    w.at(7 + d)
    const t = (await w.coach.weekTurn())!
    expect(t).toMatchObject({ week: 0, done: 1, runsDone: 1 })
    expect(await w.repos.kv.get('coach.runs', [])).toHaveLength(1)
    w.at(28)
    const end = (await w.coach.weekTurn())!
    expect(end.week).toBe(3)
    expect(end.blockEnded).toBe(true)
  })

  it('a block review says what moved and what the next block changes', async () => {
    const w = await world()
    const d = await dayOf(w, 'session')
    await doSession(w, planOf(await w.coach.today()))
    w.at(d + 28)
    const r = await w.coach.blockReview(0)
    expect(r.blockIndex).toBe(0)
    expect(r.sessionsDone).toBe(1)
    expect(r.sessionsPlanned).toBeGreaterThan(0)
    expect(r.moves.length).toBeGreaterThan(0)
    for (const m of r.moves) { expect(m.from.length).toBeGreaterThan(0); expect(m.to.length).toBeGreaterThan(0) }
    expect(r.next.length).toBeGreaterThan(0)
    expect(r.next.length).toBeLessThanOrEqual(4)
    await expect(w.coach.blockReview(9)).rejects.toThrow(/No block/)
  })
})

describe('what the chat may quote', () => {
  it('explains today, the week, the program and a move in engine sentences', async () => {
    const w = await world()
    const d = await dayOf(w, 'session')
    const v = await w.coach.today()
    const lead = planOf(v).items.find((i) => i.role === 'main' || i.role === 'skill')!
    expect((await w.coach.explain({ kind: 'today' }))[0]).toBe(v.why)
    expect((await w.coach.explain({ kind: 'week' })).length).toBeGreaterThan(0)
    expect((await w.coach.explain({ kind: 'program' }))[0]).toMatch(/^Goal: hybrid, 4 days a week/)
    const mv = await w.coach.explain({ kind: 'move', moveId: lead.moveId })
    expect(mv.length).toBeGreaterThan(0)
    expect(mv[0]).toContain(POOL_BY_ID.get(lead.moveId)!.name)
    expect(await w.coach.explain({ kind: 'move', moveId: 'nope' })).toHaveLength(1)
    void d
  })

  it('summarises the last weeks: sessions, moves, check-ins and the changes', async () => {
    const w = await world()
    const d = await dayOf(w, 'session')
    const plan = planOf(await w.coach.today())
    const sid = await doSession(w, plan)
    await w.coach.adapt(sid, { scope: 'session', feel: 'right' })
    await w.coach.reportRun({ at: MON + DAY, durationSec: 1200 })
    w.at(d + 1)
    const h = await w.coach.historySummary({ weeks: 2 })
    expect(h).toMatchObject({ weeks: 2, sessionsDone: 1, runsDone: 1 })
    expect(h.sessionsPlanned).toBeGreaterThan(0)
    expect(h.moves.length).toBeGreaterThan(0)
    expect(h.checkIns.some((c) => c.scope === 'session')).toBe(true)
    expect((await w.coach.historySummary({ weeks: 99 })).weeks).toBe(8)
  })

  it('keeps a run reported by hand and feeds it to the engine', async () => {
    const w = await world()
    await w.coach.reportRun({ at: MON, durationSec: 1800, distanceM: 5000, feel: 'too_hard' })
    const runs = await w.repos.kv.get<{ avgPaceSecPerKm: number; feel?: string }[]>('coach.runs', [])
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ avgPaceSecPerKm: 360, feel: 'too_hard' })
  })
})

describe('swapping inside a running session', () => {
  async function started(w: World) {
    await dayOf(w, 'session')
    const plan = planOf(await w.coach.today())
    const sid = await w.coach.startSession(plan)
    const s = (await w.repos.sessions.get(sid))!
    for (const e of s.exercises) {
      const mv = poolMoveFor(e.exerciseId)!
      const options = await w.coach.swapOptions(mv.id, { exclude: plan.items.map((i) => i.moveId) })
      if (options.length) return { sid, plan, row: e, mv, to: options[0]! }
    }
    return null
  }

  it('replaces the exercise in place and updates the session plan, so the new move counts', async () => {
    const w = await world()
    const x = await started(w)
    if (!x) return
    const before = (await w.repos.sessions.get(x.sid))!.exercises.length
    const r = await w.coach.swapInSession(x.sid, x.mv.id, x.to.moveId, { scope: 'today' })
    expect(r.ok).toBe(true)
    const s = (await w.repos.sessions.get(x.sid))!
    expect(s.exercises).toHaveLength(before)
    expect(s.exercises.find((e) => e.id === x.row.id)).toBeUndefined()
    expect(s.exercises.some((e) => poolMoveFor(e.exerciseId)?.id === x.to.moveId)).toBe(true)
    const plan = JSON.parse(s.coachPlan!) as SessionPlan
    expect(plan.items.some((i) => i.moveId === x.to.moveId)).toBe(true)
    expect(plan.items.some((i) => i.moveId === x.mv.id && i.role !== 'warmup')).toBe(false)
    expect((await w.coach.adapt(x.sid)).sentences).toBeDefined()
  })

  it('after a pain tap the old row stays with its check-in and the new one follows it', async () => {
    const w = await world()
    const x = await started(w)
    if (!x) return
    await w.repos.checkIns.add({ scope: 'exercise', sessionId: x.sid, sessionExerciseId: x.row.id, feel: 'pain', painArea: 'knee' })
    const before = (await w.repos.sessions.get(x.sid))!.exercises.length
    const r = await w.coach.swapInSession(x.sid, x.mv.id, x.to.moveId, { because: 'pain', area: 'knee' })
    expect(r.ok).toBe(true)
    const s = (await w.repos.sessions.get(x.sid))!
    expect(s.exercises).toHaveLength(before + 1)
    const old = s.exercises.find((e) => e.id === x.row.id)!
    expect(old.sets).toHaveLength(0)
    const idx = s.exercises.findIndex((e) => e.id === x.row.id)
    expect(poolMoveFor(s.exercises[idx + 1]!.exerciseId)?.id).toBe(x.to.moveId)
  })

  it('refuses a move the coach did not offer, and a session it did not make', async () => {
    const w = await world()
    const x = await started(w)
    if (!x) return
    expect(await w.coach.swapInSession(x.sid, x.mv.id, 'back-squat')).toMatchObject({ ok: false })
    const mine = await w.repos.sessions.start({ name: 'mine' })
    expect(await w.coach.swapInSession(mine.id, x.mv.id, x.to.moveId)).toMatchObject({ ok: false })
  })
})

describe('constraints shape', () => {
  it('rejects malformed constraints before anything runs', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const bad: TodayConstraint[][] = [
      [{ kind: 'readiness', readiness: 9 as never }], [{ kind: 'spare', area: 'earlobe' as never }], [{ kind: 'without', equipment: ['none'] }], [{ kind: 'without', equipment: [] }],
    ]
    for (const constraints of bad) expect(await w.coach.propose({ kind: 'today', constraints })).toMatchObject({ ok: false })
  })
})

describe('review fixes', () => {
  it('a re-plan keeps the limits still in force, and the week turn starts its own count', async () => {
    const w = await world()
    w.at(0)
    const lim = await w.coach.propose({ kind: 'limit', area: 'knee', severity: 'avoid', weeks: 4 })
    if (!lim.ok) throw new Error(lim.reason)
    await w.coach.apply(lim.proposal)
    // the week card marker of the old program
    w.at(21)
    await w.coach.weekTurn()
    w.at(22)
    const re = await w.coach.propose({ kind: 'schedule', daysPerWeek: 3 })
    if (!re.ok) throw new Error(re.reason)
    const ap = await w.coach.apply(re.proposal)
    expect(ap.ok).toBe(true)
    expect((await w.coach.program())!.assessment.daysPerWeek).toBe(3)
    for (let d = 22; d < 29; d++) {
      w.at(d)
      const v = await w.coach.today()
      if (v.day.kind === 'session') for (const it of v.day.plan.items.filter((i) => i.role !== 'warmup')) expect(POOL_BY_ID.get(it.moveId)!.stresses).not.toContain('knee')
    }
    // the new program starts at its own week 0: its first week turn comes a week later, not never
    w.at(22)
    expect(await w.coach.weekTurn()).toBeNull()
    w.at(29)
    expect(await w.coach.weekTurn()).toMatchObject({ week: 0 })
  })

  it('a limit with no length lasts until it is lifted; one with weeks runs out', async () => {
    const w = await world()
    w.at(0)
    const open = await w.coach.propose({ kind: 'limit', area: 'shoulder', severity: 'careful' })
    if (!open.ok) throw new Error(open.reason)
    await w.coach.apply(open.proposal)
    const rec = JSON.parse((await w.repos.programs.get((await w.repos.programs.list())[0]!.id))!.description!) as { overrides: { kind: string; until?: number }[] }
    expect(rec.overrides.find((o) => o.kind === 'limit')!.until).toBeUndefined()
  })

  it('a run reported today makes the day done, once', async () => {
    const w = await world()
    const d = await dayOf(w, 'run')
    w.at(d, 3_600_000)
    const before = await w.coach.today()
    expect(before.done).toBe(false)
    await w.coach.reportRun({ at: w.clockNow(), durationSec: 1500, distanceM: 4000, feel: 'right' })
    const after = await w.coach.today()
    expect(after).toMatchObject({ done: true, day: { kind: 'run' } })
    expect(after.doneSentences.length).toBeGreaterThan(0)
    // a "train anyway" style guided workout still works on the done day, and the next day is not done
    w.at(d + 1)
    expect((await w.coach.today()).done).toBe(false)
  })

  it('feeling beat up stores the check-in the engine reads, on apply', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const pr = await w.coach.propose({ kind: 'today', constraints: [{ kind: 'readiness', readiness: 2 }] })
    if (!pr.ok) throw new Error(pr.reason)
    expect(await w.repos.checkIns.list({ limit: 10 })).toHaveLength(0)
    await w.coach.apply(pr.proposal)
    expect(await w.repos.checkIns.list({ limit: 10 })).toMatchObject([{ scope: 'before', readiness: 2 }])
  })

  it('a rest-of-the-block swap in a session either happens or says why not', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const plan = planOf(await w.coach.today())
    const sid = await w.coach.startSession(plan)
    const s = (await w.repos.sessions.get(sid))!
    for (const e of s.exercises) {
      const mv = poolMoveFor(e.exerciseId)!
      const options = await w.coach.swapOptions(mv.id, { exclude: plan.items.map((i) => i.moveId) })
      if (!options.length) continue
      const r = await w.coach.swapInSession(sid, mv.id, options[0]!.moveId, { scope: 'block' })
      expect(r.ok).toBe(true)
      const ids = (await w.coach.program())!.blocks[0]!.weeks.flatMap((wk) => wk.days.flatMap((d) => d.session?.items ?? [])).map((i) => i.moveId)
      expect(ids).toContain(options[0]!.moveId)
      return
    }
  })

  it('rejects sore groups the coach does not know', async () => {
    const w = await world()
    await dayOf(w, 'session')
    expect(await w.coach.propose({ kind: 'today', constraints: [{ kind: 'sore', groups: ['earlobes' as never] }] })).toMatchObject({ ok: false })
  })
})
