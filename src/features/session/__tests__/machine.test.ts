// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import {
  activeSlots, buildPlan, collapsedSummary, currentBlock, currentLabel, currentSlot, initialUi, intervalRemaining, isFinished,
  isDoubleTap, nextBlockPosition, phaseOf, reorderNext, restOverText, restRemaining, slabModel, slotName, step,
} from '../machine'
import { drive, setup, settings, type World } from './helpers'

async function ex(w: World, name: string, measurementType: 'weight_and_reps' | 'bodyweight_reps' | 'duration_only' | 'distance_and_duration' = 'weight_and_reps') {
  return (await w.repos.exercises.createCustom({ name, measurementType })).id
}

/** Squat 4x5 @100, ring dips + pull-ups superset x3, jump rope intervals 3 x 1:00/0:30, a 5 km run. */
async function fullWorkout(w: World) {
  const squat = await ex(w, 'Barbell back squat')
  const dips = await ex(w, 'Ring dips', 'bodyweight_reps')
  const pulls = await ex(w, 'Ring pull-ups', 'bodyweight_reps')
  const rope = await ex(w, 'Jump rope', 'duration_only')
  const run = await ex(w, 'Run', 'distance_and_duration')
  const workout = await w.repos.workouts.save({
    name: 'Full',
    blocks: [
      { type: 'straight', exercises: [{ exerciseId: squat, sets: 4, repsMin: 5, loadKg: 100, restSec: 150 }] },
      { type: 'superset', rounds: 3, restBetweenRoundsSec: 60, exercises: [{ exerciseId: dips, sets: 3, repsMin: 8 }, { exerciseId: pulls, sets: 3, repsMin: 6 }] },
      { type: 'interval', exercises: [{ exerciseId: rope, sets: 3, workSec: 60, restAfterSec: 30 }] },
      { type: 'run', exercises: [{ exerciseId: run, sets: 1, distanceM: 5000 }] },
    ],
  })
  const session = await w.repos.sessions.start({ workoutId: workout.id })
  return { squat, dips, pulls, rope, run, workout, session }
}

const T0 = 1_800_000_000_000

describe('plan', () => {
  it('builds blocks, rounds, labels and headers from a started workout', async () => {
    const w = await setup()
    const f = await fullWorkout(w)
    const plan = buildPlan(f.session, { workout: f.workout, defaultRestSec: 90 })
    expect(plan.blocks.map((b) => b.kind)).toEqual(['straight', 'superset', 'interval', 'run'])
    expect(plan.blocks.map((b) => b.header)).toEqual([
      '01 · STRAIGHT SETS · 4 × 5',
      '02 · SUPERSET · 3 ROUNDS',
      '03 · INTERVALS · 3 × 1:00 / 0:30',
      'RUN · 5 KM · IN RUNR',
    ])
    expect(plan.blocks[1].title).toBe('Ring dips + Ring pull-ups')
    expect(plan.blocks[1].slots.map((s) => s.label)).toEqual(['1A', '1B', '2A', '2B', '3A', '3B'])
    expect(plan.blocks[0].slots.map((s) => s.label)).toEqual(['1', '2', '3', '4'])
  })

  it('rest: per set in straight, none from A to B, round rest after B, none in intervals', async () => {
    const w = await setup()
    const f = await fullWorkout(w)
    const plan = buildPlan(f.session, { workout: f.workout, defaultRestSec: 90 })
    expect(plan.blocks[0].slots.map((s) => s.restAfterSec)).toEqual([150, 150, 150, 150])
    expect(plan.blocks[1].slots.map((s) => s.restAfterSec)).toEqual([0, 60, 0, 60, 0, 60])
    expect(plan.blocks[2].slots.every((s) => s.restAfterSec === 0)).toBe(true)
    expect(plan.blocks[2]).toMatchObject({ workSec: 60, restSec: 30 })
  })

  it('an exercise added mid-session never merges into the template block', async () => {
    const w = await setup()
    const f = await fullWorkout(w)
    const extra = await ex(w, 'Face pull')
    await w.repos.sessions.addExercise(f.session.id, extra, { sets: 2, blockPosition: nextBlockPosition(f.session) })
    const s = (await w.repos.sessions.get(f.session.id))!
    const plan = buildPlan(s, { workout: f.workout, defaultRestSec: 90 })
    expect(plan.blocks).toHaveLength(5)
    expect(plan.blocks[4].title).toBe('Face pull')
    // even at the default block position 0 it stays its own straight block
    await w.repos.sessions.addExercise(f.session.id, extra, { sets: 1 })
    const plan2 = buildPlan((await w.repos.sessions.get(f.session.id))!, { workout: f.workout, defaultRestSec: 90 })
    expect(plan2.blocks).toHaveLength(6)
    expect(plan2.blocks[0].title).toBe('Barbell back squat')
  })

  it('a quick start with no workout is one straight block per exercise', async () => {
    const w = await setup()
    const bench = await ex(w, 'Bench')
    const s = await w.repos.sessions.start({})
    await w.repos.sessions.addExercise(s.id, bench, { sets: 3 })
    const plan = buildPlan((await w.repos.sessions.get(s.id))!, { defaultRestSec: 90 })
    expect(plan.blocks).toHaveLength(1)
    expect(plan.blocks[0].slots.map((x) => x.restAfterSec)).toEqual([90, 90, 90])
  })
})

