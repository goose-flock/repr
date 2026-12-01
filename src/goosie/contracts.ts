// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { BodyArea } from '../coach/types'

export type MemoryKind = 'body' | 'food' | 'training' | 'life' | 'correction'
export const MEMORY_TEXT_MAX = 160
export const MEMORY_PROMPT_MAX = 40
export const UNDO_MS = 5_000

export interface Memory {
  id: string
  text: string
  kind: MemoryKind
  source: 'said' | 'kept'
  limitArea?: BodyArea
  startsOn?: string            // YYYY-MM-DD, local
  endsOn?: string
  createdAt: number
  updatedAt: number
}
export interface MemoryDraft { text: string; kind: MemoryKind; limitArea?: BodyArea; startsOn?: string; endsOn?: string }

export interface MemoryStore {
  /** Memories that have not ended by `today` (YYYY-MM-DD, local), newest first. */
  current(today: string): Promise<Memory[]>
  all(): Promise<Memory[]>
  add(d: MemoryDraft, source: Memory['source'], now: number): Promise<Memory>
  update(id: string, patch: Partial<MemoryDraft>, now: number): Promise<Memory | null>
  /** Soft delete; Undo with restore() within UNDO_MS, then purge() removes it for good. */
  remove(id: string): Promise<void>
  restore(id: string): Promise<void>
  /** Soft-deletes every memory; returns the ids for restoreAll. */
  forgetAll(now: number): Promise<string[]>
  restoreAll(ids: string[]): Promise<void>
  /** Hard-deletes soft-deleted rows older than twice UNDO_MS (the Undo bar can arm after the delete) and memories that ended before yesterday. */
  purge(now: number, today: string): Promise<void>
  count(today: string): Promise<number>
}

/** What the remember tool hands the chat. */
export type MemoryOut =
  | { status: 'saved'; memory: Memory }          // explicit "remember X": saved, "Remembered · Undo"
  | { status: 'suggested'; draft: MemoryDraft }  // inferred: Keep card
  | { status: 'listed'; count: number }          // op: list, no card

export type GoosieMode = 'chat' | 'setup' | 'checkin'
export interface TokenUsage { inputTokens: number; outputTokens: number }
