// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// What a `careful` limit takes out of the plan. A careful limit used to keep every move and only cap the
// effort at 3 reps in reserve and halve the load steps. For some areas that is not enough: a careful shoulder still got
// overhead presses. These patterns are not usable at all while the limit is on, in new programs and in programs
// generated before the rule existed (read time, ext/careful.ts).
import type { BodyArea, Pattern } from '../types'

export const CAREFUL_EXCLUDES: Partial<Record<BodyArea, Pattern[]>> = {
  shoulder: ['v_push'],
}

/** What the engine calls the excluded work in its sentence. */
const WORDS: Partial<Record<Pattern, string>> = { v_push: 'overhead pressing' }

/** The patterns that are off while these areas are on `careful`. */
export function carefulExcludedPatterns(careful: Iterable<BodyArea>): Set<Pattern> {
  const out = new Set<Pattern>()
  for (const a of careful) for (const p of CAREFUL_EXCLUDES[a] ?? []) out.add(p)
  return out
}

export const isCarefulExcluded = (pattern: Pattern, careful: Iterable<BodyArea>): boolean => carefulExcludedPatterns(careful).has(pattern)

/** The areas of an assessment's limits that are on `careful`. */
export const carefulAreas = (limits: readonly { area: BodyArea; severity: 'avoid' | 'careful' }[]): Set<BodyArea> =>
  new Set(limits.filter((l) => l.severity === 'careful').map((l) => l.area))

/** "No overhead pressing while the shoulder limit is on." for the first careful area that takes something out; else undefined. */
export function carefulSentence(careful: Iterable<BodyArea>): string | undefined {
  for (const a of careful) {
    const p = CAREFUL_EXCLUDES[a]?.[0]
    if (p) return `No ${WORDS[p] ?? 'work for that area'} while the ${a.replace('_', ' ')} limit is on.`
  }
  return undefined
}
