// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { SessionSet } from '../../../data/repo/session'
import {
  KG_UNITS, beltKgFor, beltLabel, describeSet, displayToKg, editPatch, editWrites, fieldAtX, figureParts, kgToDisplay,
  lastTimeLine, resultText, sameAsLast, followIds, firstEmptyField, isBlank, enterPrompt,
} from '../values'

const set = (o: Partial<SessionSet>): SessionSet => ({ id: 's', sessionExerciseId: 'x', position: 0, kind: 'work', assumed: false, ...o })

describe('describeSet', () => {
  it('barbell: weight and reps', () => {
    const v = describeSet({ weightKg: 100, reps: 5 }, 'weight_and_reps')
    expect(figureParts(v)).toEqual({ value: '100', unit: 'kg', times: '5', timesUnit: undefined })
    expect(resultText(v)).toBe('100 × 5')
  })
  it('bodyweight is a value, not an empty field', () => {
    const v = describeSet({ reps: 8 }, 'bodyweight_reps')
    expect(resultText(v)).toBe('BW × 8')
    expect(v.a.editable).toBe(false)
    const belt = describeSet({ reps: 6, addedLoadKg: 10 }, 'bodyweight_reps')
    expect(resultText(belt)).toBe('+10 × 6')
    expect(belt.a).toMatchObject({ unit: 'kg', editable: true, key: 'belt' })
  })
  it('time, time+weight, distance+time', () => {
    expect(resultText(describeSet({ durationSec: 60 }, 'duration_only'))).toBe('1:00')
    expect(resultText(describeSet({ weightKg: 20, durationSec: 45 }, 'duration_and_weight'))).toBe('20 × 0:45')
    expect(describeSet({ distanceM: 5000, durationSec: 1500 }, 'distance_and_duration').a).toMatchObject({ text: '5', unit: 'km' })
  })
  it('a missing value is an empty field: a faint 0, never a dash or a blank', () => {
    const v = describeSet({}, 'weight_and_reps')
    expect(figureParts(v)).toMatchObject({ value: '0', unit: 'kg', times: '0', empty: true, timesEmpty: true })
    expect(isBlank(v)).toBe(true)
    expect(firstEmptyField(v)?.key).toBe('weight')
    expect(enterPrompt('weight')).toBe('Enter weight')
    expect(resultText(v)).toBe('numbers to enter')
  })
  it('a valued set has no empty field; a half-valued one asks for the missing number', () => {
    expect(firstEmptyField(describeSet({ weightKg: 60, reps: 8 }, 'weight_and_reps'))).toBeNull()
    const half = describeSet({ weightKg: 60 }, 'weight_and_reps')
    expect(isBlank(half)).toBe(false)
    expect(firstEmptyField(half)?.key).toBe('reps')
    expect(figureParts(half)).toMatchObject({ value: '60', times: '0', timesEmpty: true })
  })
  it('converts units for display and back', () => {
    expect(kgToDisplay(100, 'lb')).toBe(220.5)
    expect(displayToKg(220.5, 'lb')).toBeCloseTo(100.02, 1)
    expect(describeSet({ weightKg: 100, reps: 5 }, 'weight_and_reps', { weight: 'lb', distance: 'mi' }).a.text).toBe('220.5')
    expect(describeSet({ distanceM: 1609.344, durationSec: 600 }, 'distance_and_duration', { weight: 'kg', distance: 'mi' }).a.text).toBe('1')
  })
})

describe('edits', () => {
  it('patches are in storage units', () => {
    expect(editPatch('weight', 220.5, { weight: 'lb', distance: 'km' })).toEqual({ weightKg: displayToKg(220.5, 'lb') })
    expect(editPatch('reps', 7.4)).toEqual({ reps: 7 })
    expect(editPatch('time', 90)).toEqual({ durationSec: 90 })
    expect(editPatch('distance', 5, KG_UNITS)).toEqual({ distanceM: 5000 })
    expect(editPatch('belt', 10)).toEqual({ addedLoadKg: 10 })
  })
  it('sets below follow, logged sets do not', () => {
    const sets = [
      { id: 'a', position: 0, completedAt: 1 },
      { id: 'b', position: 1 },
      { id: 'c', position: 2 },
      { id: 'd', position: 3 },
    ]
    expect(followIds(sets, 'b')).toEqual(['b', 'c', 'd'])
    expect(followIds(sets, 'c')).toEqual(['c', 'd'])
    expect(followIds(sets, 'a')).toEqual(['a'])
    expect(followIds(sets, 'zzz')).toEqual([])
    expect(editWrites(sets, 'c', { reps: 6 })).toEqual([{ setId: 'c', patch: { reps: 6 } }, { setId: 'd', patch: { reps: 6 } }])
  })
})

describe('bodyweight belt', () => {
  it('offers this session choice, else last time, else 10 kg', () => {
    expect(beltKgFor(15, undefined)).toBe(15)
    expect(beltKgFor(undefined, [set({ addedLoadKg: 0 }), set({ addedLoadKg: 12.5 })])).toBe(12.5)
    expect(beltKgFor(undefined, [set({ reps: 8 })])).toBe(10)
    expect(beltLabel(10, 'kg')).toBe('+10 kg belt')
  })
})

describe('last time', () => {
  it('lists reps when the load did not change', () => {
    const l = [set({ reps: 8 }), set({ reps: 8 }), set({ reps: 7 })]
    expect(lastTimeLine(l, 1, 'bodyweight_reps')).toBe('last time BW × 8, 8, 7')
  })
  it('names the same set otherwise, repeating the last beyond it', () => {
    const l = [set({ weightKg: 100, reps: 5 }), set({ weightKg: 102.5, reps: 5 })]
    expect(lastTimeLine(l, 0, 'weight_and_reps')).toBe('last time 100 × 5')
    expect(lastTimeLine([set({ weightKg: 100, reps: 5 }), set({ weightKg: 100, reps: 5 })], 1, 'weight_and_reps')).toBe('last time 100 × 5')
    expect(lastTimeLine(l, 3, 'weight_and_reps')).toBe('last time 102.5 × 5')
    expect(lastTimeLine([], 0, 'weight_and_reps')).toBeNull()
  })
  it('sameAsLast', () => {
    const l = [set({ weightKg: 100, reps: 5 })]
    expect(sameAsLast({ weightKg: 100, reps: 5 }, l, 2)).toBe(true)
    expect(sameAsLast({ weightKg: 100, reps: 6 }, l, 0)).toBe(false)
    expect(sameAsLast({ reps: 5 }, undefined, 0)).toBe(false)
  })
})

describe('fieldAtX', () => {
  const v = describeSet({ weightKg: 100, reps: 5 }, 'weight_and_reps')
  it('left of the × is the first number, right of it the second', () => {
    expect(fieldAtX(10, v, 340)).toBe('weight')
    expect(fieldAtX(330, v, 340)).toBe('reps')
  })
  it('BW sends the tap to the other number', () => {
    expect(fieldAtX(5, describeSet({ reps: 8 }, 'bodyweight_reps'), 340)).toBe('reps')
  })
  it('a single number is always that number', () => {
    expect(fieldAtX(100, describeSet({ durationSec: 60 }, 'duration_only'), 340)).toBe('time')
  })
})
