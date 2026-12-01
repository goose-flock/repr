// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The engine behind the Goosie tools. Draft sessions, retyped days, away weeks, check-in causes,
// the interview and the first program, usable moves, and the careful shoulder at read time.
import { describe, expect, it } from 'vitest'
import { bundledCatalog } from '../../data/catalog/bundled'
import { loadCatalog } from '../../data/catalog/loader'
import { seedExercises } from '../../data/catalog/seed'
import { setup } from '../../data/__tests__/helpers'
import { createCoachM2, type TodayView } from '../m2'
import { POOL_BY_ID } from '../pool'
import type { Assessment, Equipment, Goal, SessionPlan } from '../types'

const MON = Date.UTC(2026, 10, 9, 7)
const DAY = 86_400_000

const gym: Assessment = {
  level: 'intermediate', equipment: ['none', 'barbell', 'rack', 'bench', 'dumbbells', 'pullup_bar'], daysPerWeek: 4, minutesPerSession: 60, limits: [],
  benchmarks: [{ moveId: 'bench-press', reps: 5, loadKg: 90, at: MON }],
}
const hybrid: Assessment = {
  level: 'intermediate', equipment: ['rings', 'pullup_bar', 'jump_rope'], daysPerWeek: 4, minutesPerSession: 50, limits: [],
  benchmarks: [
    { moveId: 'handstand-push-up', reps: 5, at: MON }, { moveId: 'ring-pull-up', reps: 8, at: MON }, { moveId: 'ring-dip', reps: 8, at: MON },
    { moveId: 'bodyweight-squat', reps: 30, at: MON }, { moveId: 'plank', holdSec: 60, at: MON },
  ],
  run: { continuousMin: 20, weeklyMin: 40, easyPaceSecPerKm: 360 },
}

async function world(goal: Goal = { archetype: 'strength' }, assessment: Assessment = gym, opts: { plan?: boolean } = {}) {
  const { repos } = await setup()
  await seedExercises(repos.exercises, await loadCatalog({ bundled: bundledCatalog }))
  let clock = MON
  const coach = createCoachM2(repos, { now: () => clock, utcOffsetMin: 0 })
  if (opts.plan !== false) await coach.plan(goal, assessment, { seed: 7 })
  return { repos, coach, now: () => clock, at: (d: number, ms = 0) => { clock = MON + d * DAY + ms } }
}
type World = Awaited<ReturnType<typeof world>>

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
const work = (p: SessionPlan) => p.items.filter((i) => i.role !== 'warmup')
const patternsOf = (p: SessionPlan) => work(p).map((i) => POOL_BY_ID.get(i.moveId)!.pattern)
const must = async <T extends { ok: boolean }>(r: Promise<T>): Promise<Extract<T, { ok: true }>> => {
  const x = await r
  if (!x.ok) throw new Error(JSON.stringify(x))
  return x as Extract<T, { ok: true }>
}

/** Do a session as planned and finish it; returns its id. */
async function doSession(w: World, plan: SessionPlan, over: { reps?: number; weightKg?: number } = {}): Promise<string> {
  const sid = await w.coach.startSession(plan)
  for (const e of (await w.repos.sessions.get(sid))!.exercises) {
    for (const st of e.sets) await w.repos.sessions.completeSet(st.id, { reps: over.reps ?? 5, durationSec: 30, ...(over.weightKg ? { weightKg: over.weightKg } : {}) })
  }
  await w.repos.sessions.finish(sid, { completedAt: w.now() + 3_000_000 })
  return sid
}

