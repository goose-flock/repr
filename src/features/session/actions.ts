// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Session actions that touch the repositories but not the screen. Testable against the in-memory database. */
import type { Repos } from '../../data/repo'
import { nextBlockPosition } from './machine'

/**
 * The exercise picker lives in features/plans (route `/picker`, hand-off in features/plans/pickerResult.ts):
 * the session screen pushes it with a requestId, and `usePickerResult` hands back the exercise, which
 * `addExerciseToSession` then adds.
 */
export const PICKER_ROUTE = '/picker'

/** Add an exercise as its own straight block after everything else, prefilled from last time. */
export async function addExerciseToSession(repos: Repos, sessionId: string, exerciseId: string, sets = 3): Promise<string> {
  const s = await repos.sessions.get(sessionId)
  if (!s) throw new Error('No such session')
  return repos.sessions.addExercise(sessionId, exerciseId, { sets, blockPosition: nextBlockPosition(s), blockType: 'straight' })
}

/** One more set for an exercise, starting from its previous set. */
export async function addSetTo(repos: Repos, sessionExerciseId: string): Promise<string> {
  return repos.sessions.addSet(sessionExerciseId)
}

export interface FinishResult {
  kind: 'finished' | 'discarded'
}

/** Finish early. A session with nothing logged is discarded instead of leaving an empty record. */
export async function finishSession(repos: Repos, sessionId: string): Promise<FinishResult> {
  const s = await repos.sessions.get(sessionId)
  if (!s) throw new Error('No such session')
  const logged = s.exercises.some((x) => x.sets.some((t) => t.completedAt != null))
  if (!logged) {
    await repos.sessions.discard(sessionId)
    return { kind: 'discarded' }
  }
  await repos.sessions.finish(sessionId)
  return { kind: 'finished' }
}
