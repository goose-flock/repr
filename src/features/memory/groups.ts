// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * "What Goosie knows": pure grouping, counts, sub lines and the red egg rule. No React in here.
 */
import type { BodyArea } from '../../coach/types'
import type { Memory, MemoryKind } from '../../goosie/contracts'
import { addDays, endsLine, keptLine, weekdayDay } from '../../memory/dates'

export const GROUP_ORDER: readonly MemoryKind[] = ['body', 'food', 'training', 'life', 'correction']

/** Group titles as the screen shows them (the Label component uppercases). */
export const GROUP_TITLES: Record<MemoryKind, string> = {
  body: 'Body', food: 'Food', training: 'Training', life: 'Life', correction: 'Corrections',
}

export interface MemoryRow {
  memory: Memory
  /** "Kept 12 Nov in Repr · linked to Repr's shoulder limit", "Ends Sun 29 Nov"; none for a plain memory. */
  sub?: string
  /** A red egg marks an allergy line. */
  allergy: boolean
}
export interface MemoryGroup {
  kind: MemoryKind
  title: string
  count: number
  rows: MemoryRow[]
}

/** An allergy line starts with "Allergic" (any case). */
export const isAllergy = (text: string): boolean => /^\s*allergic\b/i.test(text)

export const areaWord = (a: BodyArea): string => a.replace('_', ' ')

export function subLine(m: Memory, offsetMin: number): string | undefined {
  if (m.limitArea) {
    const kept = keptLine(m.createdAt, offsetMin, areaWord(m.limitArea))
    return m.endsOn ? `${kept} · ends ${weekdayDay(m.endsOn)}` : kept
  }
  return m.endsOn ? endsLine(m.endsOn) : undefined
}

/** Groups in the fixed order, empty groups left out, rows newest first (the order `current()` hands them in is kept). */
export function groupMemories(list: readonly Memory[], offsetMin: number): MemoryGroup[] {
  return GROUP_ORDER.flatMap((kind) => {
    const rows = list
      .filter((m) => m.kind === kind)
      .map((m): MemoryRow => ({ memory: m, sub: subLine(m, offsetMin), allergy: isAllergy(m.text) }))
    return rows.length ? [{ kind, title: GROUP_TITLES[kind], count: rows.length, rows }] : []
  })
}

/** The question the Delete flow asks for a memory linked to a limit. */
export const limitQuestion = (area: BodyArea): string => `Also clear Repr's ${areaWord(area)} limit?`

// -- end dates the edit sheet offers -----------------------------------------------------------------------------------

export type EndChoice = 'none' | 'keep' | '7' | '14' | '30'

/** "No end", the memory's own end date when it has one, then a week, two weeks, a month from today. */
export function endOptions(endsOn: string | undefined): { value: EndChoice; label: string }[] {
  return [
    { value: 'none', label: 'No end' },
    ...(endsOn ? [{ value: 'keep' as const, label: endsLine(endsOn).replace(/^Ends /, '') }] : []),
    { value: '7', label: '1 week' },
    { value: '14', label: '2 weeks' },
    { value: '30', label: '1 month' },
  ]
}

/** The `endsOn` a choice stands for (undefined = no end). `today` is local YYYY-MM-DD. */
export function resolveEnd(choice: EndChoice, today: string, current: string | undefined): string | undefined {
  if (choice === 'none') return undefined
  if (choice === 'keep') return current
  return addDays(today, Number(choice))
}
