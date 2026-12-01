// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Bridges the repositories' rows and the repr-api blob sync.
 *
 * Every synced table row becomes one blob row `{ id: "<table>:<rowId>", data: { v: 2, table, row } }`
 * in the collection that fits it, so row-level last-write-wins carries over unchanged (tombstones are
 * rows with deleted=1). The profile and settings tables are the two singletons.
 */
import type { Db, Row, SqlValue } from '../db'
import { LADDERS } from '../catalog/ladders'
import { applyRemote as applyRemoteAny, changedSince, makeCtx, SYNC_TABLES, type Ctx, type SyncTable } from '../repo/base'

import type { SyncClient, SyncResult } from './client'
import type {
  Collection, KeyValueStore, LocalSyncStore, OutboxChange, RowCollection, SingletonCollection, SyncRow, SyncSingleton,
} from './types'
import { isRowCollection } from './types'

/** data-core's applyRemote with the table narrowed to Repr's synced tables (data-core takes any string). */
const applyRemote = (ctx: Ctx, table: SyncTable, rows: Parameters<typeof applyRemoteAny>[2]) => applyRemoteAny(ctx, table, rows)

export const TABLE_COLLECTION: Record<SyncTable, Collection> = {
  session: 'workouts', session_exercise: 'workouts', session_set: 'workouts', session_pr: 'workouts',
  workout: 'plans', workout_block: 'plans', workout_block_exercise: 'plans',
  program: 'programs', program_week: 'programs', program_day: 'programs',
  // Goals and check-ins are the user's own progress records; repr-api has no better home than "journeys".
  goal: 'journeys', check_in: 'journeys',
  exercise: 'customExercises', exercise_ladder: 'customExercises',
  profile: 'profile',
  setting: 'appSettings',
}

const PUSHED_KEY = 'repr.sync.pushed.v1'
const WIRE_VERSION = 2

interface Blob { v: number; table: SyncTable; row: Row }

const isTable = (t: unknown): t is SyncTable => typeof t === 'string' && (SYNC_TABLES as readonly string[]).includes(t)

/** Rows that stay on the device: the shipped catalog, its ladders and the ladder-only steps, and what this phone trusts or sent to runr (`flock.*`). */
function syncable(table: SyncTable, r: Row): boolean {
  if (table === 'setting') return !String(r.id).startsWith('flock.')
  if (table === 'exercise') return r.source !== 'built-in'
  if (table === 'exercise_ladder') return !LADDERS.some((l) => l.id === r.id)
  return true
}

function singletonsOf(): Record<SingletonCollection, SyncTable[]> {
  return { profile: ['profile'], appSettings: ['setting'], aiCoachSettings: [] }
}

/** Local rows changed after `since`, as outbox changes, plus the newest updated_at seen. */
export async function collectChanges(
  db: Db,
  since: number,
  /** Return true for a row that just arrived from the server, so it is not echoed back. */
  isEcho: (table: SyncTable, id: string, updatedAt: number) => boolean = () => false,
): Promise<{ changes: OutboxChange[]; maxUpdatedAt: number }> {
  const ctx = makeCtx(db)
  const byTable = await changedSince(ctx, since, SYNC_TABLES)
  const changes: OutboxChange[] = []
  let max = since
  const dirtySingletons = new Set<SingletonCollection>()
  for (const [t, rows] of Object.entries(byTable)) {
    const table = t as SyncTable
    const collection = TABLE_COLLECTION[table]
    for (const row of rows) {
      if (!syncable(table, row)) continue
      const updated_at = row.updated_at as number
      max = Math.max(max, updated_at)
      if (isEcho(table, row.id as string, updated_at)) continue
      if (isRowCollection(collection)) {
        changes.push({
          collection, id: `${table}:${row.id as string}`, updated_at,
          data: { v: WIRE_VERSION, table, row } satisfies Blob,
          ...(row.deleted === 1 ? { deleted: true } : {}),
        })
      } else dirtySingletons.add(collection as SingletonCollection)
    }
  }
  // A singleton is replaced whole, so send every row of its tables, tombstones included.
  for (const c of dirtySingletons) {
    const rows: { table: SyncTable; row: Row }[] = []
    let updated_at = 0
    for (const table of singletonsOf()[c]) {
      for (const row of await db.all(`SELECT * FROM ${table}`)) {
        if (!syncable(table, row)) continue
        rows.push({ table, row })
        updated_at = Math.max(updated_at, row.updated_at as number)
      }
    }
    max = Math.max(max, updated_at)
    changes.push({ collection: c, data: { v: WIRE_VERSION, rows }, updated_at })
  }
  return { changes, maxUpdatedAt: max }
}

/** Queue local changes (since the last queued one) on the client, then sync. */
export async function syncRepos(opts: {
  db: Db
  client: SyncClient
  store: KeyValueStore
  /** The same RepoSyncStore the client was built with; lets us skip echoing pulled rows back. */
  local?: RepoSyncStore
  force?: boolean
}): Promise<SyncResult> {
  const raw = await opts.store.get(PUSHED_KEY)
  const since = raw && Number.isFinite(Number(raw)) ? Number(raw) : 0
  const { changes, maxUpdatedAt } = await collectChanges(opts.db, since, opts.local?.isApplied)
  for (const c of changes) await opts.client.enqueue(c)
  // The outbox is durable, so the cursor may move as soon as the changes are queued.
  if (maxUpdatedAt > since) await opts.store.set(PUSHED_KEY, String(maxUpdatedAt))
  return opts.client.sync({ force: opts.force })
}