describe('draft_session: no moves', () => {
  it('a rest day becomes a guided workout of the asked focus, with a card and Undo', async () => {
    const w = await world()
    await dayOf(w, 'rest')
    const pr = await must(w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 40 }))
    expect(pr.proposal).toMatchObject({ scope: 'today', label: 'TODAY · PROPOSED' })
    expect(pr.proposal.rows!.length).toBeGreaterThan(0)
    expect(pr.proposal.title).toMatch(/, \d+ min$/)
    expect((await w.coach.apply(pr.proposal)).ok).toBe(true)
    const v = await w.coach.today()
    expect(v.generated).toBe(true)
    expect(planOf(v).estMin).toBeLessThanOrEqual(40)
    // an upper-body focus keeps legs out
    for (const p of patternsOf(planOf(v))) expect(['squat', 'hinge', 'lunge']).not.toContain(p)
    expect(await w.coach.undo(pr.proposal.id)).toBe(true)
    expect((await w.coach.today()).day.kind).toBe('rest')
  })

  it('a planned session is reworked under the minutes, as before', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const base = planOf(await w.coach.today())
    const pr = await must(w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 20 }))
    await w.coach.apply(pr.proposal)
    expect(planOf(await w.coach.today()).estMin).toBeLessThan(base.estMin)
  })

  it('refuses minutes out of range, and nothing to change', async () => {
    const w = await world()
    await dayOf(w, 'session')
    expect(await w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 5 })).toMatchObject({ ok: false })
    expect(await w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 120 })).toMatchObject({ ok: false })
  })

  it('needs a program', async () => {
    const w = await world(undefined, undefined, { plan: false })
    expect(await w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 40 })).toMatchObject({ ok: false })
  })
})

describe('draft_session: the model composes, the engine sets the numbers', () => {
  const moves = [
    { moveId: 'bench-press', role: 'main' as const },
    { moveId: 'pull-up', role: 'main' as const },
    { moveId: 'plank', role: 'finisher' as const },
  ]

  it('builds rows from the engine: sets, reps and a load for the lift, finisher last', async () => {
    const w = await world()
    await dayOf(w, 'rest')
    const pr = await must(w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 50, moves }))
    await w.coach.apply(pr.proposal)
    const p = planOf(await w.coach.today())
    expect(work(p).map((i) => i.moveId)).toEqual(['bench-press', 'pull-up', 'plank'])
    const bench = work(p)[0]!
    expect(bench.sets).toBeGreaterThan(0)
    expect(bench.reps).toBeDefined()
    expect(bench.loadKg).toBeDefined()
    expect(p.estMin).toBeLessThanOrEqual(50)
    expect(p.explanation?.text.length).toBeLessThanOrEqual(140)
    expect(pr.proposal.rows!.map((r) => r.moveId)).toEqual(['bench-press', 'pull-up', 'plank'])
    expect(pr.proposal.rows![0]!.figure).toMatch(/^\d+ × .*KG$/)
  })

  it('the same request builds the same session', async () => {
    const w = await world()
    await dayOf(w, 'rest')
    const a = await must(w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 50, moves }))
    const b = await must(w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 50, moves }))
    expect(a.proposal.rows).toEqual(b.proposal.rows)
    expect(a.proposal.id).toBe(b.proposal.id)
  })

  it('the person\'s own numbers are used as given', async () => {
    const w = await world()
    await dayOf(w, 'rest')
    const pr = await must(w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 60, moves: [{ moveId: 'bench-press', role: 'main', user: { sets: 5, reps: 5, loadKg: 80 } }, { moveId: 'pull-up', role: 'accessory' }] }))
    await w.coach.apply(pr.proposal)
    const bench = work(planOf(await w.coach.today()))[0]!
    expect(bench).toMatchObject({ moveId: 'bench-press', sets: 5, reps: [5, 5], loadKg: 80 })
  })

  it('a typed load far above the best still makes a card, with a warning and the best named', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const base = planOf(await w.coach.today())
    // a finished coached session with bench press at 92.5 kg x 5 is the person's best
    await doSession(w, { ...base, id: 'seed', items: [{ moveId: 'bench-press', role: 'main', sets: 3, reps: [5, 5], loadKg: 92.5, rir: 2, restSec: 120 }] }, { reps: 5, weightKg: 92.5 })
    w.at(await dayOf(w, 'rest', 0), 10 * 3_600_000)
    const pr = await must(w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 50, moves: [{ moveId: 'bench-press', role: 'main', user: { sets: 5, reps: 5, loadKg: 140 } }] }))
    expect(pr.proposal.warning).toBe('Above your usual jump; best is 92.5 kg × 5')
    await w.coach.apply(pr.proposal)
    expect(work(planOf(await w.coach.today()))[0]!.loadKg).toBe(140)
    // a normal step has no warning
    const ok = await must(w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 50, moves: [{ moveId: 'bench-press', role: 'main', user: { loadKg: 95 } }] }))
    expect(ok.proposal.warning).toBeUndefined()
  })

  it('a plan_program anchor far above the best gets the same warning as a draft (S6)', async () => {
    const w = await world()
    await dayOf(w, 'session')
    const base = planOf(await w.coach.today())
    await doSession(w, { ...base, id: 'seed', items: [{ moveId: 'bench-press', role: 'main', sets: 3, reps: [5, 5], loadKg: 92.5, rir: 2, restSec: 120 }] }, { reps: 5, weightKg: 92.5 })
    const high = await must(w.coach.propose({ kind: 'replan', anchors: [{ moveId: 'bench-press', reps: 5, loadKg: 140 }] }))
    expect(high.proposal.warning).toBe('Above your usual jump; best is 92.5 kg × 5')
    const ok = await must(w.coach.propose({ kind: 'replan', anchors: [{ moveId: 'bench-press', reps: 5, loadKg: 95 }] }))
    expect(ok.proposal.warning).toBeUndefined()
    // a lift with no best has nothing to compare with
    const none = await must(w.coach.propose({ kind: 'replan', anchors: [{ moveId: 'back-squat', reps: 5, loadKg: 140 }] }))
    expect(none.proposal.warning).toBeUndefined()
  })

  it('refuses ids that are not usable, loads on moves with none, and a move listed twice', async () => {
    const w = await world()
    await dayOf(w, 'rest')
    const bad = (moves: never[]) => w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 40, moves })
    expect(await bad([{ moveId: 'totally-made-up', role: 'main' }] as never)).toMatchObject({ ok: false })
    expect(await bad([{ moveId: 'ring-dip', role: 'main' }] as never)).toMatchObject({ ok: false })          // no rings in this gym
    expect(await bad([{ moveId: 'plank', role: 'main', user: { loadKg: 20 } }] as never)).toMatchObject({ ok: false })
    expect(await bad([{ moveId: 'push-up', role: 'main' }, { moveId: 'push-up', role: 'accessory' }] as never)).toMatchObject({ ok: false })
  })

  it('"without" and "spare" keep their promise', async () => {
    const w = await world()
    await dayOf(w, 'rest')
    expect(await w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 40, moves: [{ moveId: 'bench-press', role: 'main' }], constraints: [{ kind: 'without', equipment: ['barbell'] }] })).toMatchObject({ ok: false })
    expect(await w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 40, moves: [{ moveId: 'bench-press', role: 'main' }], constraints: [{ kind: 'spare', area: 'shoulder' }] })).toMatchObject({ ok: false })
  })

  it('a careful shoulder keeps overhead pushes out of the list the model may name', async () => {
    const w = await world()
    await dayOf(w, 'rest')
    const lim = await must(w.coach.propose({ kind: 'limit', area: 'shoulder', severity: 'careful' }))
    await w.coach.apply(lim.proposal)
    const ids = (await w.coach.usableMoves()).flatMap((g) => g.ids)
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) expect(POOL_BY_ID.get(id)!.pattern).not.toBe('v_push')
    expect(await w.coach.propose({ kind: 'draft', focus: 'upper', minutes: 40, moves: [{ moveId: 'overhead-press', role: 'main' }] })).toMatchObject({ ok: false })
  })
})

