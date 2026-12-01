// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Repr -> runr: `repr.run.planned` v1. Pure: the coach's run hand-off in, a validated event out.
 * `reason` is Today's `why` sentence; `week` is that Monday week's run days. Repr never sends a plan whose modality is not
 * a run (the coach leaves those days out of the hand-off).
 */
import {
  CAP, EVENT_RUN_PLANNED, REPR_SOURCE, runPlannedId, validateRunPlanned,
  type RunPlannedDay, type RunPlannedEvent,
} from '@goose/flock-events'
import type { RunHandoff } from '../coach/m2'
import type { RunPlan } from '../coach/types'
import { runName } from '../coach/ext/describe'

/** The runr app on the phone. */
export const RUNR_PACKAGE = 'eu.gooseapps.flock.runr'

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`)

/**
 * A rough distance for a time-based run, so runr can show km and size the week's eggs: duration over the middle of the pace
 * range, to the nearest 100 m. Only for steady runs with a pace range (an interval session mixes paces, so it gets none).
 */
export function estimateDistanceM(run: RunPlan): number | null {
  if (!run.paceSecPerKm || run.intervals || !(run.durationSec > 0)) return null
  const mid = (run.paceSecPerKm[0] + run.paceSecPerKm[1]) / 2
  if (!(mid > 0)) return null
  const m = Math.round(((run.durationSec / mid) * 1000) / 100) * 100
  return m > 0 ? m : null
}

function planOf(run: RunPlan): RunPlannedEvent['plan'] {
  const distanceM = estimateDistanceM(run)
  return {
    kind: run.kind,
    durationSec: Math.round(run.durationSec),
    zone: run.zone,
    ...(distanceM ? { distanceM } : {}),
    ...(run.paceSecPerKm ? { paceSecPerKm: [run.paceSecPerKm[0], run.paceSecPerKm[1]] as [number, number] } : {}),
    ...(run.intervals ? { intervals: { reps: run.intervals.reps, workSec: run.intervals.workSec, restSec: run.intervals.restSec } } : {}),
  }
}

/** The event for a hand-off, or null when it does not pass the contract (never sends something runr would drop). */
export function buildRunPlanned(h: RunHandoff, now: number): RunPlannedEvent | null {
  const week: RunPlannedDay[] = h.week.slice(0, 7).map((d) => {
    const distanceM = estimateDistanceM(d.run)
    return { date: d.date, kind: d.run.kind, durationSec: Math.round(d.run.durationSec), ...(distanceM ? { distanceM } : {}) }
  })
  const reason = h.why?.trim()
  const ev: RunPlannedEvent = {
    v: 1,
    type: EVENT_RUN_PLANNED,
    id: runPlannedId(h.ref),
    source: REPR_SOURCE,
    issuedAt: now,
    ref: h.ref,
    date: h.date,
    title: runName(h.run),
    ...(reason ? { reason: clip(reason, CAP.reason) } : {}),
    plan: planOf(h.run),
    ...(week.length ? { week } : {}),
  }
  const checked = validateRunPlanned(ev)
  return checked.ok ? checked.event : null
}

/** What makes two plan events "the same" for runr: everything but `issuedAt`. Equal fingerprints are not sent twice. */
export function planFingerprint(ev: RunPlannedEvent): string {
  const { issuedAt: _issuedAt, ...rest } = ev
  void _issuedAt
  return JSON.stringify(rest)
}
