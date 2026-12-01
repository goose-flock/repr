// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The check-in line on Finish. Pure: which tap gets the line, the question and the chips.
// All of it is a local template, free and offline; no model call.
import type { CheckinCause } from '../../coach/m2'

export type CheckinChip = 'bad_day' | 'too_heavy' | 'skip'

export const CHECKIN_CHIPS: readonly { value: CheckinChip; label: string }[] = [
  { value: 'bad_day', label: 'Bad day' },
  { value: 'too_heavy', label: 'Too heavy' },
  { value: 'skip', label: 'Skip' },
]

export interface CheckinTarget {
  scope: 'exercise' | 'session'
  /** The exercise the "Too hard" tap was on. Absent for a session tap. */
  sessionExerciseId?: string
  moveId?: string
  name?: string
}

export interface CheckinInput {
  sessionFeel: string | null
  /** Taps per session_exercise id. */
  exerciseFeel: Record<string, string>
  /** The session's exercises, in order. */
  exercises: readonly { id: string; exerciseId: string; exerciseName: string }[]
}

/** An exercise tapped "Too hard" gets the line (the first in session order); failing that, a session "Too hard". */
export function checkinTarget(i: CheckinInput): CheckinTarget | null {
  const e = i.exercises.find((x) => i.exerciseFeel[x.id] === 'too_hard')
  if (e) return { scope: 'exercise', sessionExerciseId: e.id, moveId: e.exerciseId, name: e.exerciseName }
  if (i.sessionFeel === 'too_hard') return { scope: 'session' }
  return null
}

/** Changes when the person taps a different thing "Too hard", so a new target shows the line again. */
export function checkinKey(t: CheckinTarget): string {
  return t.scope === 'exercise' ? `e:${t.sessionExerciseId}` : 's'
}

export function checkinQuestion(t: CheckinTarget): string {
  const subject = t.scope === 'exercise' && t.name ? `${t.name} felt too hard today.` : 'Today felt too hard.'
  return `${subject} Bad day, or is the weight too much?`
}

/** The cause a chip records. Skip records nothing. */
export function causeOf(chip: CheckinChip): CheckinCause | null {
  return chip === 'bad_day' ? 'bad_day' : chip === 'too_heavy' ? 'too_heavy' : null
}

/** The line that tells the model what the reply is about: ids from the person's own session, pool names only. */
export function checkinContext(sessionId: string, t: CheckinTarget, poolId: (id: string) => string = (id) => id): string {
  // the Finish screen holds the logged id (a catalog id or a `step:` key); record_checkin takes the pool id
  const what = t.scope === 'exercise' && t.name && t.moveId ? `the exercise "${t.name}" (id ${poolId(t.moveId)})` : t.scope === 'exercise' && t.name ? `the exercise "${t.name}"` : 'the workout'
  return `[The person marked ${what} too hard after finishing session ${sessionId}, and is replying to a check-in question. If they say why, you may call record_checkin.]`
}
