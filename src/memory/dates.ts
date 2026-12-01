// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Local-day helpers for memories. A day is a `YYYY-MM-DD` string in the phone's zone; the zone is passed
 * in as minutes east of UTC (the coach's `deviceUtcOffset`), so everything here is pure and testable.
 */

const DAY_MS = 86_400_000
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

const pad = (n: number): string => String(n).padStart(2, '0')

/** The local calendar day of an instant. */
export function localDay(t: number, offsetMin: number): string {
  const d = new Date(t + offsetMin * 60_000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** True for a real calendar day in `YYYY-MM-DD` form (no 2026-02-30). */
export function isDay(s: string): boolean {
  const m = DAY_RE.exec(s)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = new Date(Date.UTC(y, mo - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d
}

const utcOf = (day: string): number => {
  const m = DAY_RE.exec(day)!
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

export function addDays(day: string, n: number): string {
  return localDay(utcOf(day) + n * DAY_MS, 0)
}

/** "12 Nov". */
export function shortDay(day: string): string {
  const d = new Date(utcOf(day))
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

/** "Sun 29 Nov". */
export function weekdayDay(day: string): string {
  return `${WEEKDAYS[new Date(utcOf(day)).getUTCDay()]} ${shortDay(day)}`
}

/** "Ends Sun 29 Nov". */
export function endsLine(endsOn: string): string {
  return `Ends ${weekdayDay(endsOn)}`
}

/** "Kept 12 Nov in Repr", plus " · linked to Repr's shoulder limit" when `linked` is given ("shoulder"). */
export function keptLine(createdAt: number, offsetMin: number, linked?: string): string {
  const base = `Kept ${shortDay(localDay(createdAt, offsetMin))} in Repr`
  return linked ? `${base} · linked to Repr's ${linked} limit` : base
}
