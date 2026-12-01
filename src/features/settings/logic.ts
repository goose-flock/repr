// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Pure helpers for the settings screen. No react-native imports: vitest loads this file. */
import type { ImportSummary } from '../../data/import/toRepo'
import type { Session as ExportSession } from '../../data/import/types'
import type { Session as RepoSession } from '../../data/repo/session'

export const KG_PER_LB = 0.45359237

export const weightOptions = [
  { value: 'kg', label: 'kg' },
  { value: 'lb', label: 'lb' },
] as const
export const distanceOptions = [
  { value: 'km', label: 'km' },
  { value: 'mi', label: 'mi' },
] as const
export const restPresets = [60, 90, 120, 180] as const
export const restOptions = restPresets.map((s) => ({ value: String(s), label: restLabel(s) }))
export const onOffOptions = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
] as const

/** 90 -> "1:30", 60 -> "1:00". */
export function restLabel(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

/** kg shown in the chosen unit, one decimal at most. */
export function kgToDisplay(kg: number, unit: 'kg' | 'lb'): number {
  const v = unit === 'lb' ? kg / KG_PER_LB : kg
  return Math.round(v * 10) / 10
}

export function formatBytes(bytes: number): { value: string; unit: 'B' | 'KB' | 'MB' | 'GB' } {
  if (!Number.isFinite(bytes) || bytes < 0) return { value: '0', unit: 'B' }
  if (bytes < 1024) return { value: String(Math.round(bytes)), unit: 'B' }
  const units = ['KB', 'MB', 'GB'] as const
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return { value: v < 10 ? v.toFixed(1) : String(Math.round(v)), unit: units[i] }
}

/** The word to type before everything is erased. */
export const DELETE_PHRASE = 'DELETE'
export function confirmMatches(typed: string, phrase = DELETE_PHRASE): boolean {
  return typed.trim().toUpperCase() === phrase
}

export type ExportKind = 'csv' | 'json'
export function exportFileName(kind: ExportKind, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `repr-export-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.${kind}`
}
export const exportMime: Record<ExportKind, string> = { csv: 'text/csv', json: 'application/json' }

/** Repository sessions to the exporters' shape. Only completed sets; weights stay in kg. */
export function toExportSessions(sessions: RepoSession[]): ExportSession[] {
  return sessions.map((s) => ({
    externalId: s.id,
    source: 'repr-v2' as const,
    name: s.name,
    startedAt: s.startedAt,
    endedAt: s.completedAt,
    durationSeconds: s.durationSec,
    notes: s.notes,
    exercises: s.exercises.map((e) => ({
      name: e.exerciseName,
      notes: e.notes,
      supersetGroup: e.groupId,
      sets: e.sets
        .filter((st) => st.completedAt !== undefined)
        .map((st) => {
          const weight = st.addedLoadKg ?? st.weightKg
          return {
            kind: st.kind === 'warmup' ? ('warmup' as const) : ('normal' as const),
            weight,
            weightUnit: weight !== undefined ? ('kg' as const) : undefined,
            reps: st.reps,
            durationSeconds: st.durationSec,
            distanceM: st.distanceM,
            rpe: st.rpe,
            note: st.note,
            completedAt: st.completedAt,
          }
        }),
    })),
  }))
}

export interface ImportReport {
  created: number
  skipped: number
  failed: number
  newExercises: number
  warnings: string[]
  /** How many warnings were cut from the list. */
  moreWarnings: number
  /** Nothing was written and nothing was recognised. */
  empty: boolean
}

export function summarizeImport(s: ImportSummary, maxWarnings = 8): ImportReport {
  const warnings = s.warnings.slice(0, maxWarnings)
  return {
    created: s.created,
    skipped: s.skipped,
    failed: s.failed.length,
    newExercises: s.exercisesCreated.length,
    warnings: [...warnings, ...s.failed.slice(0, 3).map((f) => `${f.name}: ${f.error}`)],
    moreWarnings: Math.max(0, s.warnings.length - warnings.length),
    empty: s.created === 0 && s.skipped === 0,
  }
}

/** Tables wiped by "delete all local data", children first so foreign keys hold. */
export const WIPE_TABLES = [
  'session_pr', 'session_set', 'session_exercise', 'session',
  'check_in', 'goal', 'profile', 'setting',
  'program_day', 'program_week', 'program',
  'workout_block_exercise', 'workout_block', 'workout',
] as const
