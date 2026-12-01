// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { validateRunPlanned, type RunPlannedEvent } from '@goose/flock-events'
import { buildRunPlanned, planFingerprint } from '../runPlanned'
import { KV_PLAN_SENT, startInRunr, syncRunPlan } from '../sync'
import type { RunrLink } from '../link.types'
import { dayOf, world, type World } from './world'

const dateOf = (t: number): string => new Date(t).toISOString().slice(0, 10)

function fakeLink(o: { send?: RunrLink['send']; installed?: boolean; open?: boolean } = {}) {
  const opened: RunPlannedEvent[] = []
  const link: RunrLink = {
    installed: async () => o.installed ?? true,
    open: async (e) => { opened.push(e); return o.open ?? true },
    ...(o.send ? { send: o.send } : {}),
  }
  return { link, opened }
}

describe('the run hand-off (coach.runHandoff)', () => {
  it('on a run day: today, the coach\'s sentence as the reason, and that Monday week\'s run days', async () => {
    const w = await world()
    const d = await dayOf(w, 'run')
    w.at(d, 9 * 3_600_000)
    const h = await w.coach.runHandoff()
    expect(h).not.toBeNull()
    expect(h!.date).toBe(dateOf(w.now()))
    expect(h!.ref).toBe(`coach:${h!.date}`)
    const today = await w.coach.today()
    if (today.day.kind !== 'run') throw new Error('expected a run day')
    expect(h!.why).toBe(today.why)
    expect(h!.run).toEqual(today.day.run)
    expect(h!.week.some((x) => x.date === h!.date)).toBe(true)
    // every day in `week` is a run day of the same Monday week, in date order
    for (const x of h!.week) expect(x.date >= '2026-11-09' && x.date <= '2026-11-15').toBe(true)
    expect(h!.week.map((x) => x.date)).toEqual([...h!.week.map((x) => x.date)].sort())
  })

  it('builds an event that passes the contract: reason 1..140, week inside the Monday week, title and plan', async () => {
    const w = await world()
    w.at(await dayOf(w, 'run'), 9 * 3_600_000)
    const h = (await w.coach.runHandoff())!
    const ev = buildRunPlanned(h, w.now())!
    expect(ev).not.toBeNull()
    expect(validateRunPlanned(JSON.parse(JSON.stringify(ev))).ok).toBe(true)
    expect(ev.reason!.length).toBeLessThanOrEqual(140)
    expect(ev.title).toMatch(/run|walk|intervals|run\/walk/i)
    expect(ev.plan).toMatchObject({ kind: h.run.kind, zone: h.run.zone })
    expect(ev.id).toBe(`repr:run-plan:${h.ref}`)
    expect(ev.week!.length).toBe(h.week.length)
  })

  it('a long reason is cut to 140 characters, never rejected', () => {
    const run = { kind: 'easy' as const, durationSec: 1800, zone: 2 as const }
    const ev = buildRunPlanned({ date: '2026-11-10', ref: 'coach:2026-11-10', run, why: 'x'.repeat(300), week: [{ date: '2026-11-10', run }] }, 1)!
    expect(ev.reason).toHaveLength(140)
  })

  it('a steady run with a pace range carries an estimated distance, in the plan and in the week (runr draws km and egg sizes)', () => {
    const run = { kind: 'easy' as const, durationSec: 1800, zone: 2 as const, paceSecPerKm: [340, 380] as [number, number] }
    const ev = buildRunPlanned({ date: '2026-11-10', ref: 'coach:2026-11-10', run, week: [{ date: '2026-11-10', run }] }, 1)!
    // 1800 s over a 360 s/km midpoint = 5 km
    expect(ev.plan.distanceM).toBe(5000)
    expect(ev.week![0].distanceM).toBe(5000)
  })

  it('no pace range, or an interval session: no distance is guessed', () => {
    const plain = { kind: 'easy' as const, durationSec: 1800, zone: 2 as const }
    const ints = { kind: 'intervals' as const, durationSec: 2400, zone: 4 as const, paceSecPerKm: [300, 330] as [number, number], intervals: { reps: 5, workSec: 240, restSec: 120 } }
    const ev = buildRunPlanned({ date: '2026-11-10', ref: 'coach:2026-11-10', run: plain, week: [{ date: '2026-11-10', run: plain }, { date: '2026-11-12', run: ints }] }, 1)!
    expect(ev.plan.distanceM).toBeUndefined()
    expect(ev.week!.every((d) => d.distanceM === undefined)).toBe(true)
  })

  it('"short on time" cuts today\'s run and the event carries the cut', async () => {
    const w = await world()
    w.at(await dayOf(w, 'run'), 9 * 3_600_000)
    const before = (await w.coach.runHandoff())!
    expect(before.run.durationSec).toBe(1320)
    const proposal = await w.coach.propose({ kind: 'today', constraints: [{ kind: 'minutes', minutes: 10 }] })
    expect(proposal.ok).toBe(true)
    if (proposal.ok) await w.coach.apply(proposal.proposal)
    const after = (await w.coach.runHandoff())!
    expect(after.run.durationSec).toBe(600)
    expect(after.why).toContain('10 minutes')
    expect(after.week.find((x) => x.date === after.date)!.run.durationSec).toBe(600)
    expect(after.week.find((x) => x.date !== after.date)!.run.durationSec).toBe(1050) // the rest of the week is the program's
  })

  it('on a day that is not a run day: the next run day, no reason, and its own week', async () => {
    const w = await world()
    const start = await dayOf(w, 'session')
    w.at(start, 9 * 3_600_000)
    const h = (await w.coach.runHandoff())!
    expect(h).not.toBeNull()
    expect(h.date > dateOf(w.now())).toBe(true)
    expect(h.why).toBeUndefined()
    const ev = buildRunPlanned(h, w.now())!
    expect(ev.reason).toBeUndefined()
    expect(validateRunPlanned(JSON.parse(JSON.stringify(ev))).ok).toBe(true)
  })

  it('once today\'s run is done the next run day is offered, not today again', async () => {
    const w = await world()
    w.at(await dayOf(w, 'run'), 9 * 3_600_000)
    const first = (await w.coach.runHandoff())!
    await w.coach.reportRun({ at: w.now(), durationSec: 1800, distanceM: 5000 })
    const next = (await w.coach.runHandoff())!
    expect(next.date).toBe('2026-11-10')
    expect(next.date > first.date).toBe(true)
    expect(next.why).toBeUndefined()
    // the week still lists Monday's run, so runr can draw it
    expect(next.week.map((x) => x.date)).toEqual(['2026-11-09', '2026-11-10'])
  })

  it('no coach program: nothing to hand over', async () => {
    const { setup } = await import('../../data/__tests__/helpers')
    const { createCoachM2 } = await import('../../coach/m2')
    const { repos } = await setup()
    const coach = createCoachM2(repos, { now: () => 1_700_000_000_000, utcOffsetMin: 0 })
    expect(await coach.runHandoff()).toBeNull()
  })
})