describe('usable moves', () => {
  it('lists pool ids by pattern, only what the equipment and the limits allow', async () => {
    const w = await world(undefined, hybrid, {})
    const groups = await w.coach.usableMoves()
    expect(groups.length).toBeGreaterThan(0)
    const allowed = new Set<Equipment>(['none', 'rings', 'pullup_bar', 'jump_rope'])
    for (const g of groups) for (const id of g.ids) {
      const m = POOL_BY_ID.get(id)!
      expect(m.pattern).toBe(g.pattern)
      for (const e of m.equipment) expect(allowed.has(e), `${id} needs ${e}`).toBe(true)
    }
    expect(groups.flatMap((g) => g.ids).join(' ').length).toBeLessThan(3_000)
  })

  it('has the main lifts before there is a program', async () => {
    const w = await world(undefined, undefined, { plan: false })
    const groups = await w.coach.usableMoves()
    expect(groups.flatMap((g) => g.ids).length).toBeGreaterThan(10)
  })
})

describe('retype_day', () => {
  it('a strength day becomes a push day for the rest of the block, and Undo puts it back', async () => {
    const w = await world()
    w.at(0)
    const days = (await w.coach.program())!.blocks[0]!.weeks[0]!.days.filter((d) => d.session)
    const target = days.find((d) => (d.session!.items.some((i) => POOL_BY_ID.get(i.moveId)!.pattern === 'squat') ? false : true)) ?? days[0]!
    const before = JSON.stringify((await w.coach.program())!.blocks[0]!.weeks[1]!.days.find((d) => d.weekday === target.weekday))
    const pr = await must(w.coach.propose({ kind: 'retype_day', weekday: target.weekday, focus: 'push' }))
    expect(pr.proposal).toMatchObject({ scope: 'block', label: 'WEEK · PROPOSED' })
    expect(pr.proposal.week).toHaveLength(7)
    await w.coach.apply(pr.proposal)
    const p = (await w.coach.program())!
    for (const wi of [0, 1, 2]) {
      const d = p.blocks[0]!.weeks[wi]!.days.find((x) => x.weekday === target.weekday)!
      for (const it of d.session!.items.filter((i) => i.role !== 'warmup')) expect(['h_push', 'v_push']).toContain(POOL_BY_ID.get(it.moveId)!.pattern)
      expect(d.session!.estMin).toBeGreaterThan(0)
    }
    expect(await w.coach.undo(pr.proposal.id)).toBe(true)
    expect(JSON.stringify((await w.coach.program())!.blocks[0]!.weeks[1]!.days.find((d) => d.weekday === target.weekday))).toBe(before)
  })

  it('refuses a rest day', async () => {
    const w = await world()
    w.at(0)
    const rest = (await w.coach.program())!.blocks[0]!.weeks[0]!.days.find((d) => !d.session && !d.run)!
    expect(await w.coach.propose({ kind: 'retype_day', weekday: rest.weekday, focus: 'upper' })).toMatchObject({ ok: false })
  })
})

