// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { SessionPlan, WeekPlan } from '../../types'
import { bestsOf, dateWords, figureOf, fmtLoad, focusWord, nextDay, previewSession, programTitle, weekPreview, weekRows } from '../preview'

const plan: SessionPlan = {
  id: 'p', source: 'generated', budgetMin: 50, estMin: 48,
  items: [
    { moveId: 'bench-press', role: 'main', sets: 3, reps: [5, 5], loadKg: 92.5, rir: 2, restSec: 150 },
    { moveId: 'bench-press', role: 'warmup', sets: 1, reps: [5, 5], loadKg: 40, rir: 5, restSec: 45 },
    { moveId: 'pull-up', role: 'main', sets: 4, reps: [5, 8], rir: 2, restSec: 120 },
    { moveId: 'plank', role: 'accessory', sets: 2, holdSec: 30, rir: 3, restSec: 60 },
  ],
}

describe('figures', () => {
  it('formats loads in the person\'s unit', () => {
    expect(fmtLoad(92.5, 'kg')).toBe('92.5')
    expect(fmtLoad(100, 'lb')).toBe('220.5')
  })

  it('sets and reps, a load, a hold, an added load', () => {
    expect(figureOf(plan.items[0]!, 'kg')).toBe('3 × 5 · 92.5 KG')
    expect(figureOf(plan.items[0]!, 'lb')).toBe('3 × 5 · 203.9 LB')
    expect(figureOf(plan.items[3]!, 'kg')).toBe('2 × 30 S')
    expect(figureOf({ moveId: 'pull-up', role: 'main', sets: 4, reps: [5, 8], rir: 2, restSec: 60 }, 'kg')).toBe('4 × 5-8')
    expect(figureOf({ moveId: 'x', role: 'main', sets: 3, reps: [8, 8], loadKg: 'calibrate', rir: 2, restSec: 60 }, 'kg')).toBe('3 × 8 · FIND YOUR WEIGHT')
  })
})

describe('session rows', () => {
  const history = [
    { moveId: 'bench-press', sets: [{ loadKg: 90, reps: 5 }, { loadKg: 92.5, reps: 5 }, { loadKg: 92.5, reps: 3 }] },
  ]

  it('the best set is the heaviest, the one with more reps on a tie', () => {
    expect(bestsOf(history).get('bench-press')).toEqual({ loadKg: 92.5, reps: 5 })
  })

  it('numbers the work rows, skips warm-ups, marks a PR load and a swapped-in move', () => {
    const pv = previewSession(plan, { unit: 'kg', best: bestsOf(history), swappedFrom: new Map([['pull-up', 'Ring pull-up']]) })
    expect(pv.rows.map((r) => r.name)).toHaveLength(3)
    expect(pv.rows[0]).toMatchObject({ moveId: 'bench-press', pr: true })
    expect(pv.rows[1]).toMatchObject({ moveId: 'pull-up', note: 'swapped from ring pull-up' })
    expect(pv.rows[1]!.pr).toBeUndefined()
    expect(pv.title).toBe('Upper, 48 min')
  })

  it('a load above the best is not a PR egg', () => {
    const pv = previewSession({ ...plan, items: [{ ...plan.items[0]!, loadKg: 95 }] }, { unit: 'kg', best: bestsOf(history) })
    expect(pv.rows[0]!.pr).toBeUndefined()
  })

  it('names what a session trains in one word', () => {
    expect(focusWord([{ moveId: 'back-squat', role: 'main', sets: 3, rir: 2, restSec: 60 }, { moveId: 'push-up', role: 'main', sets: 3, rir: 2, restSec: 60 }])).toBe('Full body')
    expect(focusWord([{ moveId: 'back-squat', role: 'main', sets: 3, rir: 2, restSec: 60 }])).toBe('Lower')
    expect(focusWord([{ moveId: 'push-up', role: 'main', sets: 3, rir: 2, restSec: 60 }])).toBe('Push')
  })
})

describe('week strip', () => {
  const week: WeekPlan = {
    index: 0, kind: 'loading',
    days: [
      { weekday: 0, type: 'strength', lowerBodyLoad: 'heavy', session: { ...plan, label: 'Lower body A' } },
      { weekday: 1, type: 'run', lowerBodyLoad: 'light', run: { kind: 'easy', durationSec: 1800, zone: 2 } },
      { weekday: 2, type: 'run', lowerBodyLoad: 'light', run: { kind: 'easy', durationSec: 1200, zone: 2, modality: 'bike' } },
      { weekday: 3, type: 'rest', lowerBodyLoad: 'none' },
    ],
  }

  it('marks run days as in Runr, except a bike or rowing day', () => {
    const w = weekPreview(week)
    expect(w[0]).toMatchObject({ kind: 'session', minutes: 48 })
    expect(w[1]).toMatchObject({ kind: 'run', minutes: 30, inRunr: true })
    expect(w[2]).toMatchObject({ kind: 'run' })
    expect(w[2]!.inRunr).toBeUndefined()
    expect(w[3]).toMatchObject({ kind: 'rest' })
  })

  it('rows leave rest out and name the day', () => {
    const rows = weekRows(week)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ name: 'Mon · Lower body A', figure: '48 MIN' })
    expect(rows[1]).toMatchObject({ name: 'Tue · Easy run', figure: '30 MIN', note: 'IN RUNR' })
  })
})

describe('words', () => {
  it('titles and dates', () => {
    expect(programTitle('hybrid')).toBe('Hybrid strength, 4 weeks')
    expect(dateWords('2026-11-30')).toBe('30 November')
    expect(nextDay('2026-11-30')).toBe('2026-12-01')
  })
})
