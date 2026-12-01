// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Pure recap logic for the Finish screen: stats in the user's units, PR rows, feel note. No react-native. */
import type { Feel, Session, SessionPr, SessionSet } from '../../data/repo/session'
import type { FigureParts } from '@goose/ui-native/logic'
import { formatClock, formatNumber } from '@goose/ui-native/logic'

export type WeightUnit = 'kg' | 'lb'
export type DistanceUnit = 'km' | 'mi'
export interface Units {
  weightUnit: WeightUnit
  distanceUnit: DistanceUnit
}

const KG_PER_LB = 0.45359237
const M_PER_MI = 1609.344

export const toWeight = (kg: number, u: WeightUnit): number => (u === 'lb' ? kg / KG_PER_LB : kg)
export const toDistance = (m: number, u: DistanceUnit): number => (u === 'mi' ? m / M_PER_MI : m / 1000)

/** 2013 -> "2,013". Manual, so it does not depend on Hermes Intl. */
export function thousands(n: number): string {
  const [i, f] = String(n).split('.')
  const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return f ? `${g}.${f}` : g
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** Weight shown with at most one decimal: 102.5, 225.4. */
export const weightText = (kg: number, u: WeightUnit): string => formatNumber(round1(toWeight(kg, u)))

const isWork = (s: SessionSet) => s.kind === 'work' && s.completedAt != null

export interface Stat {
  value: string
  label: string
}

export interface RecapStats {
  time: Stat
  sets: Stat
  /** Volume when there is any lifted load, else distance, else total reps. */
  third: Stat
}

export function recapStats(session: Session, units: Units): RecapStats {
  const sets = session.exercises.flatMap((e) => e.sets).filter(isWork)
  const volumeKg = sets.reduce((a, s) => a + (s.weightKg ?? 0) * (s.reps ?? 0), 0)
  const distanceM = sets.reduce((a, s) => a + (s.distanceM ?? 0), 0)
  const reps = sets.reduce((a, s) => a + (s.reps ?? 0), 0)
  const heldSec = sets.reduce((a, s) => a + (s.reps ? 0 : (s.durationSec ?? 0)), 0)
  let third: Stat
  if (volumeKg > 0) {
    third = { value: thousands(Math.round(toWeight(volumeKg, units.weightUnit))), label: `${units.weightUnit} volume` }
  } else if (distanceM > 0) {
    third = { value: formatNumber(round1(toDistance(distanceM, units.distanceUnit))), label: units.distanceUnit }
  } else if (reps === 0 && heldSec > 0) {
    // an all-timed session has no reps to count: show the time under tension instead
    third = { value: formatClock(heldSec), label: 'held' }
  } else {
    third = { value: thousands(reps), label: 'reps' }
  }
  const sec = session.durationSec ?? (session.completedAt ? Math.round((session.completedAt - session.startedAt) / 1000) : 0)
  return {
    time: { value: formatClock(sec), label: 'time' },
    sets: { value: String(sets.length), label: 'sets' },
    third,
  }
}

export interface PrView {
  id: string
  exerciseName: string
  /** "Barbell back squat, set 4" (set only when known). */
  title: string
  /** Which record, when it is not plain weight: "Est. 1RM". */
  kind?: string
  figure: FigureParts
  was?: string
}

const KIND: Record<string, string | undefined> = {
  weight: undefined,
  e1rm: 'Est. 1RM',
  volume: 'Set volume',
  reps: 'Reps',
  duration: 'Time',
  distance: 'Distance',
  pace: 'Pace',
  rounds: 'Rounds',
}
const ORDER = ['weight', 'e1rm', 'volume', 'reps', 'distance', 'pace', 'duration', 'rounds']

/** "5:12" for 312 seconds per km. */
export const paceText = (secPerKm: number, u: DistanceUnit): string =>
  formatClock(u === 'mi' ? secPerKm * (M_PER_MI / 1000) : secPerKm)

interface Shown {
  value: string
  unit?: string
}
function showValue(type: string, v: number, u: Units): Shown {
  switch (type) {
    case 'weight':
    case 'e1rm':
    case 'volume':
      return { value: type === 'volume' ? thousands(Math.round(toWeight(v, u.weightUnit))) : weightText(v, u.weightUnit), unit: u.weightUnit }
    case 'reps':
      return { value: String(Math.round(v)), unit: 'reps' }
    case 'duration':
      return { value: formatClock(v) }
    case 'distance':
      return { value: formatNumber(round1(toDistance(v, u.distanceUnit))), unit: u.distanceUnit }
    case 'pace':
      return { value: paceText(v, u.distanceUnit), unit: `/${u.distanceUnit}` }
    default:
      return { value: formatNumber(v), unit: 'rounds' }
  }
}

export function prView(pr: SessionPr, session: Session, units: Units): PrView {
  const ex = session.exercises.find((e) => e.exerciseId === pr.exerciseId)
  const name = ex?.exerciseName ?? 'Exercise'
  const setIndex = pr.sessionSetId && ex ? ex.sets.findIndex((s) => s.id === pr.sessionSetId) : -1
  const set = setIndex >= 0 ? ex?.sets[setIndex] : undefined
  // "set 3" counts work sets only: warm-ups do not take a number
  const setNumber = setIndex >= 0 && ex ? ex.sets.slice(0, setIndex + 1).filter((s) => s.kind !== 'warmup').length : 0
  const now = showValue(pr.type, pr.value, units)
  const figure: FigureParts = { value: now.value, unit: now.unit }
  // A weight record is read as "100 kg × 5": show the reps of the set that did it.
  if (pr.type === 'weight' && set?.reps) figure.times = String(set.reps)
  let was: string | undefined
  if (pr.previousValue != null) {
    const p = showValue(pr.type, pr.previousValue, units)
    was = `Was ${p.value}${p.unit ? ` ${p.unit}` : ''}`
  } else {
    was = 'First time'
  }
  return {
    id: pr.id,
    exerciseName: name,
    title: setNumber > 0 ? `${name}, set ${setNumber}` : name,
    kind: KIND[pr.type],
    figure,
    was,
  }
}

/** PRs best-first (weight, e1RM, volume, ...), one view each. */
export function prViews(session: Session, units: Units): PrView[] {
  const rank = (t: string) => {
    const i = ORDER.indexOf(t)
    return i < 0 ? ORDER.length : i
  }
  return [...session.prs]
    .sort((a, b) => rank(a.type) - rank(b.type) || b.achievedAt - a.achievedAt)
    .map((p) => prView(p, session, units))
}

export const feelWord: Record<Feel, string> = { too_easy: 'Too easy', right: 'Right', too_hard: 'Too hard', pain: 'Pain' }
export const feelShort: Record<Feel, string> = { too_easy: 'Easy', right: 'Right', too_hard: 'Hard', pain: 'Pain' }

/**
 * One plain line under the feel check-in. It says only what the app does: the answer is saved with the
 * session. Nothing adapts yet in the free app, so it promises nothing and has no coach voice.
 */
export function feelNote(feel: Feel | null | undefined): string | null {
  if (!feel) return null
  return feel === 'pain' ? 'Pain noted. Saved with this session.' : 'Saved with this session.'
}

/** The clock in the device's own style (12 h with am/pm or 24 h, by the phone's locale); 24 h if Intl is missing. */
export function clockText(at: number): string {
  const d = new Date(at)
  try {
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  } catch {
    const p = (n: number) => String(n).padStart(2, '0')
    return `${p(d.getHours())}:${p(d.getMinutes())}`
  }
}

/** Header line: "Finished · 8:04 am" (or 08:04, as the device shows time). */
export function finishedAtText(completedAt: number | undefined): string {
  if (!completedAt) return 'Finished'
  return `Finished · ${clockText(completedAt)}`
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "Thu 5 Nov". */
export function dayText(at: number | undefined): string {
  if (!at) return ''
  const d = new Date(at)
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}