describe('straight sets: one tap logs the set as shown', () => {
  it('logs prefilled set, starts a rest, undo restores', async () => {
    const w = await setup()
    // history to prefill from
    const squat = await ex(w, 'Squat')
    const h = await w.repos.sessions.start({ startedAt: T0 - 86_400_000 })
    const hx = await w.repos.sessions.addExercise(h.id, squat, { sets: 0 })
    for (const v of [{ weightKg: 100, reps: 5 }, { weightKg: 100, reps: 5 }]) await w.repos.sessions.completeSet(await w.repos.sessions.addSet(hx), v)
    await w.repos.sessions.finish(h.id)

    const s = await w.repos.sessions.start({ startedAt: T0 })
    await w.repos.sessions.addExercise(s.id, squat, { sets: 3 })
    let r = await drive(w, s.id, initialUi, { type: 'log', now: T0 })
    // the slab named the set it logged; the set is now done with last time's values
    expect(r.session.exercises[0].sets[0]).toMatchObject({ weightKg: 100, reps: 5 })
    expect(r.session.exercises[0].sets[0].completedAt).toBeTypeOf('number')
    expect(r.effects.filter((e) => e.type === 'completeSet')).toHaveLength(1)
    expect(r.ui.rest).toMatchObject({ total: 90, endsAt: T0 + 90_000 })
    expect(r.ui.undo).toMatchObject({ label: 'Set 1 logged' })
    expect(phaseOf(r.plan, r.ui)).toBe('rest')
    expect(currentSlot(r.plan, r.ui)!.label).toBe('2')

    // the alarm says what comes next
    const alarm = r.effects.find((e) => e.type === 'scheduleAlarm')
    expect(alarm).toMatchObject({ type: 'scheduleAlarm', at: T0 + 90_000, title: 'Rest over', body: 'Set 2 · 100 × 5' })

    // undo within 5 s: the set is open again, rest and alarm are gone
    const u = await drive(w, s.id, r.ui, { type: 'undo' })
    expect(u.session.exercises[0].sets[0].completedAt).toBeUndefined()
    expect(u.ui.rest).toBeNull()
    expect(u.effects.map((e) => e.type)).toEqual(['uncompleteSet', 'cancelAlarm'])
    expect(currentSlot(u.plan, u.ui)!.label).toBe('1')
  })

  it('no rest after the very last set; the slab turns into Finish', async () => {
    const w = await setup()
    const bench = await ex(w, 'Bench')
    const s = await w.repos.sessions.start({})
    await w.repos.sessions.addExercise(s.id, bench, { sets: 1, target: { weightKg: 60, reps: 8 } })
    const r = await drive(w, s.id, initialUi, { type: 'log', now: T0 })
    expect(r.ui.rest).toBeNull()
    expect(isFinished(r.plan, r.ui)).toBe(true)
    expect(slabModel(r.plan, r.ui, T0).kind).toBe('finish')
    expect(phaseOf(r.plan, r.ui)).toBe('done')
  })

  it('the slab names its result: "Log set 3 · 100 × 5"', async () => {
    const w = await setup()
    const bench = await ex(w, 'Bench')
    const s = await w.repos.sessions.start({})
    await w.repos.sessions.addExercise(s.id, bench, { sets: 4, target: { weightKg: 100, reps: 5 } })
    let ui = initialUi
    let r = await drive(w, s.id, ui, { type: 'log', now: T0 })
    r = await drive(w, s.id, r.ui, { type: 'restSkip' })
    r = await drive(w, s.id, r.ui, { type: 'log', now: T0 + 5000 })
    const slab = slabModel(r.plan, r.ui, T0 + 6000)
    expect(slab).toMatchObject({ kind: 'log', variant: 'primary', label: 'Log set 3', figure: { value: '100', times: '5' } })
    expect(currentLabel(currentSlot(r.plan, r.ui)!, currentBlock(r.plan, r.ui)!)).toBe('Set 3 of 4')
  })

  it('logging again during a rest ("ready early") replaces the rest and cancels the old alarm', async () => {
    const w = await setup()
    const bench = await ex(w, 'Bench')
    const s = await w.repos.sessions.start({})
    await w.repos.sessions.addExercise(s.id, bench, { sets: 3, target: { weightKg: 100, reps: 5 } })
    let r = await drive(w, s.id, initialUi, { type: 'log', now: T0 })
    expect(slabModel(r.plan, r.ui, T0).hint).toBe('Ready early? Tap.')
    r = await drive(w, s.id, r.ui, { type: 'log', now: T0 + 20_000 })
    expect(r.effects[0]).toEqual({ type: 'cancelAlarm' })
    expect(r.ui.rest).toMatchObject({ startedAt: T0 + 20_000, endsAt: T0 + 110_000 })
    expect(r.session.exercises[0].sets.filter((x) => x.completedAt != null)).toHaveLength(2)
  })

  it('restNotification off: no alarm is scheduled', async () => {
    const w = await setup()
    const bench = await ex(w, 'Bench')
    const s = await w.repos.sessions.start({})
    await w.repos.sessions.addExercise(s.id, bench, { sets: 2, target: { weightKg: 100, reps: 5 } })
    const r = await drive(w, s.id, initialUi, { type: 'log', now: T0 }, { set: { restTimerNotification: false } })
    expect(r.effects.some((e) => e.type === 'scheduleAlarm')).toBe(false)
    expect(r.ui.rest).not.toBeNull()
  })
})

