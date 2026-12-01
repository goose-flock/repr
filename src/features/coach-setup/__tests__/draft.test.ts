// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import {
  BLOCK_LINE, DEFAULT_DRAFT, RUN_DEFAULTS, applyPreset, cycleLimit, draftFromProgram, equipmentText, hasBenchmarkInput, limitsText, parseCount,
  presetOf, setLimit, summaryLines, timeText, toAssessment, toBenchmarks, toGoal, toggleEquipment, type SetupDraft,
} from '../draft'
import { createEngine } from '../../../coach'
import { EQUIPMENT_CHIPS, EQUIPMENT_PRESETS, minuteOptions, snapMinutes } from '../labels'

const NOW = Date.UTC(2026, 10, 9, 7)
const draft = (p: Partial<SetupDraft> = {}): SetupDraft => ({ ...DEFAULT_DRAFT, ...p })

describe('setup draft to the engine input', () => {
  it('maps the answers onto Goal and Assessment', () => {
    const d = draft({ archetype: 'strength', equipment: ['pullup_bar', 'rings'], daysPerWeek: 4, minutes: 60, level: 'intermediate', limits: { shoulder: 'careful', knee: 'avoid' } })
    expect(toGoal(d)).toEqual({ archetype: 'strength' })
    const a = toAssessment(d, NOW)
    expect(a.level).toBe('intermediate')
    expect(a.equipment).toEqual(['pullup_bar', 'rings'])
    expect(a.daysPerWeek).toBe(4)
    expect(a.minutesPerSession).toBe(60)
    expect(a.limits).toEqual([{ area: 'shoulder', severity: 'careful' }, { area: 'knee', severity: 'avoid' }])
    expect(a.run).toBeUndefined()
    expect(a.preferredDays).toBeUndefined()
  })

  it('gives goals that run a run block by level when no benchmark was typed', () => {
    for (const level of ['beginner', 'intermediate', 'advanced'] as const) {
      expect(toAssessment(draft({ archetype: 'hybrid', level }), NOW).run).toEqual(RUN_DEFAULTS[level])
    }
    expect(RUN_DEFAULTS).toEqual({
      beginner: { continuousMin: 10, weeklyMin: 30 }, intermediate: { continuousMin: 20, weeklyMin: 60 }, advanced: { continuousMin: 30, weeklyMin: 120 },
    })
    expect(toAssessment(draft({ archetype: 'endurance' }), NOW).run).toBeDefined()
    expect(toAssessment(draft({ archetype: 'general' }), NOW).run).toBeDefined()
    expect(toAssessment(draft({ archetype: 'calisthenics' }), NOW).run).toBeUndefined()
    expect(toAssessment(draft({ archetype: 'hypertrophy' }), NOW).run).toBeUndefined()
  })

  it('keeps a typed run benchmark and never lets the weekly minutes fall under the longest run', () => {
    const a = toAssessment(draft({ archetype: 'hybrid', level: 'beginner', run: { continuousMin: 25 } }), NOW)
    expect(a.run).toEqual({ continuousMin: 25, weeklyMin: 30 })
    const b = toAssessment(draft({ archetype: 'hybrid', run: { continuousMin: 40, weeklyMin: 20 } }), NOW)
    expect(b.run).toEqual({ continuousMin: 40, weeklyMin: 40 })
  })

  it('turns typed benchmarks into pool moves and skips blanks', () => {
    expect(toBenchmarks({ pushUps: 20, pullUps: 8, plankSec: 60, squatReps: 30 }, NOW)).toEqual([
      { moveId: 'push-up', reps: 20, at: NOW }, { moveId: 'pull-up', reps: 8, at: NOW },
      { moveId: 'plank', holdSec: 60, at: NOW }, { moveId: 'bodyweight-squat', reps: 30, at: NOW },
    ])
    expect(toBenchmarks({}, NOW)).toEqual([])
    expect(toBenchmarks({ pushUps: 0 }, NOW)).toEqual([])
  })

  it('sorts preferred days and leaves them out when there are none', () => {
    expect(toAssessment(draft({ preferredDays: [4, 0, 2] }), NOW).preferredDays).toEqual([0, 2, 4])
    expect('preferredDays' in toAssessment(draft({ preferredDays: [] }), NOW)).toBe(false)
  })

  it('builds a program the engine accepts, and reads the same answers back from it', () => {
    const d = draft({
      archetype: 'hybrid', equipment: ['pullup_bar', 'rings', 'jump_rope'], daysPerWeek: 4, minutes: 45, level: 'intermediate',
      limits: { wrist: 'careful' }, benchmarks: { pullUps: 8, plankSec: 60 }, run: { continuousMin: 20, weeklyMin: 40 },
    })
    const program = createEngine().createProgram({ goal: toGoal(d), assessment: toAssessment(d, NOW), history: [], seed: 3, startedAt: NOW })
    const back = draftFromProgram(program)
    expect(back).toEqual({ ...d, from: 'program' })
  })

  it('parses benchmark text as a whole number from 1 up', () => {
    expect(parseCount('12')).toBe(12)
    expect(parseCount(' 8 reps')).toBe(8)
    expect(parseCount('')).toBeUndefined()
    expect(parseCount('0')).toBeUndefined()
    expect(parseCount('abc')).toBeUndefined()
    expect(parseCount('9999')).toBe(500)
  })
})