describe('away', () => {
  it('rebuilds next week\'s sessions for the equipment there, caps the dumbbells, keeps runs, and says when the usual program is back', async () => {
    const w = await world({ archetype: 'hybrid' }, { ...gym, equipment: ['none', 'barbell', 'rack', 'bench', 'dumbbells', 'pullup_bar'], daysPerWeek: 5 })
    w.at(0)
    const prog0 = (await w.coach.program())!
    const runsBefore = prog0.blocks[0]!.weeks[1]!.days.filter((d) => d.run).map((d) => JSON.stringify(d.run))
    const pr = await must(w.coach.propose({ kind: 'away', from: '2026-11-16', to: '2026-11-22', equipment: ['none', 'dumbbells', 'bench'], dumbbellMaxKg: 20 }))
    expect(pr.proposal.label).toBe('NEXT WEEK · PROPOSED')
    expect(pr.proposal.note).toBe('Your usual program comes back on 23 November.')
    expect(pr.proposal.week).toHaveLength(7)
    await w.coach.apply(pr.proposal)
    const p = (await w.coach.program())!
    const wk = p.blocks[0]!.weeks[1]!
    const allowed = new Set<string>(['none', 'dumbbells', 'bench'])
    for (const d of wk.days) for (const it of d.session?.items ?? []) {
      const m = POOL_BY_ID.get(it.moveId)!
      for (const e of m.equipment) expect(allowed.has(e), `${it.moveId} needs ${e}`).toBe(true)
      if (m.equipment.includes('dumbbells') && typeof it.loadKg === 'number') expect(it.loadKg).toBeLessThanOrEqual(20)
    }
    expect(wk.days.filter((d) => d.run).map((d) => JSON.stringify(d.run))).toEqual(runsBefore)
    // the week after is the usual one
    expect(JSON.stringify(p.blocks[0]!.weeks[2]!)).toBe(JSON.stringify(prog0.blocks[0]!.weeks[2]!))
    expect(await w.coach.undo(pr.proposal.id)).toBe(true)
    expect(JSON.stringify((await w.coach.program())!.blocks[0]!.weeks[1]!)).toBe(JSON.stringify(prog0.blocks[0]!.weeks[1]!))
  })

  it('today inside the window says so, and holds no equipment the trip does not have', async () => {
    const w = await world()
    const pr = await must(w.coach.propose({ kind: 'away', from: '2026-11-09', to: '2026-11-15', equipment: ['none', 'dumbbells', 'bench'], dumbbellMaxKg: 16 }))
    await w.coach.apply(pr.proposal)
    const d = await dayOf(w, 'session')
    const v = await w.coach.today()
    expect(v.changes.some((c) => c.startsWith('Away until 15 November'))).toBe(true)
    for (const it of work(planOf(v))) for (const e of POOL_BY_ID.get(it.moveId)!.equipment) expect(['none', 'dumbbells', 'bench']).toContain(e)
    expect(d).toBeGreaterThanOrEqual(0)
  })

  it('refuses bad dates, a trip that is over, a long trip and no equipment', async () => {
    const w = await world()
    const bad = (o: object) => w.coach.propose({ kind: 'away', from: '2026-11-16', to: '2026-11-22', equipment: ['dumbbells'], ...o } as never)
    expect(await bad({ from: 'next monday' })).toMatchObject({ ok: false })
    expect(await bad({ from: '2026-11-22', to: '2026-11-16' })).toMatchObject({ ok: false })
    expect(await bad({ from: '2026-10-01', to: '2026-10-05' })).toMatchObject({ ok: false })
    expect(await bad({ to: '2027-03-01' })).toMatchObject({ ok: false })
    expect(await bad({ equipment: [] })).toMatchObject({ ok: false })
    expect(await bad({ dumbbellMaxKg: 0 })).toMatchObject({ ok: false })
  })
})