describe('rest clock', () => {
  async function resting() {
    const w = await setup()
    const bench = await ex(w, 'Bench')
    const s = await w.repos.sessions.start({})
    await w.repos.sessions.addExercise(s.id, bench, { sets: 3, target: { weightKg: 100, reps: 5 } })
    const r = await drive(w, s.id, initialUi, { type: 'log', now: T0 })
    return { w, s, r }
  }

  it('counts down, ends with a heavy haptic at 0:00, then goes back', async () => {
    const { w, s, r } = await resting()
    expect(restRemaining(r.ui, T0 + 1)).toBe(90)
    expect(restRemaining(r.ui, T0 + 89_100)).toBe(1)
    const mid = await drive(w, s.id, r.ui, { type: 'tick', now: T0 + 60_000 })
    expect(mid.effects).toEqual([])
    expect(mid.ui).toBe(r.ui)
    const end = await drive(w, s.id, r.ui, { type: 'tick', now: T0 + 90_000 })
    expect(end.ui.rest).toBeNull()
    expect(end.effects).toEqual([{ type: 'heavy' }, { type: 'cancelAlarm' }])
    expect(phaseOf(end.plan, end.ui)).toBe('sets')
  })

  it('a rest that ended long ago (back from the background) clears without a late buzz', async () => {
    const { w, s, r } = await resting()
    const late = await drive(w, s.id, r.ui, { type: 'tick', now: T0 + 90_000 + 30_000 })
    expect(late.ui.rest).toBeNull()
    expect(late.effects).toEqual([{ type: 'cancelAlarm' }])
  })

  it('two taps within a blink are one tap', () => {
    expect(isDoubleTap(null, 1000)).toBe(false)
    expect(isDoubleTap(1000, 1200)).toBe(true)
    expect(isDoubleTap(1000, 1600)).toBe(false)
  })

  it('-15 s and +30 s move the end and reschedule the alarm; skip cancels it', async () => {
    const { w, s, r } = await resting()
    const minus = await drive(w, s.id, r.ui, { type: 'restAdjust', delta: -15, now: T0 + 10_000 })
    expect(minus.ui.rest!.endsAt).toBe(T0 + 75_000)
    expect(minus.ui.rest!.total).toBe(90)
    expect(minus.effects.map((e) => e.type)).toEqual(['cancelAlarm', 'scheduleAlarm'])
    const plus = await drive(w, s.id, minus.ui, { type: 'restAdjust', delta: 30, now: T0 + 10_000 })
    expect(plus.ui.rest).toMatchObject({ endsAt: T0 + 105_000, total: 120 })
    expect(plus.effects.find((e) => e.type === 'scheduleAlarm')).toMatchObject({ at: T0 + 105_000, body: 'Set 2 · 100 × 5' })
    const skip = await drive(w, s.id, plus.ui, { type: 'restSkip' })
    expect(skip.ui.rest).toBeNull()
    expect(skip.effects).toEqual([{ type: 'cancelAlarm' }])
    // −15 past zero ends the rest
    const gone = await drive(w, s.id, r.ui, { type: 'restAdjust', delta: -15, now: T0 + 80_000 })
    expect(gone.ui.rest).toBeNull()
  })

  it('the 5 s undo only expires its own token', async () => {
    const { w, s, r } = await resting()
    expect(step({ plan: r.plan, settings }, r.ui, { type: 'expireUndo', token: 99 }).ui.undo).not.toBeNull()
    expect(step({ plan: r.plan, settings }, r.ui, { type: 'expireUndo', token: r.ui.undo!.token }).ui.undo).toBeNull()
    expect(w).toBeDefined()
    expect(s).toBeDefined()
  })

  it('notification text', () => {
    expect(restOverText('Set 3', '100 × 5').full).toBe('Rest over · Set 3 · 100 × 5')
  })
})

