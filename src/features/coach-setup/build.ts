// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// "Build my program": one call to the coach, then the profile and goal rows that the manual-plan code reads.
// The coach is called first, so a failed build never leaves a profile that says onboarding is done.
import type { Coach } from '../../coach'
import type { Program } from '../../coach/types'
import type { Repos } from '../../data/repo'
import { toAssessment, toGoal, type SetupDraft } from './draft'

export async function buildProgram(
  deps: { coach: Pick<Coach, 'plan'>; profile: Repos['profile'] },
  draft: SetupDraft,
  now: number = Date.now(),
): Promise<Program> {
  const program = await deps.coach.plan(toGoal(draft), toAssessment(draft, now))
  await deps.profile.saveProfile({
    level: draft.level,
    equipment: [...draft.equipment],
    daysPerWeek: draft.daysPerWeek,
    sessionMinutes: draft.minutes,
    preferredDays: [...draft.preferredDays].sort((a, b) => a - b),
    onboarded: true,
  })
  // One primary goal: the new one replaces whatever was there.
  for (const g of await deps.profile.getGoals()) await deps.profile.removeGoal(g.id)
  await deps.profile.addGoal({ archetype: draft.archetype, priority: 1 })
  return program
}