describe('check-in causes', () => {
  async function hardSession(w: World) {
    await dayOf(w, 'session')
    const plan = planOf(await w.coach.today())
    const sid = await doSession(w, plan, { reps: 3 })
    const lead = work(plan)[0]!
    return { sid, plan, lead }
  }

  it('a bad day keeps the weight and says so in one sentence; a cause row is stored', async () => {
    const w = await world()
    const { sid, lead } = await hardSession(w)
    const r = await w.coach.recordCheckin({ sessionId: sid, moveId: lead.moveId, cause: 'bad_day' })
    expect(r.sentences).toHaveLength(1)
    expect(r.sentences[0]).toMatch(/^Next time .* stays /)
    expect(r.sentences[0]).toMatch(/One bad day doesn't move the plan\.$/)
    expect(r.sentences[0]!.length).toBeLessThanOrEqual(140)
    const rows = await w.repos.checkIns.list({ sessionId: sid })
    expect(rows.some((c) => c.notes === `cause:bad_day;move:${lead.moveId}`)).toBe(true)
    // the cause row is not a tap: no screen that reads taps sees a feel on it
    expect(rows.find((c) => c.notes?.startsWith('cause:'))!.feel).toBeUndefined()
  })

  it('a bad day takes the session\'s "too hard" out of the fatigue count and the set cut', async () => {
    const w = await world()
    const { sid } = await hardSession(w)
    await w.repos.checkIns.add({ scope: 'session', sessionId: sid, feel: 'too_hard', at: w.now() + 3_000_000 })
    const before = await w.coach.adapt(sid)
    expect(before.adaptations.some((a) => a.kind === 'sets')).toBe(true)
    await w.coach.recordCheckin({ sessionId: sid, cause: 'sleep' })
    const after = await w.coach.adapt(sid)
    expect(after.adaptations.some((a) => a.kind === 'sets')).toBe(false)
  })

  it('too heavy excuses nothing: the rules that were already there answer', async () => {
    const w = await world()
    const { sid, lead } = await hardSession(w)
    await w.repos.checkIns.add({ scope: 'session', sessionId: sid, feel: 'too_hard', at: w.now() + 3_000_000 })
    const r = await w.coach.recordCheckin({ sessionId: sid, moveId: lead.moveId, cause: 'too_heavy' })
    expect(r.sentences.length).toBeGreaterThan(0)
    expect((await w.coach.adapt(sid)).adaptations.some((a) => a.kind === 'sets')).toBe(true)
  })

  it('too light is stored as a too-easy tap', async () => {
    const w = await world()
    const { sid, lead } = await hardSession(w)
    await w.coach.recordCheckin({ sessionId: sid, moveId: lead.moveId, cause: 'too_light' })
    const rows = await w.repos.checkIns.list({ sessionId: sid })
    expect(rows.some((c) => c.scope === 'exercise' && c.feel === 'too_easy')).toBe(true)
  })

  it('the model\'s record_checkin is a confirm-only card, and Undo takes the cause away', async () => {
    const w = await world()
    const { sid, lead } = await hardSession(w)
    const pr = await must(w.coach.propose({ kind: 'checkin', sessionId: sid, moveId: lead.moveId, cause: 'stress' }))
    expect(pr.proposal.confirmOnly).toBe(true)
    expect(await w.repos.checkIns.list({ sessionId: sid })).toHaveLength(0)
    expect((await w.coach.apply(pr.proposal)).ok).toBe(true)
    expect((await w.repos.checkIns.list({ sessionId: sid })).some((c) => c.notes?.startsWith('cause:stress'))).toBe(true)
    expect(await w.coach.undo(pr.proposal.id)).toBe(true)
    expect((await w.repos.checkIns.list({ sessionId: sid })).some((c) => c.notes?.startsWith('cause:stress'))).toBe(false)
  })

  it('takes the exercise id the Finish screen logged (catalog id or ladder step) and stores the pool move id', async () => {
    const w = await world()
    const { sid, lead } = await hardSession(w)
    const ids = [lead.catalogId, lead.ladder ? `step:${lead.ladder.stepKey}` : undefined, lead.moveId].filter((x): x is string => !!x)
    const logged = (await w.repos.sessions.get(sid))!.exercises.find((e) => ids.includes(e.exerciseId))!.exerciseId
    const r = await w.coach.recordCheckin({ sessionId: sid, moveId: logged, cause: 'bad_day' })
    expect(r.sentences).toHaveLength(1)
    expect((await w.repos.checkIns.list({ sessionId: sid })).some((c) => c.notes === `cause:bad_day;move:${lead.moveId}`)).toBe(true)
    const pr = await must(w.coach.propose({ kind: 'checkin', sessionId: sid, moveId: logged, cause: 'sleep' }))
    expect(pr.proposal.request).toMatchObject({ moveId: lead.moveId })
    // the coach exposes the mapping the Finish check-in context uses, so the model is given the pool id
    expect(w.coach.poolMoveId(logged)).toBe(lead.moveId)
    expect(w.coach.poolMoveId(lead.moveId)).toBe(lead.moveId)
    expect(w.coach.poolMoveId('nothing-known')).toBe('nothing-known')
  })

  it('refuses a session or an exercise that is not the coach\'s', async () => {
    const w = await world()
    const { sid } = await hardSession(w)
    await expect(w.coach.recordCheckin({ sessionId: 'nope', cause: 'ill' })).rejects.toThrow()
    await expect(w.coach.recordCheckin({ sessionId: sid, moveId: 'rower', cause: 'ill' })).rejects.toThrow()
    expect(await w.coach.propose({ kind: 'checkin', sessionId: 'nope', cause: 'ill' })).toMatchObject({ ok: false })
  })
})

describe('the interview and the first program', () => {
  const first = {
    kind: 'replan' as const, goal: { archetype: 'hybrid' as const },
    assessment: { level: 'intermediate' as const, equipment: ['none', 'barbell', 'rack', 'bench', 'dumbbells', 'pullup_bar'] as Equipment[], daysPerWeek: 4 as const, minutesPerSession: 55 },
    anchors: [{ moveId: 'bench-press', reps: 5, loadKg: 80 }],
  }

  it('a limit agreed before there is a program is kept for it; plan_program makes the first program with it', async () => {
    const w = await world(undefined, undefined, { plan: false })
    const lim = await must(w.coach.propose({ kind: 'limit', area: 'shoulder', severity: 'careful' }))
    await w.coach.apply(lim.proposal)
    expect(await w.coach.hasProgram()).toBe(false)
    const pr = await must(w.coach.propose({ ...first, favourites: ['pull-up'], avoidMoves: ['chin-up'] }))
    expect(pr.proposal).toMatchObject({ scope: 'program', label: 'PROGRAM · PROPOSED', title: 'Hybrid strength, 4 weeks', note: 'Your lifts are a starting guess. Week 1 checks them.' })
    expect(pr.proposal.week).toHaveLength(7)
    expect(pr.proposal.rows!.length).toBeGreaterThan(0)
    expect((await w.coach.apply(pr.proposal)).ok).toBe(true)
    const p = (await w.coach.program())!
    expect(p.assessment.limits).toContainEqual({ area: 'shoulder', severity: 'careful' })
    expect(p.assessment.benchmarks).toContainEqual({ moveId: 'bench-press', reps: 5, loadKg: 80, at: MON })
    expect(p.assessment.favourites).toEqual(['pull-up'])
    const ids = p.blocks.flatMap((b) => b.weeks.flatMap((wk) => wk.days.flatMap((d) => d.session?.items ?? []))).map((i) => i.moveId)
    expect(ids).not.toContain('chin-up')
    for (const id of ids) expect(POOL_BY_ID.get(id)!.pattern).not.toBe('v_push')
    // the pending limit was taken in, not left to apply twice
    expect((await w.coach.propose({ kind: 'limit', area: 'shoulder', severity: 'careful' })).ok).toBe(true)
  })

  it('needs the five answers, and Undo takes the first program away', async () => {
    const w = await world(undefined, undefined, { plan: false })
    expect(await w.coach.propose({ kind: 'replan', goal: { archetype: 'hybrid' }, assessment: { level: 'beginner' } })).toMatchObject({ ok: false })
    expect(await w.coach.propose({ ...first, favourites: ['pull-up'], avoidMoves: ['pull-up'] })).toMatchObject({ ok: false })
    expect(await w.coach.propose({ ...first, anchors: [{ moveId: 'bench-press', reps: 0 }] })).toMatchObject({ ok: false })
    const pr = await must(w.coach.propose(first))
    await w.coach.apply(pr.proposal)
    expect(await w.coach.hasProgram()).toBe(true)
    expect(await w.coach.undo(pr.proposal.id)).toBe(true)
    expect(await w.coach.hasProgram()).toBe(false)
  })

  it('on an existing program the interview fields re-plan it: anchors become benchmarks, avoided moves go', async () => {
    const w = await world()
    const pr = await must(w.coach.propose({ kind: 'replan', anchors: [{ moveId: 'back-squat', reps: 5, loadKg: 100 }], avoidMoves: ['pull-up'] }))
    await w.coach.apply(pr.proposal)
    const p = (await w.coach.program())!
    expect(p.assessment.benchmarks.some((b) => b.moveId === 'back-squat' && b.loadKg === 100)).toBe(true)
    expect(p.assessment.benchmarks.some((b) => b.moveId === 'bench-press')).toBe(true)
    expect(p.assessment.avoidMoves).toEqual(['pull-up'])
  })
})

describe('the careful shoulder, on a program made before it', () => {
  it('Today and the week show no overhead push, and Today says why', async () => {
    const w = await world({ archetype: 'hybrid' }, hybrid, {})
    const lim = await must(w.coach.propose({ kind: 'limit', area: 'shoulder', severity: 'careful' }))
    await w.coach.apply(lim.proposal)
    let said = false
    for (let d = 0; d < 7; d++) {
      w.at(d)
      const v = await w.coach.today()
      if (v.day.kind !== 'session') continue
      expect(patternsOf(v.day.plan)).not.toContain('v_push')
      if (v.changes.includes('No overhead pressing while the shoulder limit is on.')) said = true
    }
    expect(said).toBe(true)
    const p = (await w.coach.program())!
    for (const wk of p.blocks[0]!.weeks) for (const d of wk.days) if (d.session) expect(patternsOf(d.session)).not.toContain('v_push')
  })

  it('the note is not a change the person asked for: "short on time" that changes nothing is still refused', async () => {
    const w = await world({ archetype: 'hybrid' }, hybrid, {})
    await w.coach.apply((await must(w.coach.propose({ kind: 'limit', area: 'shoulder', severity: 'careful' }))).proposal)
    await dayOf(w, 'session')
    expect(await w.coach.propose({ kind: 'today', constraints: [{ kind: 'minutes', minutes: 120 }] })).toMatchObject({ ok: false })
  })
})

describe('history carries runs', () => {
  it('lists the last 14 days of runs with where each came from', async () => {
    const w = await world({ archetype: 'hybrid' }, hybrid, {})
    w.at(3)
    await w.coach.reportRun({ at: MON + 2 * DAY, durationSec: 1800, distanceM: 5000, feel: 'right' })
    await w.coach.reportRun({ at: MON + 3 * DAY - 3_600_000, durationSec: 2400, distanceM: 6400, origin: { source: 'runr', externalId: 'r1' } })
    const h = await w.coach.historySummary({ weeks: 2 })
    expect(h.runs).toHaveLength(2)
    expect(h.runs![0]).toMatchObject({ from: 'runr', km: 6.4, minutes: 40 })
    expect(h.runs![1]).toMatchObject({ from: 'repr', km: 5, minutes: 30, feel: 'right' })
  })
})