describe('superset', () => {
  it('A then B with no rest; rest after B; labels', async () => {
    const w = await setup()
    const f = await fullWorkout(w)
    // finish block 0 by logging 4 sets
    let ui = initialUi
    let r = await drive(w, f.session.id, ui, { type: 'log', now: T0 }, { workout: f.workout })
    for (let i = 1; i < 4; i++) r = await drive(w, f.session.id, r.ui, { type: 'log', now: T0 + i * 1000 }, { workout: f.workout })
    r = await drive(w, f.session.id, r.ui, { type: 'restSkip' }, { workout: f.workout })
    expect(currentSlot(r.plan, r.ui)!.label).toBe('1A')
    expect(slabModel(r.plan, r.ui, T0)).toMatchObject({ label: 'Log 1A', hint: 'Logs 1A, then 1B is up with no rest.' })

    const a = await drive(w, f.session.id, r.ui, { type: 'log', now: T0 + 10_000 }, { workout: f.workout })
    expect(a.ui.rest).toBeNull() // no rest A to B
    expect(currentSlot(a.plan, a.ui)!.label).toBe('1B')
    expect(slabModel(a.plan, a.ui, T0).hint).toBe('Logs 1B, then rest.')
    const b = await drive(w, f.session.id, a.ui, { type: 'log', now: T0 + 20_000 }, { workout: f.workout })
    expect(b.ui.rest).toMatchObject({ total: 60 })
    expect(currentSlot(b.plan, b.ui)!.label).toBe('2A')
    expect(currentLabel(currentSlot(b.plan, b.ui)!, currentBlock(b.plan, b.ui)!)).toBe('2A · Ring dips')
    expect(collapsedSummary(b.plan.blocks[0])).toBe('4 × 5 · 100')
  })

  it('bodyweight belt: choosing it carries to the sets below, not the logged ones', async () => {
    const w = await setup()
    const f = await fullWorkout(w)
    const dipsSets = f.session.exercises.find((x) => x.exerciseId === f.dips)!.sets
    const plan = buildPlan(f.session, { workout: f.workout, defaultRestSec: 90 })
    const r = step({ plan, settings }, initialUi, { type: 'belt', setId: dipsSets[1].id, exerciseId: f.dips, kg: 10 })
    expect(r.effects).toEqual([
      { type: 'updateSet', setId: dipsSets[1].id, patch: { addedLoadKg: 10 } },
      { type: 'updateSet', setId: dipsSets[2].id, patch: { addedLoadKg: 10 } },
    ])
    expect(r.ui.belt[f.dips]).toBe(10)
  })
})