describe('sending it', () => {
  async function onRunDay(): Promise<World> {
    const w = await world()
    w.at(await dayOf(w, 'run'), 9 * 3_600_000)
    return w
  }

  it('"Start in Runr" opens Runr with the plan as it stands', async () => {
    const w = await onRunDay()
    const { link, opened } = fakeLink()
    expect(await startInRunr({ coach: w.coach, link }, w.now())).toBe(true)
    expect(opened).toHaveLength(1)
    expect(opened[0]).toMatchObject({ type: 'repr.run.planned', source: 'repr', date: dateOf(w.now()) })
  })

  it('"Start in Runr" reports a Runr that did not open', async () => {
    const w = await onRunDay()
    expect(await startInRunr({ coach: w.coach, link: fakeLink({ open: false }).link }, w.now())).toBe(false)
  })

  it('sends quietly only when a transport exists, only when installed, and only when the plan changed', async () => {
    const w = await onRunDay()
    const sent: RunPlannedEvent[] = []
    const deps = (link: RunrLink) => ({ coach: w.coach, link, kv: w.repos.kv })

    expect(await syncRunPlan(deps(fakeLink().link), w.now())).toBe('no-transport')
    const send = async (e: RunPlannedEvent) => { sent.push(e); return 'delivered' as const }
    expect(await syncRunPlan(deps(fakeLink({ send, installed: false }).link), w.now())).toBe('not-installed')
    expect(sent).toHaveLength(0)

    const { link } = fakeLink({ send })
    expect(await syncRunPlan(deps(link), w.now())).toBe('sent')
    expect(await syncRunPlan(deps(link), w.now() + 60_000)).toBe('unchanged') // same plan, new issuedAt
    expect(sent).toHaveLength(1)
    expect(await w.repos.kv.get(KV_PLAN_SENT, '')).toBe(planFingerprint(sent[0]!))

    // the person shortens the run: a different plan goes out
    const p = await w.coach.propose({ kind: 'today', constraints: [{ kind: 'minutes', minutes: 10 }] })
    if (p.ok) await w.coach.apply(p.proposal)
    expect(await syncRunPlan(deps(link), w.now() + 120_000)).toBe('sent')
    expect(sent.map((e) => e.plan.durationSec)).toEqual([1320, 600])
  })

  it('a rejected send stays unsent and is tried again next time', async () => {
    const w = await onRunDay()
    let verdict: 'rejected' | 'delivered' = 'rejected'
    const link = fakeLink({ send: async () => verdict }).link
    const deps = { coach: w.coach, link, kv: w.repos.kv }
    expect(await syncRunPlan(deps, w.now())).toBe('rejected')
    verdict = 'delivered'
    expect(await syncRunPlan(deps, w.now() + 1000)).toBe('sent')
  })
})
