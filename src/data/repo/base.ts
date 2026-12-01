// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Repository helpers come from @goose/data-core; only the list of synced tables is Repr's own. */
export * from '@goose/data-core'

export const SYNC_TABLES = [
  'exercise_ladder', 'exercise', 'workout', 'workout_block', 'workout_block_exercise',
  'program', 'program_week', 'program_day', 'session', 'session_exercise', 'session_set',
  'session_pr', 'check_in', 'profile', 'goal', 'setting',
] as const
export type SyncTable = (typeof SYNC_TABLES)[number]