describe('intervals log themselves', () => {
  async function atIntervals() {
    const w = await setup()
    const f = await fullWorkout(w)
    // skip blocks 0 and 1 to reach the intervals
    const plan = buildPlan(f.session, { workout: f.workout, defaultRestSec: 90 })
    let ui = { ...initialUi, skipped: [plan.blocks[0].key, plan.blocks[1].key] }
    const opts = { workout: f.workout }
    return { w, f, ui, opts }
  }

  it('Start runs the countdown; at 0:00 the round logs, an off phase runs, then the next round starts by itself', async () => {
    const { w, f, ui, opts } = await atIntervals()
    let r = await drive(w, f.session.id, ui, { type: 'tick', now: T0 }, opts)
    expect(phaseOf(r.plan, r.ui)).toBe('interval')
    expect(slabModel(r.plan, r.ui, T0)).toMatchObject({ kind: 'start', label: 'Start' })
    r = await drive(w, f.session.id, r.ui, { type: 'startInterval', now: T0 }, opts)
    expect(intervalRemaining(r.ui, T0 + 18_000)).toBe(42)
    expect(slabModel(r.plan, r.ui, T0)).toMatchObject({ kind: 'running', variant: 'ghost', label: 'Logs itself at 0:00', trailing: 'stopEarly' })

    r = await drive(w, f.session.id, r.ui, { type: 'tick', now: T0 + 60_000 }, opts)
    expect(r.ui.interval).toMatchObject({ phase: 'off', endsAt: T0 + 90_000 })
    expect(r.plan.blocks[2].slots.filter((s) => s.done)).toHaveLength(1)
    expect(r.plan.blocks[2].slots[0].set.durationSec).toBe(60)

    r = await drive(w, f.session.id, r.ui, { type: 'tick', now: T0 + 90_000 }, opts)
    expect(r.ui.interval).toMatchObject({ phase: 'work', endsAt: T0 + 150_000 })
    expect(r.effects).toContainEqual({ type: 'heavy' })
  })

  it('catches up when the app was in the background for several phases', async () => {
    const { w, f, ui, opts } = await atIntervals()
    let r = await drive(w, f.session.id, ui, { type: 'startInterval', now: T0 }, opts)
    // 60 on, 30 off, 60 on, 30 off, 60 on => 240 s; come back at 250 s
    r = await drive(w, f.session.id, r.ui, { type: 'tick', now: T0 + 250_000 }, opts)
    expect(r.ui.interval).toBeNull()
    expect(r.plan.blocks[2].done).toBe(true)
    expect(r.effects.filter((e) => e.type === 'completeSet')).toHaveLength(3)
    expect(currentBlock(r.plan, r.ui)!.kind).toBe('run')
  })

  it('Stopped early logs the elapsed time and drops the rest of the block', async () => {
    const { w, f, ui, opts } = await atIntervals()
    let r = await drive(w, f.session.id, ui, { type: 'startInterval', now: T0 }, opts)
    r = await drive(w, f.session.id, r.ui, { type: 'stopEarly', now: T0 + 25_400 }, opts)
    expect(r.plan.blocks[2].slots[0].set.durationSec).toBe(25)
    expect(r.plan.blocks[2].slots.filter((s) => s.done)).toHaveLength(1)
    expect(r.ui.skipped).toContain(r.plan.blocks[2].key)
    expect(r.ui.interval).toBeNull()
    expect(currentBlock(r.plan, r.ui)!.kind).toBe('run')
  })

  it('the log tap does nothing on an interval or a run', async () => {
    const { w, f, ui, opts } = await atIntervals()
    const r = await drive(w, f.session.id, ui, { type: 'log', now: T0 }, opts)
    expect(r.effects).toEqual([])
  })
})

