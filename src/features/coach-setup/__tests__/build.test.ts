// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { bundledCatalog } from '../../../data/catalog/bundled'
import { loadCatalog } from '../../../data/catalog/loader'
import { seedExercises } from '../../../data/catalog/seed'
import { setup } from '../../../data/__tests__/helpers'
import { createCoach } from '../../../coach'
import { buildProgram } from '../build'
import { DEFAULT_DRAFT, applyPreset, type SetupDraft } from '../draft'

const MON = Date.UTC(2026, 10, 9, 7)

async function world() {
  const { repos } = await setup()
  await seedExercises(repos.exercises, await loadCatalog({ bundled: bundledCatalog }))
  const coach = createCoach(repos, { now: () => MON, utcOffsetMin: 0 })
  return { repos, coach }
}

const hybrid: SetupDraft = {
  ...DEFAULT_DRAFT, archetype: 'hybrid', equipment: [...applyPreset('bar_rings'), 'jump_rope'], daysPerWeek: 4, minutes: 45, level: 'intermediate',
  benchmarks: { pullUps: 8, plankSec: 60, squatReps: 30 },
}

describe('buildProgram', () => {
  it('plans through the coach and writes the profile and the primary goal that the manual-plan code reads', async () => {
    const w = await world()
    expect((await w.repos.profile.getProfile()).onboarded).toBe(false)
    const program = await buildProgram({ coach: w.coach, profile: w.repos.profile }, hybrid, MON)
    expect(program.blocks).toHaveLength(1)
    expect(program.goal).toEqual({ archetype: 'hybrid' })
    expect(program.assessment.equipment).toEqual(['pullup_bar', 'rings', 'jump_rope'])
    expect(program.assessment.benchmarks.map((b) => b.moveId)).toEqual(['pull-up', 'plank', 'bodyweight-squat'])
    expect(program.assessment.run).toEqual({ continuousMin: 20, weeklyMin: 60 })

    const p = await w.repos.profile.getProfile()
    expect(p).toMatchObject({ level: 'intermediate', equipment: ['pullup_bar', 'rings', 'jump_rope'], daysPerWeek: 4, sessionMinutes: 45, onboarded: true })
    expect((await w.repos.profile.primaryGoal())?.archetype).toBe('hybrid')
    expect(await w.coach.program()).toEqual(program)
  })

  it('building again replaces the program and keeps one primary goal', async () => {
    const w = await world()
    await buildProgram({ coach: w.coach, profile: w.repos.profile }, hybrid, MON)
    await buildProgram({ coach: w.coach, profile: w.repos.profile }, { ...hybrid, archetype: 'strength' }, MON)
    expect((await w.repos.profile.getGoals()).map((g) => g.archetype)).toEqual(['strength'])
    expect((await w.coach.program())?.goal.archetype).toBe('strength')
    expect(await w.repos.programs.list('active')).toHaveLength(1)
  })

  it('leaves the profile alone when the coach fails', async () => {
    const w = await world()
    const failing = { plan: () => Promise.reject(new Error('boom')) }
    await expect(buildProgram({ coach: failing, profile: w.repos.profile }, hybrid, MON)).rejects.toThrow('boom')
    expect((await w.repos.profile.getProfile()).onboarded).toBe(false)
    expect(await w.repos.profile.getGoals()).toEqual([])
  })
})
