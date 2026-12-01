// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Repr's receive side for runr: `runr.run.completed` v1 in, a Run session in History and a run
 * the coach counts out. Pure of React Native, so vitest runs it against the in-memory database.
 *
 *   validate (validateFlockEvent) -> bind the Run exercise -> sessions.importExternal (idempotent on source + externalId)
 *   -> when run.planned.ref is a coach day: coach.reportRun, which replaces a hand-logged "I ran it" for that day
 *
 * Nothing here throws: a bad event comes back as `invalid`, a database failure as `failed`.
 */
import {
  RUNR_SOURCE, bindRunExercise, validateFlockEvent, type RunCompletedEvent, type RunPlan as FlockRunPlan,
} from '@goose/flock-events'
import type { CoachM2 } from '../coach/m2'
import type { RunPlan } from '../coach/types'
import type { Repos } from '../data/repo'
import { coachRefDate } from './refs'

export type ReceiveResult =
  | { kind: 'imported'; sessionId: string; created: boolean; coach: boolean }
  | { kind: 'ignored'; reason: 'unknown-type' | 'not-for-repr' }
  | { kind: 'invalid'; errors: string[] }
  | { kind: 'failed'; error: string }

export interface ReceiveDeps {
  repos: Pick<Repos, 'exercises' | 'sessions'>
  coach: Pick<CoachM2, 'reportRun'>
}

/** runr's `run.planned` echo mapped back to the coach's RunPlan; undefined when it does not carry what the coach needs. */
export function coachPlanOf(p: FlockRunPlan | undefined): RunPlan | undefined {
  if (!p?.kind || !p.durationSec || !p.zone) return undefined
  return {
    kind: p.kind,
    durationSec: p.durationSec,
    zone: p.zone,
    ...(p.paceRangeSecPerKm ? { paceSecPerKm: [p.paceRangeSecPerKm[0], p.paceRangeSecPerKm[1]] as [number, number] } : {}),
    ...(p.intervals ? { intervals: { ...p.intervals } } : {}),
  }
}

/** Repr's Run exercise: the catalog's "Run" (alias of Running, Outdoor), or one made once when the catalog is not seeded. */
async function runExerciseId(repos: ReceiveDeps['repos']): Promise<string> {
  return (await repos.exercises.createCustom({ name: 'Run', category: 'cardio', measurementType: 'distance_and_duration' })).id
}

async function importRun(ev: RunCompletedEvent, deps: ReceiveDeps): Promise<ReceiveResult> {
  const { session, run } = ev
  const bound = bindRunExercise(session, await runExerciseId(deps.repos))
  const { session: stored, created } = await deps.repos.sessions.importExternal(bound).catch((e: unknown) => {
    // a program day that is gone here (a deleted manual program) must not lose the run: take it in without the link
    if (bound.programDayId === undefined) throw e
    const { programDayId: _gone, ...rest } = bound
    void _gone
    return deps.repos.sessions.importExternal(rest)
  })
  const planned = run.planned
  const dayRef = coachRefDate(planned?.ref) ? planned?.ref : undefined
  if (dayRef) {
    // the coach counts the run and its feel; moving time, not elapsed, so pace means what runr showed
    const durationSec = run.movingSec > 0 ? run.movingSec : session.durationSec ?? 0
    const plan = coachPlanOf(planned)
    await deps.coach.reportRun({
      at: session.startedAt,
      durationSec,
      distanceM: run.distanceM,
      ...(session.feel ? { feel: session.feel } : {}),
      ...(plan ? { planned: plan } : {}),
      ref: dayRef,
      origin: { source: session.source, externalId: session.externalId },
    })
  }
  return { kind: 'imported', sessionId: stored.id, created, coach: !!dayRef }
}

/** Anything that arrived from runr (a link, an intent, a file): validate it and take it in. */
export async function receiveFlockEvent(input: unknown, deps: ReceiveDeps): Promise<ReceiveResult> {
  const v = validateFlockEvent(input)
  if (!v.ok) return 'unknownType' in v ? { kind: 'ignored', reason: 'unknown-type' } : { kind: 'invalid', errors: v.errors }
  if (v.event.type !== 'runr.run.completed' || v.event.source !== RUNR_SOURCE) return { kind: 'ignored', reason: 'not-for-repr' }
  try {
    return await importRun(v.event, deps)
  } catch (e) {
    return { kind: 'failed', error: e instanceof Error ? e.message : String(e) }
  }
}
