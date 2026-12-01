// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The link between a body memory and Repr's limit on the same area. Reads the limit as the coach has it
 * now (overrides included) and clears it through the engine: `propose({ kind: 'limit', area, severity: 'clear' })`, then `apply`.
 */
import { useCallback } from 'react'
import type { CoachM2 } from '../../coach/m2'
import type { BodyArea } from '../../coach/types'
import type { useCoach as UseCoach } from '../coach/useCoach'

/** Is a limit on `area` in force right now? False when there is no program. */
export async function limitIsOn(coach: Pick<CoachM2, 'program'>, area: BodyArea): Promise<boolean> {
  const program = await coach.program()
  return !!program?.assessment.limits.some((l) => l.area === area)
}

export type ClearResult = { ok: true; proposalId: string } | { ok: false; reason: string }

/** Clear the limit through the engine. `proposalId` lets the caller's Undo call `coach.undo` within its window. */
export async function clearLimit(coach: Pick<CoachM2, 'propose' | 'apply'>, area: BodyArea): Promise<ClearResult> {
  const p = await coach.propose({ kind: 'limit', area, severity: 'clear' })
  if (!p.ok) return { ok: false, reason: p.reason }
  const a = await coach.apply(p.proposal)
  return a.ok ? { ok: true, proposalId: p.proposal.id } : { ok: false, reason: a.reason }
}

export function useLimitLink() {
  // Required here so the pure functions above load in plain node tests (useCoach pulls in expo-router); Metro resolves it.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useCoach } = require('../coach/useCoach') as { useCoach: typeof UseCoach }
  const coach = useCoach()
  const isOn = useCallback((area: BodyArea) => limitIsOn(coach, area).catch(() => false), [coach])
  const clear = useCallback(
    (area: BodyArea): Promise<ClearResult> => clearLimit(coach, area).catch(() => ({ ok: false as const, reason: 'The limit could not be cleared.' })),
    [coach],
  )
  const undoClear = useCallback((proposalId: string) => coach.undo(proposalId).catch(() => false), [coach])
  return { isOn, clear, undoClear }
}
