// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { migrate } from '@goose/data-core'
import { openMemoryDb } from '../testDb'
import { LATEST_VERSION, MIGRATIONS } from '../schema'

describe('migrations', () => {
  it('migrates a fresh db to the latest version and is idempotent', async () => {
    const db = await openMemoryDb()
    expect((await db.get<{ user_version: number }>('PRAGMA user_version'))!.user_version).toBe(LATEST_VERSION)
    expect(await migrate(db, MIGRATIONS)).toBe(LATEST_VERSION)
  })

  it('the latest version is 3 (Goosie memory)', async () => {
    expect(LATEST_VERSION).toBe(3)
    const db = await openMemoryDb()
    const cols = (await db.all<{ name: string }>('PRAGMA table_info(memory)')).map((c) => c.name)
    expect(cols).toEqual(expect.arrayContaining(['id', 'text', 'kind', 'source', 'apps', 'limit_area', 'starts_on', 'ends_on', 'created_at', 'updated_at', 'deleted']))
  })

  it('versions are contiguous', () => {
    MIGRATIONS.forEach((m, i) => expect(m.version).toBe(i + 1))
  })

  it('every table carries id, updated_at and deleted', async () => {
    const db = await openMemoryDb()
    const tables = await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    expect(tables.length).toBeGreaterThan(10)
    for (const t of tables) {
      const cols = (await db.all<{ name: string }>(`PRAGMA table_info(${t.name})`)).map((c) => c.name)
      expect(cols, t.name).toEqual(expect.arrayContaining(['id', 'updated_at', 'deleted']))
    }
  })
})
