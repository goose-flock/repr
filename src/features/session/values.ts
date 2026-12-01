// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * What a set looks like on screen, and what an edit does to it. Pure: no react-native imports.
 *
 * The database stores kg, metres and seconds; the display unit (kg/lb, km/mi) is a setting and is
 * converted here, in one place.
 */
import type { MeasurementType } from '../../data/repo/exercise'
import type { SessionSet, SetValuesRow } from '../../data/repo/session'
import { figureWidth, fitFigureSize, type FigureParts } from '@goose/ui-native/logic'
import { formatClock, formatNumber } from '@goose/ui-native/logic'
import { timesSize } from '@goose/tokens'

export type WeightUnit = 'kg' | 'lb'
export type DistanceUnit = 'km' | 'mi'
export interface DisplayUnits {
  weight: WeightUnit
  distance: DistanceUnit
}
export const KG_UNITS: DisplayUnits = { weight: 'kg', distance: 'km' }

const LB_PER_KG = 2.2046226218
const M_PER_MI = 1609.344
const round = (v: number, dp: number) => Number(v.toFixed(dp))

export const kgToDisplay = (kg: number, u: WeightUnit): number => (u === 'lb' ? round(kg * LB_PER_KG, 1) : round(kg, 2))
export const displayToKg = (v: number, u: WeightUnit): number => (u === 'lb' ? round(v / LB_PER_KG, 3) : round(v, 3))
export const metresToDisplay = (m: number, u: DistanceUnit): number => round(u === 'mi' ? m / M_PER_MI : m / 1000, 2)
export const displayToMetres = (v: number, u: DistanceUnit): number => Math.round(u === 'mi' ? v * M_PER_MI : v * 1000)

/** How the keypad takes a number. */
export type EntryKind = 'integer' | 'decimal' | 'time'
export type FieldKey = 'weight' | 'reps' | 'time' | 'distance' | 'belt'

export interface FieldView {
  key: FieldKey
  /** What the figure shows: "100", "BW", "+10", "1:24", "—". */
  text: string
  unit?: string
  /** Value in display units (seconds for time); null when there is none yet. */
  raw: number | null
  entry: EntryKind
  /** The keypad title: "Weight", "Reps". */
  label: string
  /** BW has nothing to type; it is changed with the Bodyweight | belt choice. */
  editable: boolean
  /** Nothing is known yet (no value and no history): drawn as an empty field, never as a dash. */
  empty: boolean
}

export interface SetView {
  a: FieldView
  b?: FieldView
}

const DASH = '—'

function numberField(
  key: FieldKey,
  label: string,
  raw: number | null | undefined,
  entry: EntryKind,
  unit?: string,
): FieldView {
  return {
    key,
    label,
    entry,
    unit,
    raw: raw ?? null,
    text: raw == null ? DASH : formatNumber(raw),
    editable: true,
    empty: raw == null,
  }
}

function timeField(sec: number | null | undefined): FieldView {
  return {
    key: 'time',
    label: 'Time',
    entry: 'time',
    raw: sec ?? null,
    text: sec == null ? DASH : formatClock(sec),
    editable: true,
    empty: sec == null,
  }
}

function beltField(addedKg: number | null | undefined, u: WeightUnit): FieldView {
  const added = addedKg ?? 0
  if (added <= 0) {
    return { key: 'belt', label: 'Added weight', entry: 'decimal', raw: 0, text: 'BW', editable: false, empty: false }
  }
  const shown = kgToDisplay(added, u)
  return { key: 'belt', label: 'Added weight', entry: 'decimal', raw: shown, text: `+${formatNumber(shown)}`, unit: u, editable: true, empty: false }
}

/** The one or two numbers a set is made of, for its measurement type. */
export function describeSet(set: SetValuesRow, mt: MeasurementType, units: DisplayUnits = KG_UNITS): SetView {
  switch (mt) {
    case 'weight_and_reps':
      return {
        a: numberField('weight', 'Weight', set.weightKg == null ? null : kgToDisplay(set.weightKg, units.weight), 'decimal', units.weight),
        b: numberField('reps', 'Reps', set.reps, 'integer'),
      }
    case 'bodyweight_reps':
      return { a: beltField(set.addedLoadKg, units.weight), b: numberField('reps', 'Reps', set.reps, 'integer') }
    case 'duration_only':
      return { a: timeField(set.durationSec) }
    case 'duration_and_weight':
      return {
        a: numberField('weight', 'Weight', set.weightKg == null ? null : kgToDisplay(set.weightKg, units.weight), 'decimal', units.weight),
        b: timeField(set.durationSec),
      }
    case 'distance_and_duration':
      return {
        a: numberField('distance', 'Distance', set.distanceM == null ? null : metresToDisplay(set.distanceM, units.distance), 'decimal', units.distance),
        b: timeField(set.durationSec),
      }
  }
}

export const fieldsOf = (v: SetView): FieldView[] => (v.b ? [v.a, v.b] : [v.a])

/** What the kit's Figure takes: `100 KG × 5`, `BW × 8`, `1:24`. */
export function figureParts(v: SetView): FigureParts {
  return {
    value: v.a.empty ? '0' : v.a.text,
    unit: v.a.unit,
    times: v.b ? (v.b.empty ? '0' : v.b.text) : undefined,
    timesUnit: v.b?.unit,
    empty: v.a.empty || undefined,
    timesEmpty: v.b?.empty || undefined,
  }
}

