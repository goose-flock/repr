// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Why a session felt too hard: the cause a Finish chip or the model's record_checkin hands the coach.
//
// A cause is a `check_in` row of scope 'before' with the session id and a note `cause:<cause>[;move:<pool id>]`. It has no
// feel, so every screen that reads exercise and session taps skips it, and the coach reads it here. A bad day, bad sleep,
// stress or illness excuses the session (or just that move): its "too hard" tap still means no progression, so the weight
// stays, but a miss on it is not counted and a too-hard session does not take sets off or count as a fatigue signal. "Too
// heavy" excuses nothing: the rules that were already there stand. "Too light" is stored as a too-easy tap.
import type { CheckinCause } from '../m2'
import type { PlannedExercise, PoolMove } from '../types'
import { explain } from '../generate/text'
import { fmtLoad, type WeightUnit } from './preview'

export const EXCUSING = new Set<CheckinCause>(['bad_day', 'sleep', 'stress', 'ill'])
export const CAUSES: readonly CheckinCause[] = ['bad_day', 'sleep', 'stress', 'ill', 'too_heavy', 'too_light']

export const causeNote = (cause: CheckinCause, moveId?: string): string => `cause:${cause}${moveId ? `;move:${moveId}` : ''}`

export interface CauseMark { sessionId: string; moveId?: string; cause: CheckinCause }

/** The cause a stored check-in row carries, if it is a cause row. */
export function parseCause(row: { notes?: string | undefined; scope: string; sessionId?: string | undefined }): CauseMark | undefined {
  const m = /^cause:([a-z_]+)(?:;move:([\w-]+))?$/.exec(row.notes ?? '')
  if (!m || row.scope !== 'before' || !row.sessionId || !CAUSES.includes(m[1] as CheckinCause)) return undefined
  return { sessionId: row.sessionId, cause: m[1] as CheckinCause, ...(m[2] ? { moveId: m[2] } : {}) }
}

export interface Excusal { sessions: ReadonlySet<string>; moves: ReadonlySet<string> }
export const NO_EXCUSAL: Excusal = { sessions: new Set(), moves: new Set() }

/** Which sessions (whole) and which moves of a session (`<session id>|<pool id>`) the stored causes excuse. */
export function excusalOf(marks: readonly CauseMark[]): Excusal {
  const sessions = new Set<string>()
  const moves = new Set<string>()
  for (const m of marks) {
    if (!EXCUSING.has(m.cause)) continue
    if (m.moveId) moves.add(`${m.sessionId}|${m.moveId}`)
    else sessions.add(m.sessionId)
  }
  return { sessions, moves }
}
export const isExcused = (e: Excusal, sessionId: string, moveId: string): boolean => e.sessions.has(sessionId) || e.moves.has(`${sessionId}|${moveId}`)

const BECAUSE: Record<string, string> = { bad_day: 'One bad day', sleep: 'One short night', stress: 'One stressful day', ill: 'Being ill' }

/** "Next time pull-up stays at +7.5 kg for 5. One bad day doesn't move the plan." */
export function excusedSentence(cause: CheckinCause, o: { name: string; item?: PlannedExercise; move?: PoolMove; unit: WeightUnit }): string {
  const it = o.item
  const load = it && typeof it.loadKg === 'number' && it.loadKg > 0 ? `${o.move?.measure === 'added_load_reps' ? '+' : ''}${fmtLoad(it.loadKg, o.unit)} ${o.unit}` : undefined
  const reps = it?.reps ? (it.reps[0] === it.reps[1] ? String(it.reps[1]) : `${it.reps[0]}-${it.reps[1]}`) : undefined
  return explain('checkin_excused', { name: o.name.toLowerCase(), because: BECAUSE[cause] ?? 'One bad day', ...(load ? { load } : {}), ...(reps && load ? { reps } : {}) }).text
}

export const SESSION_EXCUSED = (cause: CheckinCause): string => `${BECAUSE[cause] ?? 'One bad day'} doesn't move the plan. Your weights stay where they are.`