/** Call with SyncClient.reset() on sign-out or account switch. */
export function resetRepoSync(store: KeyValueStore): Promise<void> {
  return store.remove(PUSHED_KEY)
}

export interface RepoSyncStore extends LocalSyncStore {
  /** Remote rows dropped as malformed since this store was created. */
  readonly rejected: number
  /** True when this exact row version (same updated_at) was applied from the server by this store. */
  isApplied(table: SyncTable, id: string, updatedAt: number): boolean
}

/** LocalSyncStore over the repositories' tables. Remote rows are validated against the real columns before any SQL. */
export function createRepoSyncStore(db: Db): RepoSyncStore {
  const ctx = makeCtx(db)
  const columns = new Map<SyncTable, Set<string>>()
  let rejected = 0
  const applied = new Map<string, number>()

  async function colsOf(table: SyncTable): Promise<Set<string>> {
    let c = columns.get(table)
    if (!c) {
      c = new Set((await db.all<{ name: string }>(`PRAGMA table_info(${table})`)).map((r) => r.name))
      columns.set(table, c)
    }
    return c
  }

  /** Only known columns, scalar values, a string id and numeric updated_at; null when unusable. */
  async function clean(table: SyncTable, raw: unknown): Promise<Row | null> {
    if (!raw || typeof raw !== 'object') return null
    const cols = await colsOf(table)
    const row: Record<string, SqlValue> = {}
    for (const [k, v] of Object.entries(raw)) {
      if (!cols.has(k)) continue
      if (v === null || typeof v === 'string' || typeof v === 'number') row[k] = v
      else if (typeof v === 'boolean') row[k] = v ? 1 : 0
    }
    if (typeof row.id !== 'string' || !row.id || typeof row.updated_at !== 'number') return null
    return row
  }

  async function applyAll(items: { table: SyncTable; row: unknown }[]): Promise<void> {
    // Parents first; orphans may exist until the other collections arrive in the same pull.
    items.sort((a, b) => SYNC_TABLES.indexOf(a.table) - SYNC_TABLES.indexOf(b.table))
    await db.exec('PRAGMA foreign_keys = OFF')
    try {
      for (const it of items) {
        const row = await clean(it.table, it.row)
        if (!row) { rejected++; continue }
        try {
          await db.transaction(() => applyRemote(ctx, it.table, [row]))
          applied.set(`${it.table}:${row.id as string}`, row.updated_at as number)
        } catch {
          rejected++ // a poison row must not wedge every later pull
        }
      }
    } finally {
      await db.exec('PRAGMA foreign_keys = ON')
    }
  }

  function parseBlob(data: unknown, collection: Collection): Blob | null {
    const d = data as Partial<Blob> | null
    if (!d || d.v !== WIRE_VERSION || !isTable(d.table) || TABLE_COLLECTION[d.table] !== collection) return null
    return d as Blob
  }

  return {
    get rejected() { return rejected },
    isApplied: (table, id, updatedAt) => applied.get(`${table}:${id}`) === updatedAt,

    async getUpdatedAt(collection: Collection, id?: string): Promise<number | null> {
      if (isRowCollection(collection)) {
        const i = id ? id.indexOf(':') : -1
        const table = i > 0 ? id!.slice(0, i) : ''
        if (!isTable(table) || TABLE_COLLECTION[table] !== collection) return null
        const r = await db.get<{ updated_at: number }>(`SELECT updated_at FROM ${table} WHERE id=?`, [id!.slice(i + 1)])
        return r?.updated_at ?? null
      }
      let max: number | null = null
      for (const table of singletonsOf()[collection as SingletonCollection]) {
        // rows that never sync (`flock.*`) must not make the device look newer than the server
        const r = await db.get<{ m: number | null }>(`SELECT MAX(updated_at) m FROM ${table}${table === 'setting' ? " WHERE id NOT LIKE 'flock.%'" : ''}`)
        if (r?.m != null) max = Math.max(max ?? 0, r.m)
      }
      return max
    },

    async applyRemoteRows(collection: RowCollection, rows: SyncRow[]): Promise<void> {
      const items: { table: SyncTable; row: unknown }[] = []
      for (const r of rows) {
        const b = parseBlob(r.data, collection)
        if (!b) { rejected++; continue }
        items.push({ table: b.table, row: { ...(b.row as object), updated_at: r.updated_at, deleted: r.deleted ? 1 : 0 } })
      }
      await applyAll(items)
    },

    async applyRemoteSingleton(collection: SingletonCollection, value: SyncSingleton): Promise<void> {
      const d = value.data as { v?: number; rows?: { table?: unknown; row?: unknown }[] } | null
      if (!d || d.v !== WIRE_VERSION || !Array.isArray(d.rows)) { rejected++; return }
      const allowed = singletonsOf()[collection]
      const items: { table: SyncTable; row: unknown }[] = []
      for (const x of d.rows) {
        if (isTable(x.table) && allowed.includes(x.table)) items.push({ table: x.table, row: x.row })
        else rejected++
      }
      await applyAll(items)
    },
  }
}
