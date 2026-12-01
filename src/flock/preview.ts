// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * What a `repr://runr/report?e=` link carries, read without writing anything, so the screen can ask before the run is added.
 * Pure of React Native: vitest runs it directly.
 */
import { RUNR_SOURCE, decodePayload, validateFlockEvent } from '@goose/flock-events'
import { formatDuration } from '../features/history/logic'
import { formatDate } from '../features/today/format'

export interface RunPreview {
  startedAt: number
  distanceM: number
  movingSec: number
}

/** The run in the link, or null when the link carries no valid Runr run (the screen then shows its error and writes nothing). */
export function previewRunLink(payload: string | undefined): RunPreview | null {
  const input = payload ? decodePayload(payload) : null
  if (input === null) return null
  const v = validateFlockEvent(input)
  if (!v.ok || v.event.type !== 'runr.run.completed' || v.event.source !== RUNR_SOURCE) return null
  const { session, run } = v.event
  return { startedAt: session.startedAt, distanceM: run.distanceM, movingSec: run.movingSec }
}

/** "Thu 5 Nov · 5.0 km · 30 min". */
export function runPreviewLine(p: RunPreview): string {
  return `${formatDate(p.startedAt)} · ${(p.distanceM / 1000).toFixed(1)} km · ${formatDuration(p.movingSec)}`
}