/** The first number the keypad still has to ask for, or null when the set is fully valued. */
export function firstEmptyField(v: SetView): FieldView | null {
  return fieldsOf(v).find((f) => f.empty && f.editable) ?? null
}

/** Nothing at all is known about the set: it takes its numbers from the set above it. */
export function isBlank(v: SetView): boolean {
  const fs = fieldsOf(v).filter((f) => f.editable)
  return fs.length > 0 && fs.every((f) => f.empty)
}

/** The slab's figure for a set that needs a number first: "Enter weight". */
export function enterPrompt(key: FieldKey): string {
  switch (key) {
    case 'weight':
    case 'belt':
      return 'Enter weight'
    case 'reps':
      return 'Enter reps'
    case 'time':
      return 'Enter time'
    case 'distance':
      return 'Enter distance'
  }
}

/** "100 × 5", "BW × 8", "1:24": the result as plain text, for notifications and hints. */
export function resultText(v: SetView): string {
  if (firstEmptyField(v)) return 'numbers to enter'
  return v.b ? `${v.a.text} × ${v.b.text}` : v.a.text
}

/** The patch an edit of one field makes, in storage units. */
export function editPatch(field: FieldKey, value: number, units: DisplayUnits = KG_UNITS): SetValuesRow {
  switch (field) {
    case 'weight':
      return { weightKg: displayToKg(value, units.weight) }
    case 'belt':
      return { addedLoadKg: displayToKg(value, units.weight) }
    case 'reps':
      return { reps: Math.max(0, Math.round(value)) }
    case 'time':
      return { durationSec: Math.max(0, Math.round(value)) }
    case 'distance':
      return { distanceM: displayToMetres(value, units.distance) }
  }
}

export interface EditableSet {
  id: string
  position: number
  completedAt?: number
}

/**
 * Editing rule: the set you change takes the change, and the sets below it that are not logged yet
 * follow. Changing a set that is already logged corrects that one set only.
 */
export function followIds(sets: EditableSet[], setId: string): string[] {
  const target = sets.find((s) => s.id === setId)
  if (!target) return []
  if (target.completedAt != null) return [setId]
  const below = sets.filter((s) => s.position > target.position && s.completedAt == null)
  return [setId, ...below.sort((x, y) => x.position - y.position).map((s) => s.id)]
}

/** The same patch for the set and the ones that follow it. */
export function editWrites(sets: EditableSet[], setId: string, patch: SetValuesRow): { setId: string; patch: SetValuesRow }[] {
  return followIds(sets, setId).map((id) => ({ setId: id, patch }))
}

// ------------------------------------------------------------- bodyweight belt

/** The belt weight offered next to "Bodyweight": the one chosen this session, else last time's, else 10 kg. */
export function beltKgFor(chosen: number | undefined, last: SessionSet[] | undefined): number {
  if (chosen && chosen > 0) return chosen
  const fromLast = last?.map((s) => s.addedLoadKg ?? 0).find((v) => v > 0)
  return fromLast && fromLast > 0 ? fromLast : 10
}

export function beltLabel(kg: number, u: WeightUnit): string {
  return `+${formatNumber(kgToDisplay(kg, u))} ${u} belt`
}

// ------------------------------------------------------------------ last time

/** "last time 100 × 5" for set i; bodyweight lists the reps when every set used the same load: "BW × 8, 8, 7". */
export function lastTimeLine(last: SessionSet[] | undefined, setIndex: number, mt: MeasurementType, units: DisplayUnits = KG_UNITS): string | null {
  if (!last || !last.length) return null
  const views = last.map((s) => describeSet(s, mt, units))
  if (mt === 'bodyweight_reps') {
    const same = views.every((v) => v.a.text === views[0].a.text)
    if (same && views.length > 1) return `last time ${views[0].a.text} × ${views.map((v) => v.b?.text ?? DASH).join(', ')}`
  }
  return `last time ${resultText(views[Math.min(setIndex, views.length - 1)])}`
}

/** Is the set exactly what last time was? Then the hint reads "Same as last time? One tap." */
export function sameAsLast(set: SetValuesRow, last: SessionSet[] | undefined, setIndex: number): boolean {
  if (!last || !last.length) return false
  const l = last[Math.min(setIndex, last.length - 1)]
  const keys = ['reps', 'weightKg', 'addedLoadKg', 'durationSec', 'distanceM'] as const
  return keys.every((k) => (set[k] ?? 0) === (l[k] ?? 0))
}

// ---------------------------------------------------------- tapping a figure

/**
 * Which number a tap landed on. The kit's Figure is one view, so the screen asks where in it the
 * tap fell: left of the × is the first number, right of it the second.
 */
export function fieldAtX(x: number, v: SetView, availableWidth: number, fontScale = 1): FieldKey {
  if (!v.b) return v.a.key
  const parts = figureParts(v)
  const size = fitFigureSize(parts, availableWidth, fontScale)
  const first = figureWidth({ value: parts.value, unit: parts.unit }, size) * fontScale
  const gap = 0.14 * timesSize(size) * fontScale
  // The estimate runs a little short of the drawn width (the unit is wider than the metrics say), so the
  // boundary sits at the middle of the × plus 8%. Both numbers are one tap apart in the sheet anyway.
  const boundary = (first + gap + (0.458 * timesSize(size) * fontScale) / 2) * 1.08
  const hit = x <= boundary ? v.a : v.b
  // BW has nothing to type: send the tap to the other number.
  return hit.editable ? hit.key : (hit === v.a ? v.b : v.a).key
}