describe('run block is a placeholder for runr', () => {
  it('shows a ghost slab with Skip; skipping finishes the session screen', async () => {
    const w = await setup()
    const f = await fullWorkout(w)
    const plan = buildPlan(f.session, { workout: f.workout, defaultRestSec: 90 })
    const ui = { ...initialUi, skipped: plan.blocks.slice(0, 3).map((b) => b.key) }
    expect(phaseOf(plan, ui)).toBe('run')
    expect(slabModel(plan, ui, T0)).toMatchObject({ kind: 'run', variant: 'ghost', trailing: 'skipBlock' })
    const r = step({ plan, settings }, ui, { type: 'skipBlock', key: plan.blocks[3].key })
    expect(isFinished(plan, r.ui)).toBe(true)
  })
})

describe('laps (continuous)', () => {
  it('first tap starts the lap, second logs the elapsed time', async () => {
    const w = await setup()
    const row = await ex(w, 'Row', 'distance_and_duration')
    const workout = await w.repos.workouts.save({ name: 'L', blocks: [{ type: 'continuous', exercises: [{ exerciseId: row, sets: 2, distanceM: 500 }] }] })
    const s = await w.repos.sessions.start({ workoutId: workout.id })
    const opts = { workout }
    let r = await drive(w, s.id, initialUi, { type: 'log', now: T0 }, opts)
    expect(r.ui.lap).toMatchObject({ startedAt: T0 })
    expect(slabModel(r.plan, r.ui, T0 + 95_000)).toMatchObject({ kind: 'lap', label: 'Log lap 1', figure: { value: '1:35' } })
    r = await drive(w, s.id, r.ui, { type: 'log', now: T0 + 95_000 }, opts)
    expect(r.plan.blocks[0].slots[0].set).toMatchObject({ durationSec: 95, distanceM: 500 })
    expect(r.ui.rest).toBeNull() // no rest defined between laps
    expect(r.plan.blocks[0].header).toBe('01 · LAPS · 2 × 0.5 KM')
    // logging a lap starts the next one: one tap per lap from here on
    expect(r.ui.lap).toMatchObject({ setId: r.plan.blocks[0].slots[1].setId, startedAt: T0 + 95_000 })
    expect(slabModel(r.plan, r.ui, T0 + 95_000 + 90_000)).toMatchObject({ kind: 'lap', label: 'Log lap 2', figure: { value: '1:30' } })
    r = await drive(w, s.id, r.ui, { type: 'log', now: T0 + 185_000 }, opts)
    expect(r.plan.blocks[0].slots[1].set).toMatchObject({ durationSec: 90 })
    expect(r.ui.lap).toBeNull()
    expect(isFinished(r.plan, r.ui)).toBe(true)
  })

  it('a lap count on the block makes that many laps', async () => {
    const w = await setup()
    const row = await ex(w, 'Row', 'distance_and_duration')
    const workout = await w.repos.workouts.save({ name: 'L', blocks: [{ type: 'continuous', rounds: 4, exercises: [{ exerciseId: row, sets: 1, distanceM: 400 }] }] })
    const s = await w.repos.sessions.start({ workoutId: workout.id })
    expect(s.exercises[0].sets).toHaveLength(4)
  })
})

describe('an empty quick start', () => {
  it('asks for an exercise instead of offering Finish', async () => {
    const w = await setup()
    const s = await w.repos.sessions.start({})
    const plan = buildPlan((await w.repos.sessions.get(s.id))!, { defaultRestSec: 90 })
    expect(slabModel(plan, initialUi, T0)).toMatchObject({ kind: 'add', label: 'Exercise 1', figure: { value: 'Add exercise' } })
  })
})

