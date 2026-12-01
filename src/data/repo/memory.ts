// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Goosie's memories. Phone only: `memory` is not in SYNC_TABLES, so nothing here ever syncs.
 * Raw rows in, `Memory` out; the rules (undo window, end dates) live in src/memory/store.ts.
 */
import type { Db, Row } from '../db'
import type { BodyArea } from '../../coach/types'
import type { Memory, MemoryDraft, MemoryKind } from '../../goosie/contracts'
import { type Ctx, type RepoOptions, makeCtx, newId, nn, placeholders } from './base'

function map(r: Row): Memory {
  return {
    id: r.id as string,
    text: r.text as string,
    kind: r.kind as MemoryKind,
    source: r.source as Memory['source'],
    limitArea: nn(r.limit_area as BodyArea | null),
    startsOn: nn(r.starts_on as string | null),
    endsOn: nn(r.ends_on as string | null),
    createdAt: r.created_at as number,
    updatedAt: r.updated_at as number,
  }
}

const COLUMNS: Record<keyof MemoryDraft, string> = {
  text: 'text', kind: 'kind', limitArea: 'limit_area', startsOn: 'starts_on', endsOn: 'ends_on',
}

export function createMemoryRepo(db: Db, opts?: RepoOptions) {
  const ctx: Ctx = makeCtx(db, opts)
  const byId = async (id: string): Promise<Memory | null> => {
    const r = await db.get('SELECT * FROM memory WHERE id=? AND deleted=0', [id])
    return r ? map(r) : null
  }
  return {
    /** Every live (not soft-deleted) memory, newest first. */
    async list(): Promise<Memory[]> {
      return (await db.all('SELECT * FROM memory WHERE deleted=0 ORDER BY created_at DESC, rowid DESC')).map(map)
    },
    /** Live memories that have not ended by `today` (an `endsOn` of today still counts), newest first. */
    async listCurrent(today: string): Promise<Memory[]> {
      return (await db.all(
        'SELECT * FROM memory WHERE deleted=0 AND (ends_on IS NULL OR ends_on>=?) ORDER BY created_at DESC, rowid DESC',
        [today],
      )).map(map)
    },
    async countCurrent(today: string): Promise<number> {
      const r = await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM memory WHERE deleted=0 AND (ends_on IS NULL OR ends_on>=?)', [today])
      return r?.n ?? 0
    },
    get: byId,
    async insert(d: MemoryDraft, source: Memory['source'], now: number): Promise<Memory> {
      const id = newId('mem_')
      await db.run(
        'INSERT INTO memory (id,text,kind,source,apps,limit_area,starts_on,ends_on,created_at,updated_at,deleted) VALUES (?,?,?,?,?,?,?,?,?,?,0)',
        [id, d.text, d.kind, source, '["repr"]', d.limitArea ?? null, d.startsOn ?? null, d.endsOn ?? null, now, now],
      )
      return (await byId(id))!
    },
    /** Patch the given fields; a field set to `undefined` in the patch is cleared, a missing key is left alone. */
    async patch(id: string, patch: Partial<MemoryDraft>, now: number): Promise<Memory | null> {
      const sets: string[] = []
      const params: (string | number | null)[] = []
      for (const k of Object.keys(COLUMNS) as (keyof MemoryDraft)[]) {
        if (!(k in patch)) continue
        sets.push(`${COLUMNS[k]}=?`)
        params.push((patch[k] as string | undefined) ?? null)
      }
      if (!sets.length) return byId(id)
      const r = await db.run(`UPDATE memory SET ${sets.join(',')},updated_at=? WHERE id=? AND deleted=0`, [...params, now, id])
      return r.changes ? byId(id) : null
    },
    /** Soft delete one row (stamps updated_at, which starts its undo window). */
    async softDelete(id: string): Promise<void> {
      await db.run('UPDATE memory SET deleted=1,updated_at=? WHERE id=? AND deleted=0', [ctx.now(), id])
    },
    async restore(id: string): Promise<void> {
      await db.run('UPDATE memory SET deleted=0,updated_at=? WHERE id=? AND deleted=1', [ctx.now(), id])
    },
    /** Soft-delete every live row at `at`; returns their ids. */
    async softDeleteAll(at: number): Promise<string[]> {
      return db.transaction(async () => {
        const ids = (await db.all<{ id: string }>('SELECT id FROM memory WHERE deleted=0')).map((r) => r.id)
        if (ids.length) await db.run(`UPDATE memory SET deleted=1,updated_at=? WHERE id IN (${placeholders(ids.length)})`, [at, ...ids])
        return ids
      })
    },
    async restoreMany(ids: string[]): Promise<void> {
      if (!ids.length) return
      await db.run(`UPDATE memory SET deleted=0,updated_at=? WHERE deleted=1 AND id IN (${placeholders(ids.length)})`, [ctx.now(), ...ids])
    },
    /** Hard-delete rows soft-deleted at or before `deletedBefore`, and memories whose end date is before `endedBefore`. */
    async purge(deletedBefore: number, endedBefore: string): Promise<number> {
      const r = await db.run('DELETE FROM memory WHERE (deleted=1 AND updated_at<=?) OR (ends_on IS NOT NULL AND ends_on<?)', [deletedBefore, endedBefore])
      return r.changes
    },
  }
}
export type MemoryRepo = ReturnType<typeof createMemoryRepo>
