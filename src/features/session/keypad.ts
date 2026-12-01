// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The numeric keypad sheet's entry logic. Pure.
 *
 * - integer: reps. Digits only.
 * - decimal: weight, distance. Digits and one decimal point, at most two decimals.
 * - time: m:ss typed like a phone timer, digits fill from the right ("1","0","0" is 1:00).
 *
 * The first key after opening replaces the prefilled value; backspace edits it.
 */
import { formatClock, formatNumber } from '@goose/ui-native/logic'
import type { EntryKind } from './values'

export interface Entry {
  kind: EntryKind
  /** Digits as typed ("100.5", or for time just the digits "130"). */
  buffer: string
  /** The prefilled value has not been touched yet: the next digit replaces it. */
  fresh: boolean
}

export type Key = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'back' | 'clear'

const MAX_DIGITS = { integer: 4, decimal: 7, time: 4 } as const

export function openEntry(kind: EntryKind, value: number | null): Entry {
  if (value == null) return { kind, buffer: '', fresh: false }
  if (kind === 'time') {
    const s = Math.max(0, Math.round(value))
    const mm = Math.floor(s / 60)
    const ss = s % 60
    const digits = `${mm}${String(ss).padStart(2, '0')}`.replace(/^0+/, '')
    return { kind, buffer: digits, fresh: true }
  }
  return { kind, buffer: formatNumber(value) === '0' ? '' : formatNumber(value), fresh: true }
}

export function pressKey(e: Entry, key: Key): Entry {
  if (key === 'clear') return { ...e, buffer: '', fresh: false }
  if (key === 'back') {
    if (e.fresh) return { ...e, buffer: '', fresh: false }
    return { ...e, buffer: e.buffer.slice(0, -1), fresh: false }
  }
  const base = e.fresh ? '' : e.buffer
  if (key === '.') {
    if (e.kind !== 'decimal') return e
    if (base.includes('.')) return { ...e, buffer: base, fresh: false }
    return { ...e, buffer: `${base === '' ? '0' : base}.`, fresh: false }
  }
  // a digit
  if (e.kind === 'decimal') {
    const [, frac] = base.split('.')
    if (frac !== undefined && frac.length >= 2) return { ...e, buffer: base, fresh: false }
  }
  const next = base === '0' && e.kind !== 'decimal' ? key : base === '' && key === '0' && e.kind === 'time' ? '' : base + key
  if (next.replace('.', '').length > MAX_DIGITS[e.kind]) return { ...e, buffer: base, fresh: false }
  return { ...e, buffer: next, fresh: false }
}

/** The number typed, in the field's unit (seconds for time); null when nothing is typed. */
export function entryValue(e: Entry): number | null {
  if (e.buffer === '' || e.buffer === '.') return null
  if (e.kind === 'time') {
    const n = Number(e.buffer)
    const mm = Math.floor(n / 100)
    const ss = n % 100
    return mm * 60 + ss // "90" is 90 seconds, 1:30, like a stopwatch
  }
  const v = Number(e.buffer)
  return Number.isFinite(v) ? v : null
}

/** What the big preview shows while typing. */
export function entryDisplay(e: Entry): string {
  if (e.kind === 'time') {
    const v = entryValue(e)
    return formatClock(v ?? 0)
  }
  return e.buffer === '' ? '0' : e.buffer
}
