// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Repr's own reference for a coach day, the `ref` of `repr.run.planned` that runr echoes back in `run.planned.ref`
 *. A manual program day has no coach ref; it travels as `programDayId` instead.
 */
export const COACH_REF_PREFIX = 'coach:'

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** "coach:2026-11-21" for the local day 2026-11-21. */
export const coachRef = (date: string): string => `${COACH_REF_PREFIX}${date}`

/** The day a coach ref names, or null for anything that is not a coach ref. */
export function coachRefDate(ref: string | undefined): string | null {
  if (!ref || !ref.startsWith(COACH_REF_PREFIX)) return null
  const d = ref.slice(COACH_REF_PREFIX.length)
  return DAY.test(d) ? d : null
}
