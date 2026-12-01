// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Repr -> Nibbl: `repr.session.finished` v1. Pure: a finished session in, a validated event out.
 *
 * The facts Nibbl needs to adjust the day's food target: when, how long, what kind, how much. The envelope `id` carries a
 * fingerprint of those facts, so an edited session is a new id with the same `sessionId` (Nibbl replaces its earlier
 * adjustment), and an unchanged session always has the same id.
 */
import {
  EVENT_SESSION_FINISHED, MAX_ID_LENGTH, REPR_SOURCE, contentId, validateSessionFinished,
  type SessionFinishedEvent, type SessionKind,
} from '@goose/flock-events'
import type { Session } from '../data/repo/session'

/** What Repr knows about an exercise that the session row does not carry. */
export interface ExerciseFacts { category: string; measurementType?: string }

const round1 = (n: number): number => Math.round(n * 10) / 10

/** `YYYY-MM-DD` of an instant on a clock that is `tzOffsetMin` minutes ahead of UTC (east is positive). */
export function localDay(at: number, tzOffsetMin: number): string {
  return new Date(at + tzOffsetMin * 60_000).toISOString().slice(0, 10)
}

/** The id of the event for a session with these facts. */
export const sessionFinishedId = (sessionId: string, fingerprint: string): string => `repr:session:${sessionId}:${fingerprint}`

/**
 * Null when there is nothing to tell: the session is not finished, no set was completed, or the facts do not pass the contract.
 * `now` is the envelope's `issuedAt`; `tzOffsetMin` is the phone's offset from UTC in minutes, east positive.
 */
export function buildSessionFinished(
  session: Session,
  exercises: ReadonlyMap<string, ExerciseFacts>,
  o: { now: number; tzOffsetMin: number },
): SessionFinishedEvent | null {
  const completedAt = session.completedAt
  if (completedAt == null) return null

  // completed work sets only: warm-ups and sets never ticked off are not training load
  const done = session.exercises
    .map((x) => ({ x, sets: x.sets.filter((s) => s.kind === 'work' && s.completedAt != null) }))
    .filter((d) => d.sets.length > 0)
  if (done.length === 0) return null
  const sets = done.flatMap((d) => d.sets)

  const seconds = session.durationSec ?? (completedAt - session.startedAt) / 1000
  const durationMin = Math.min(Math.max(Math.round(seconds / 60), 1), 24 * 60 - 1)

  let volume = 0
  let distance = 0
  const rpes: number[] = []
  for (const s of sets) {
    volume += (s.reps ?? 0) * ((s.weightKg ?? 0) + (s.addedLoadKg ?? 0))
    distance += s.distanceM ?? 0
    if (s.rpe != null) rpes.push(s.rpe)
  }

  const kind = kindOf(session, done.map((d) => ({ x: d.x, sets: d.sets })), exercises)
  const facts = {
    sessionId: session.id,
    date: localDay(session.startedAt, o.tzOffsetMin),
    startedAt: session.startedAt,
    completedAt,
    durationMin,
    kind,
    setsCompleted: sets.length,
    ...(volume > 0 ? { volumeKg: round1(volume) } : {}),
    ...(distance > 0 ? { distanceM: Math.round(distance) } : {}),
    ...(rpes.length ? { avgRpe: round1(rpes.reduce((a, b) => a + b, 0) / rpes.length) } : {}),
    ...(session.feel ? { feel: session.feel } : {}),
    ...(session.name ? { title: session.name.slice(0, 120) } : {}),
    ...(session.source !== 'app' && session.externalId ? { origin: { source: session.source, externalId: session.externalId } } : {}),
  }
  const id = sessionFinishedId(session.id, contentId(JSON.stringify(facts)))
  if (id.length > MAX_ID_LENGTH) return null
  const ev: SessionFinishedEvent = { v: 1, type: EVENT_SESSION_FINISHED, id, source: REPR_SOURCE, issuedAt: o.now, ...facts }
  return validateSessionFinished(ev).ok ? ev : null
}

/** The fingerprint part of an event's id: what changes when the session's facts change. */
export const fingerprintOf = (ev: SessionFinishedEvent): string => ev.id.slice(`repr:session:${ev.sessionId}:`.length)

function kindOf(
  session: Session,
  done: { x: Session['exercises'][number]; sets: Session['exercises'][number]['sets'] }[],
  exercises: ReadonlyMap<string, ExerciseFacts>,
): SessionKind {
  if (session.source === 'runr') return 'run'
  const cats = new Set(done.map((d) => exercises.get(d.x.exerciseId)?.category ?? 'other'))
  if (cats.size !== 1) return 'mixed'
  const [only] = [...cats]
  if (only === 'strength') return 'strength'
  if (only === 'flexibility') return 'mobility'
  if (only === 'cardio') {
    const everyDistance = done.every((d) => (exercises.get(d.x.exerciseId)?.measurementType ?? d.x.measurementType) === 'distance_and_duration')
    const hasDistance = done.some((d) => d.sets.some((s) => (s.distanceM ?? 0) > 0))
    return everyDistance && hasDistance ? 'run' : 'conditioning'
  }
  return 'mixed'
}
