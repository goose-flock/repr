// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Plain-words formatting for the program view: sets and reps, weights in the user's unit, rests, paces. Pure.
import type { PlannedExercise, RunPlan } from '../../coach/types'

export type WeightUnit = 'kg' | 'lb'
export type DistanceUnit = 'km' | 'mi'

const KG_TO_LB = 2.2046226
const KM_TO_MI = 0.6213712

const trim = (n: number): string => String(Number(n.toFixed(1)))

export function formatLoad(kg: number, unit: WeightUnit): string {
  return unit === 'lb' ? `${Math.round(kg * KG_TO_LB)} lb` : `${trim(kg)} kg`
}

export function restText(sec: number): string {
  if (sec <= 90) return `${sec} s`
  if (sec % 60 === 0) return `${sec / 60} min`
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} min`
}

/** "3 × 6-8", "3 × 6", "3 × 30 s", with "each side" for one-sided moves. */
export function setsText(it: Pick<PlannedExercise, 'sets' | 'reps' | 'holdSec' | 'unilateral'>): string {
  const side = it.unilateral ? ' each side' : ''
  if (it.holdSec !== undefined) return `${it.sets} × ${it.holdSec} s${side}`
  if (it.reps) {
    const [lo, hi] = it.reps
    return `${it.sets} × ${lo === hi ? lo : `${lo}-${hi}`}${side}`
  }
  return `${it.sets} sets`
}

/** A weight, "Pick a weight" when the coach does not know yours yet, null for bodyweight moves. */
export function loadText(load: PlannedExercise['loadKg'], unit: WeightUnit): string | null {
  if (load === 'calibrate') return 'Pick a weight'
  if (typeof load === 'number') return formatLoad(load, unit)
  return null
}

export function reserveText(rir: number): string {
  return rir <= 0 ? 'No reserve' : `${rir} in reserve`
}

const pad = (n: number): string => String(n).padStart(2, '0')
export const mmss = (sec: number): string => {
  const t = Math.round(sec)
  return `${Math.floor(t / 60)}:${pad(t % 60)}`
}

/** A pace range per km or per mile: "5:45-6:20 per km". */
export function paceText(pace: [fast: number, slow: number], unit: DistanceUnit): string {
  const k = unit === 'mi' ? 1 / KM_TO_MI : 1
  return `${mmss(pace[0] * k)}-${mmss(pace[1] * k)} per ${unit}`
}

const KIND: Record<RunPlan['kind'], string> = {
  easy: 'Easy', long: 'Long', tempo: 'Tempo', intervals: 'Intervals', recovery: 'Recovery', run_walk: 'Run-walk',
}
const MODALITY: Record<NonNullable<RunPlan['modality']>, string> = { bike: 'bike', rower: 'row', walk: 'walk' }

/** "Easy run", "Long run", "Intervals", or "Easy bike" when running is off the table. */
export function runKindText(run: Pick<RunPlan, 'kind' | 'modality'>): string {
  if (run.modality) return `${KIND[run.kind]} ${MODALITY[run.modality]}`
  return run.kind === 'intervals' || run.kind === 'run_walk' ? KIND[run.kind] : `${KIND[run.kind]} run`
}

export const runMinutes = (run: Pick<RunPlan, 'durationSec'>): number => Math.round(run.durationSec / 60)

export function intervalsText(i: NonNullable<RunPlan['intervals']>): string {
  return `${i.reps} × ${mmss(i.workSec)} hard, ${mmss(i.restSec)} easy`
}
