// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Namespaced JSON values on the `setting` table, for state that is not a user setting: the coach's week-turn marker,
 * Honk consent, today's one-tap constraints. Keys must contain a dot (`coach.weekTurn`, `honk.consent.repr`), so they
 * can never collide with the typed settings in profile.ts, which are bare words. Rows sync like any setting row.
 */
import type { Db } from '../db'
import { fromJson, makeCtx, softDelete, toJson, upsert, type RepoOptions } from './base'

function check(key: string): void {
  if (!/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9_-]+)+$/.test(key)) throw new Error(`kv key must be namespaced, e.g. coach.weekTurn: ${key}`)
}

export function createKvRepo(db: Db, opts?: RepoOptions) {
  const ctx = makeCtx(db, opts)
  return {
    async get<T>(key: string, fallback: T): Promise<T> {
      check(key)
      const row = await db.get<{ value: string }>('SELECT value FROM setting WHERE id=? AND deleted=0', [key])
      return row ? fromJson<T>(row.value, fallback) : fallback
    },
    async set(key: string, value: unknown): Promise<void> {
      check(key)
      await upsert(ctx, 'setting', { id: key, value: toJson(value) })
    },
    async remove(key: string): Promise<void> {
      check(key)
      await softDelete(ctx, 'setting', 'id=?', [key])
    },
  }
}
export type KvRepo = ReturnType<typeof createKvRepo>
