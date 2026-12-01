// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { formatLoad, intervalsText, loadText, mmss, paceText, reserveText, restText, runKindText, setsText } from '../format'

describe('program formatting', () => {
  it('writes sets and reps, holds and one-sided moves', () => {
    expect(setsText({ sets: 3, reps: [6, 8] })).toBe('3 × 6-8')
    expect(setsText({ sets: 4, reps: [5, 5] })).toBe('4 × 5')
    expect(setsText({ sets: 3, holdSec: 30 })).toBe('3 × 30 s')
    expect(setsText({ sets: 3, reps: [8, 10], unilateral: true })).toBe('3 × 8-10 each side')
  })

  it('weights come in the unit from Settings, and the coach says when it does not know yours yet', () => {
    expect(formatLoad(20, 'kg')).toBe('20 kg')
    expect(formatLoad(22.5, 'kg')).toBe('22.5 kg')
    expect(formatLoad(100, 'lb')).toBe('220 lb')
    expect(loadText('calibrate', 'kg')).toBe('Pick a weight')
    expect(loadText(60, 'lb')).toBe('132 lb')
    expect(loadText(undefined, 'kg')).toBeNull()
  })

  it('reserve and rest', () => {
    expect(reserveText(2)).toBe('2 in reserve')
    expect(reserveText(0)).toBe('No reserve')
    expect(restText(60)).toBe('60 s')
    expect(restText(90)).toBe('90 s')
    expect(restText(120)).toBe('2 min')
    expect(restText(150)).toBe('2:30 min')
  })

  it('names runs, including the ones done on a bike', () => {
    expect(runKindText({ kind: 'easy' })).toBe('Easy run')
    expect(runKindText({ kind: 'long' })).toBe('Long run')
    expect(runKindText({ kind: 'intervals' })).toBe('Intervals')
    expect(runKindText({ kind: 'easy', modality: 'bike' })).toBe('Easy bike')
    expect(runKindText({ kind: 'easy', modality: 'walk' })).toBe('Easy walk')
    expect(intervalsText({ reps: 6, workSec: 180, restSec: 90 })).toBe('6 × 3:00 hard, 1:30 easy')
  })

  it('writes a pace range per km or per mile', () => {
    expect(mmss(345)).toBe('5:45')
    expect(paceText([345, 380], 'km')).toBe('5:45-6:20 per km')
    expect(paceText([300, 360], 'mi')).toBe('8:03-9:39 per mi')
  })
})
