// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { createEngine } from '../../../coach'
import { requestFor, isOnlyStep } from '../change'
import { DEFAULT_DRAFT, draftFromProgram, toAssessment, toBenchmarks, toGoal, type SetupDraft } from '../draft'

const NOW = Date.UTC(2026, 10, 9, 7)
const base: SetupDraft = {
  ...DEFAULT_DRAFT, archetype: 'strength', equipment: ['pullup_bar', 'rings'], daysPerWeek: 4, minutes: 45, level: 'intermediate',
  limits: { shoulder: 'careful' }, benchmarks: { pullUps: 8 },
}
const program = createEngine().createProgram({ goal: toGoal(base), assessment: toAssessment(base, NOW), history: [], seed: 5, startedAt: NOW })
const current = () => draftFromProgram(program)

describe('requestFor', () => {
  it('asks for nothing when nothing changed', () => {
    for (const step of ['goal', 'equipment', 'time', 'limits', 'level'] as const) expect(requestFor(step, current(), program, NOW)).toBeNull()
  })

  it('goal: a replan with the new goal', () => {
    const r = requestFor('goal', { ...current(), archetype: 'hypertrophy' }, program, NOW)
    expect(r).toEqual({ kind: 'replan', goal: { archetype: 'hypertrophy' } })
  })

  it('goal: switching to one that runs brings a run block, since the old program had none', () => {
    const r = requestFor('goal', { ...current(), archetype: 'hybrid' }, program, NOW)
    expect(r).toEqual({ kind: 'replan', goal: { archetype: 'hybrid' }, assessment: { run: { continuousMin: 20, weeklyMin: 60 } } })
  })

  it('equipment: the same set in another order is no change', () => {
    expect(requestFor('equipment', { ...current(), equipment: ['rings', 'pullup_bar'] }, program, NOW)).toBeNull()
    expect(requestFor('equipment', { ...current(), equipment: ['rings', 'pullup_bar', 'jump_rope'] }, program, NOW)).toEqual({
      kind: 'equipment', equipment: ['rings', 'pullup_bar', 'jump_rope'],
    })
  })

  it('time: only what changed goes in the request', () => {
    expect(requestFor('time', { ...current(), daysPerWeek: 3 }, program, NOW)).toEqual({ kind: 'schedule', daysPerWeek: 3 })
    expect(requestFor('time', { ...current(), minutes: 30, preferredDays: [4, 1] }, program, NOW)).toEqual({
      kind: 'schedule', minutesPerSession: 30, preferredDays: [1, 4],
    })
  })

  it('limits: one area is a limit change, several are a new set of limits', () => {
    expect(requestFor('limits', { ...current(), limits: { shoulder: 'avoid' } }, program, NOW)).toEqual({ kind: 'limit', area: 'shoulder', severity: 'avoid' })
    expect(requestFor('limits', { ...current(), limits: {} }, program, NOW)).toEqual({ kind: 'limit', area: 'shoulder', severity: 'clear' })
    expect(requestFor('limits', { ...current(), limits: { shoulder: 'careful', knee: 'avoid' } }, program, NOW)).toEqual({ kind: 'limit', area: 'knee', severity: 'avoid' })
    expect(requestFor('limits', { ...current(), limits: { knee: 'avoid', wrist: 'careful' } }, program, NOW)).toEqual({
      kind: 'replan', assessment: { limits: [{ area: 'wrist', severity: 'careful' }, { area: 'knee', severity: 'avoid' }] },
    })
  })

  it('level: a retest is a replan with the new level and benchmarks', () => {
    const r = requestFor('level', { ...current(), level: 'advanced', benchmarks: { pullUps: 12, plankSec: 90 } }, program, NOW)
    expect(r).toEqual({ kind: 'replan', assessment: { level: 'advanced', benchmarks: toBenchmarks({ pullUps: 12, plankSec: 90 }, NOW) } })
  })

  it('never carries sets, reps, weights or rest', () => {
    const asks = [
      requestFor('goal', { ...current(), archetype: 'endurance' }, program, NOW),
      requestFor('time', { ...current(), daysPerWeek: 5 }, program, NOW),
      requestFor('level', { ...current(), level: 'beginner' }, program, NOW),
    ]
    for (const a of asks) expect(JSON.stringify(a)).not.toMatch(/"sets"|loadKg|restSec|weightKg/)
  })

  it('knows which names open one step alone', () => {
    expect(isOnlyStep('level')).toBe(true)
    expect(isOnlyStep('summary')).toBe(false)
    expect(isOnlyStep(undefined)).toBe(false)
  })
})