describe('a first-ever exercise has no numbers yet', () => {
  it('the slab asks for the weight instead of logging an empty set; the header never shows a dash', async () => {
    const w = await setup()
    const bench = await ex(w, 'Bench')
    const s = await w.repos.sessions.start({})
    await w.repos.sessions.addExercise(s.id, bench, { sets: 3 })
    const plan = buildPlan((await w.repos.sessions.get(s.id))!, { defaultRestSec: 90 })
    expect(slabModel(plan, initialUi, T0)).toMatchObject({ kind: 'enter', label: 'Set 1', field: 'weight', figure: { value: 'Enter weight' } })
    expect(plan.blocks[0].header).toBe('01 · STRAIGHT SETS · 3 SETS')
    expect(plan.blocks[0].header).not.toMatch(/[–—-]\s*$/)
    // once the set has numbers, it logs as usual
    const first = plan.slots[0]
    await w.repos.sessions.updateSet(first.setId, { weightKg: 60, reps: 8 })
    const again = buildPlan((await w.repos.sessions.get(s.id))!, { defaultRestSec: 90 })
    expect(slabModel(again, initialUi, T0)).toMatchObject({ kind: 'log', label: 'Log set 1' })
  })
})

describe('edit, skip, reorder', () => {
  it('edit writes the set and the unlogged sets below it', async () => {
    const w = await setup()
    const bench = await ex(w, 'Bench')
    const s = await w.repos.sessions.start({})
    await w.repos.sessions.addExercise(s.id, bench, { sets: 4, target: { weightKg: 100, reps: 5 } })
    let r = await drive(w, s.id, initialUi, { type: 'log', now: T0 })
    r = await drive(w, s.id, r.ui, { type: 'restSkip' })
    const cur = currentSlot(r.plan, r.ui)!
    r = await drive(w, s.id, r.ui, { type: 'edit', setId: cur.setId, patch: { weightKg: 102.5 } })
    expect(r.session.exercises[0].sets.map((x) => x.weightKg)).toEqual([100, 102.5, 102.5, 102.5])
  })

  it('moveNext brings an upcoming block right after the one in progress', async () => {
    const w = await setup()
    const f = await fullWorkout(w)
    let plan = buildPlan(f.session, { workout: f.workout, defaultRestSec: 90 })
    // nothing started: the block goes to the front
    const order = reorderNext(plan, initialUi, plan.blocks[2].key)
    expect(order[0]).toBe(plan.blocks[2].key)
    plan = buildPlan(f.session, { workout: f.workout, defaultRestSec: 90, order })
    expect(plan.blocks.map((b) => b.kind)).toEqual(['interval', 'straight', 'superset', 'run'])

    // block 'straight' started: the moved block goes after it
    const w2 = await drive(w, f.session.id, initialUi, { type: 'log', now: T0 }, { workout: f.workout })
    const order2 = reorderNext(w2.plan, w2.ui, w2.plan.blocks[3].key)
    const plan2 = buildPlan(w2.session, { workout: f.workout, defaultRestSec: 90, order: order2 })
    expect(plan2.blocks.map((b) => b.kind)).toEqual(['straight', 'run', 'superset', 'interval'])
  })

  it('skipping a block leaves it out of what is next', async () => {
    const w = await setup()
    const f = await fullWorkout(w)
    const plan = buildPlan(f.session, { workout: f.workout, defaultRestSec: 90 })
    const r = step({ plan, settings }, initialUi, { type: 'skipBlock', key: plan.blocks[0].key })
    expect(currentSlot(plan, r.ui)!.label).toBe('1A')
    expect(activeSlots(plan, r.ui)).toHaveLength(plan.slots.length - 4)
  })

  it('finishing drops the skipped, unlogged sets', async () => {
    const w = await setup()
    const f = await fullWorkout(w)
    const r = await drive(w, f.session.id, initialUi, { type: 'log', now: T0 }, { workout: f.workout })
    const fin = await w.repos.sessions.finish(f.session.id)
    expect(fin.exercises).toHaveLength(1)
    expect(fin.exercises[0].sets).toHaveLength(1)
    expect(slotName(r.plan.slots[0], 'straight')).toBe('Set 1')
  })
})