describe('equipment', () => {
  it('a preset fills the chips and is recognised from them', () => {
    for (const p of EQUIPMENT_PRESETS) {
      expect(presetOf(applyPreset(p.id))).toBe(p.id)
      for (const e of p.equipment) expect(EQUIPMENT_CHIPS).toContain(e)
    }
    expect(applyPreset('nothing')).toEqual([])
  })

  it('changing one chip leaves the preset', () => {
    const chips = toggleEquipment(applyPreset('bar_rings'), 'jump_rope')
    expect(presetOf(chips)).toBeNull()
    expect(chips).toEqual(['pullup_bar', 'rings', 'jump_rope'])
    expect(toggleEquipment(chips, 'jump_rope')).toEqual(['pullup_bar', 'rings'])
    expect(presetOf(toggleEquipment(chips, 'jump_rope'))).toBe('bar_rings')
  })

  it('has a chip for every Equipment value except none', () => {
    expect(EQUIPMENT_CHIPS).toHaveLength(16)
    expect(EQUIPMENT_CHIPS).not.toContain('none')
  })

  it('says it in words', () => {
    expect(equipmentText([])).toBe('Nothing')
    expect(equipmentText(['pullup_bar', 'rings'])).toBe('Bar and rings')
    expect(equipmentText(['pullup_bar', 'rings', 'jump_rope'])).toBe('Pull-up bar, Rings, Jump rope')
    expect(equipmentText(['pullup_bar', 'rings', 'jump_rope', 'bands', 'box'])).toBe('Pull-up bar, Rings, Jump rope and 2 more')
  })
})

describe('limits', () => {
  it('cycles none, careful, avoid, none', () => {
    expect(cycleLimit(undefined)).toBe('careful')
    expect(cycleLimit('careful')).toBe('avoid')
    expect(cycleLimit('avoid')).toBeUndefined()
  })

  it('removes the area when it comes back to none', () => {
    let l = setLimit({}, 'knee')
    expect(l).toEqual({ knee: 'careful' })
    l = setLimit(l, 'knee')
    expect(l).toEqual({ knee: 'avoid' })
    l = setLimit(l, 'knee')
    expect(l).toEqual({})
    expect(limitsText(l)).toBe('None')
    expect(limitsText({ shoulder: 'careful', knee: 'avoid' })).toBe('Shoulder (careful), Knee (avoid)')
  })
})

describe('time and level', () => {
  it('lists the allowed minutes and adds the user own value', () => {
    expect(minuteOptions(45)).toEqual([20, 30, 45, 60, 75, 90])
    expect(minuteOptions(50)).toEqual([20, 30, 45, 50, 60, 75, 90])
    expect(snapMinutes(52)).toBe(45)
    expect(snapMinutes(53)).toBe(60)
    expect(snapMinutes(500)).toBe(90)
  })

  it('knows when the level step has input, so its button says Skip or Next', () => {
    expect(hasBenchmarkInput(draft())).toBe(false)
    expect(hasBenchmarkInput(draft({ benchmarks: { pushUps: 10 } }))).toBe(true)
    expect(hasBenchmarkInput(draft({ run: { weeklyMin: 30 } }))).toBe(true)
  })

  it('summarises one line per answer', () => {
    const lines = summaryLines(draft({ archetype: 'hybrid', equipment: applyPreset('bar_rings'), daysPerWeek: 4, minutes: 45, preferredDays: [0, 2, 4, 5], level: 'intermediate', benchmarks: { pullUps: 8 } }))
    expect(lines.map((l) => l.step)).toEqual(['goal', 'equipment', 'time', 'limits', 'level'])
    expect(lines.map((l) => l.value)).toEqual(['Hybrid', 'Bar and rings', '4 days a week, 45 min, Mon Wed Fri Sat', 'None', 'Intermediate, 1 benchmark'])
    expect(timeText(draft())).toBe('3 days a week, 45 min')
    expect(BLOCK_LINE).toBe('Your first block: 4 weeks, 3 hard and 1 easy.')
  })
})
