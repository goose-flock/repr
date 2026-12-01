// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// What a change from the program screen or You asks of the engine. The setup steps are reused, one at a
// time, prefilled from the program the user has now. The result is a ChangeRequest for coach.propose, or null when
// nothing differs. There is no way to ask for sets, reps or weights here, on purpose.
import type { ChangeRequest } from '../../coach/m2'
import type { Program } from '../../coach/types'
import { draftFromProgram, runFor, toBenchmarks, toLimits, type SetupDraft } from './draft'
import { AREAS, goalHasRuns } from './labels'

/** The steps that can run alone. 'level' is also how a block review retests benchmarks. */
export type OnlyStep = 'goal' | 'equipment' | 'time' | 'limits' | 'level'
export const ONLY_STEPS: readonly OnlyStep[] = ['goal', 'equipment', 'time', 'limits', 'level']
export const isOnlyStep = (v: unknown): v is OnlyStep => typeof v === 'string' && (ONLY_STEPS as readonly string[]).includes(v)

/** Key order must not matter: the draft is built in the order the user typed. */
const canon = (o: object): string => JSON.stringify(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)))
const sameSet = <T,>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((x) => b.includes(x))

export function requestFor(only: OnlyStep, draft: SetupDraft, program: Program, now: number): ChangeRequest | null {
  const cur = draftFromProgram(program)
  switch (only) {
    case 'goal': {
      if (draft.archetype === cur.archetype) return null
      // A goal that runs needs a run block; the program of a goal that did not run has none.
      const run = goalHasRuns(draft.archetype) && !program.assessment.run ? runFor(draft.archetype, cur.level, {}) : undefined
      return { kind: 'replan', goal: { archetype: draft.archetype }, ...(run ? { assessment: { run } } : {}) }
    }
    case 'equipment':
      return sameSet(draft.equipment, cur.equipment) ? null : { kind: 'equipment', equipment: [...draft.equipment] }
    case 'time': {
      const days = draft.daysPerWeek !== cur.daysPerWeek
      const mins = draft.minutes !== cur.minutes
      const pref = !sameSet(draft.preferredDays, cur.preferredDays)
      if (!days && !mins && !pref) return null
      return {
        kind: 'schedule',
        ...(days ? { daysPerWeek: draft.daysPerWeek } : {}),
        ...(mins ? { minutesPerSession: draft.minutes } : {}),
        ...(pref ? { preferredDays: [...draft.preferredDays].sort((a, b) => a - b) } : {}),
      }
    }
    case 'limits': {
      const changed = AREAS.filter((a) => draft.limits[a] !== cur.limits[a])
      if (!changed.length) return null
      // One area is a limit change the engine can phrase on its own; several are a new set of limits for the program.
      if (changed.length === 1) return { kind: 'limit', area: changed[0]!, severity: draft.limits[changed[0]!] ?? 'clear' }
      return { kind: 'replan', assessment: { limits: toLimits(draft.limits) } }
    }
    case 'level': {
      const run = runFor(draft.archetype, draft.level, draft.run)
      const same =
        draft.level === cur.level &&
        canon(draft.benchmarks) === canon(cur.benchmarks) &&
        JSON.stringify(run ?? null) === JSON.stringify(program.assessment.run ?? null)
      if (same) return null
      return { kind: 'replan', assessment: { level: draft.level, benchmarks: toBenchmarks(draft.benchmarks, now), ...(run ? { run } : {}) } }
    }
  }
}
