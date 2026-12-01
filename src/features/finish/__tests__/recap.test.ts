// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { Session } from '../../../data/repo/session'
import { finishedAtText, feelNote, prViews, recapStats, thousands, weightText } from '../recap'

const set = (id: string, o: Partial<Session['exercises'][0]['sets'][0]> = {}) => ({
  id, sessionExerciseId: 'sx1', position: 0, kind: 'work' as const, assumed: false, completedAt: 5, ...o,
})
const session = (): Session => ({
  id: 's1', name: 'Push', startedAt: 0, completedAt: 3_108_000, durationSec: 3108, source: 'app',
  exercises: [{
    id: 'sx1', sessionId: 's1', blockPosition: 0, blockType: 'straight', position: 0, exerciseId: 'ex1',
    exerciseName: 'Barbell back squat', measurementType: 'weight_and_reps',
    sets: [set('a', { weightKg: 100, reps: 5 }), set('b', { weightKg: 102.5, reps: 5 }), set('w', { weightKg: 60, reps: 5, kind: 'warmup' }), set('x', { weightKg: 50, reps: 5, completedAt: undefined })],
  }],
  prs: [
    { id: 'p2', sessionId: 's1', sessionSetId: 'b', exerciseId: 'ex1', type: 'e1rm', value: 119.58, previousValue: 116.7, achievedAt: 9 },
    { id: 'p1', sessionId: 's1', sessionSetId: 'b', exerciseId: 'ex1', type: 'weight', value: 102.5, previousValue: 100, achievedAt: 9 },
  ],
})

describe('recap', () => {
  it('shows held time for an all-timed session instead of 0 reps', () => {
    const s = session()
    s.exercises[0]!.sets = [set('a', { durationSec: 40 }), set('b', { durationSec: 40 })]
    expect(recapStats(s, { weightUnit: 'kg', distanceUnit: 'km' }).third).toEqual({ value: '1:20', label: 'held' })
  })
  it('finished line carries a time of day', () => {
    expect(finishedAtText(3_108_000)).toMatch(/^Finished · \d{1,2}:\d{2}/)
    expect(finishedAtText(undefined)).toBe('Finished')
  })
  it('counts completed work sets and volume in kg', () => {
    const s = recapStats(session(), { weightUnit: 'kg', distanceUnit: 'km' })
    expect(s.time.value).toBe('51:48')
    expect(s.sets.value).toBe('2')
    expect(s.third).toEqual({ value: '1,013', label: 'kg volume' })
  })
  it('converts to lb', () => {
    const s = recapStats(session(), { weightUnit: 'lb', distanceUnit: 'km' })
    expect(s.third.label).toBe('lb volume')
    expect(s.third.value).toBe('2,232')
    expect(weightText(102.5, 'lb')).toBe('226')
  })
  it('falls back to distance, then reps', () => {
    const run = session()
    run.exercises[0].sets = [set('r', { distanceM: 6000 })]
    expect(recapStats(run, { weightUnit: 'kg', distanceUnit: 'km' }).third).toEqual({ value: '6', label: 'km' })
    expect(recapStats(run, { weightUnit: 'kg', distanceUnit: 'mi' }).third.label).toBe('mi')
    run.exercises[0].sets = [set('q', { reps: 12 })]
    expect(recapStats(run, { weightUnit: 'kg', distanceUnit: 'km' }).third).toEqual({ value: '12', label: 'reps' })
  })
  it('orders PRs weight first and describes the set', () => {
    const v = prViews(session(), { weightUnit: 'kg', distanceUnit: 'km' })
    expect(v.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(v[0].title).toBe('Barbell back squat, set 2')
    expect(v[0].figure).toEqual({ value: '102.5', unit: 'kg', times: '5' })
    expect(v[0].was).toBe('Was 100 kg')
    expect(v[1].kind).toBe('Est. 1RM')
    expect(v[1].figure.times).toBeUndefined()
  })
  it('first-time PR says so', () => {
    const s = session()
    s.prs = [{ ...s.prs[1], previousValue: undefined }]
    expect(prViews(s, { weightUnit: 'kg', distanceUnit: 'km' })[0].was).toBe('First time')
  })
  it('thousands and feel note', () => {
    expect(thousands(1234567)).toBe('1,234,567')
    expect(thousands(12)).toBe('12')
    expect(feelNote('pain')).toMatch(/^Pain/)
    expect(feelNote('right')).toBe('Saved with this session.')
    expect(feelNote(null)).toBeNull()
  })
})
