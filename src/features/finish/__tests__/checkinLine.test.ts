// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { CHECKIN_CHIPS, causeOf, checkinContext, checkinKey, checkinQuestion, checkinTarget } from '../checkinLine'

const exercises = [
  { id: 'se1', exerciseId: 'bench-press', exerciseName: 'Bench press' },
  { id: 'se2', exerciseId: 'pull-up', exerciseName: 'Pull-up' },
]

describe('checkinTarget', () => {
  it('no "Too hard" tap, no line', () => {
    expect(checkinTarget({ sessionFeel: 'right', exerciseFeel: { se1: 'too_easy' }, exercises })).toBeNull()
    expect(checkinTarget({ sessionFeel: null, exerciseFeel: {}, exercises })).toBeNull()
  })

  it('an exercise tapped "Too hard" gets the line', () => {
    const t = checkinTarget({ sessionFeel: null, exerciseFeel: { se2: 'too_hard' }, exercises })
    expect(t).toEqual({ scope: 'exercise', sessionExerciseId: 'se2', moveId: 'pull-up', name: 'Pull-up' })
  })

  it('the first exercise in session order wins, and an exercise tap beats the session tap', () => {
    const t = checkinTarget({ sessionFeel: 'too_hard', exerciseFeel: { se2: 'too_hard', se1: 'too_hard' }, exercises })
    expect(t?.sessionExerciseId).toBe('se1')
  })

  it('a session "Too hard" alone gets the line for the session', () => {
    expect(checkinTarget({ sessionFeel: 'too_hard', exerciseFeel: {}, exercises })).toEqual({ scope: 'session' })
  })

  it('pain does not get the line', () => {
    expect(checkinTarget({ sessionFeel: 'pain', exerciseFeel: { se1: 'pain' }, exercises })).toBeNull()
  })
})

describe('question and chips', () => {
  it('names the exercise, or the session', () => {
    expect(checkinQuestion({ scope: 'exercise', name: 'Pull-up' })).toBe('Pull-up felt too hard today. Bad day, or is the weight too much?')
    expect(checkinQuestion({ scope: 'session' })).toBe('Today felt too hard. Bad day, or is the weight too much?')
  })

  it('has the three chips in order', () => {
    expect(CHECKIN_CHIPS.map((c) => c.label)).toEqual(['Bad day', 'Too heavy', 'Skip'])
  })

  it('chips map to causes; Skip records nothing', () => {
    expect(causeOf('bad_day')).toBe('bad_day')
    expect(causeOf('too_heavy')).toBe('too_heavy')
    expect(causeOf('skip')).toBeNull()
  })

  it('the key changes with the tapped exercise', () => {
    expect(checkinKey({ scope: 'session' })).toBe('s')
    expect(checkinKey({ scope: 'exercise', sessionExerciseId: 'se2' })).not.toBe(checkinKey({ scope: 'exercise', sessionExerciseId: 'se1' }))
  })
})

describe('checkinContext', () => {
  it('names the exercise by its pool id, so record_checkin accepts it', () => {
    const t = { scope: 'exercise' as const, sessionExerciseId: 'se1', moveId: 'pullups', name: 'Pull-up' }
    const poolId = (id: string) => (id === 'pullups' ? 'pull-up' : id)
    const line = checkinContext('s1', t, poolId)
    expect(line).toContain('(id pull-up)')
    expect(line).not.toContain('pullups')
    expect(line).toContain('session s1')
  })

  it('a step key maps through the coach too; a pool id stays', () => {
    const t = { scope: 'exercise' as const, moveId: 'step:pull-up/band', name: 'Banded pull-up' }
    expect(checkinContext('s1', t, () => 'pull-up-band')).toContain('(id pull-up-band)')
    expect(checkinContext('s1', { ...t, moveId: 'ring-dip', name: 'Ring dip' })).toContain('(id ring-dip)')
  })

  it('the workout as a whole has no id', () => {
    expect(checkinContext('s1', { scope: 'session' })).toContain('the workout')
  })
})
