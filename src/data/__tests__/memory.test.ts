// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { SYNC_TABLES } from '../repo/base'
import { setup } from './helpers'

const NOW = 1_700_000_000_000

describe('memory repo', () => {
  it('is never synced', () => {
    expect(SYNC_TABLES as readonly string[]).not.toContain('memory')
  })

  it('inserts and lists newest first', async () => {
    const { repos } = await setup()
    const a = await repos.memory.insert({ text: 'No mushrooms', kind: 'food' }, 'said', NOW)
    const b = await repos.memory.insert({ text: 'Left shoulder: careful with overhead pressing', kind: 'body', limitArea: 'shoulder' }, 'kept', NOW + 1)
    expect((await repos.memory.list()).map((m) => m.id)).toEqual([b.id, a.id])
    expect(b).toMatchObject({ source: 'kept', limitArea: 'shoulder', createdAt: NOW + 1 })
    expect(a.limitArea).toBeUndefined()
    expect(a.endsOn).toBeUndefined()
  })

  it('ties on created_at keep insertion order, newest last-added first', async () => {
    const { repos } = await setup()
    const a = await repos.memory.insert({ text: 'a', kind: 'life' }, 'said', NOW)
    const b = await repos.memory.insert({ text: 'b', kind: 'life' }, 'said', NOW)
    expect((await repos.memory.list()).map((m) => m.id)).toEqual([b.id, a.id])
  })

  it('listCurrent drops memories that ended before today; the end day itself still counts', async () => {
    const { repos } = await setup()
    await repos.memory.insert({ text: 'forever', kind: 'life' }, 'said', NOW)
    await repos.memory.insert({ text: 'ends today', kind: 'life', endsOn: '2026-11-29' }, 'said', NOW + 1)
    await repos.memory.insert({ text: 'ended', kind: 'life', endsOn: '2026-11-28' }, 'said', NOW + 2)
    expect((await repos.memory.listCurrent('2026-11-29')).map((m) => m.text)).toEqual(['ends today', 'forever'])
    expect(await repos.memory.countCurrent('2026-11-29')).toBe(2)
    expect(await repos.memory.countCurrent('2026-11-30')).toBe(1)
  })

  it('patch changes named fields, clears a field set to undefined, leaves the rest', async () => {
    const { repos } = await setup()
    const m = await repos.memory.insert({ text: 'Travelling', kind: 'life', endsOn: '2026-11-29' }, 'said', NOW)
    const p = await repos.memory.patch(m.id, { text: 'Travelling, hotel gym' }, NOW + 5)
    expect(p).toMatchObject({ text: 'Travelling, hotel gym', endsOn: '2026-11-29', updatedAt: NOW + 5 })
    const q = await repos.memory.patch(m.id, { endsOn: undefined }, NOW + 6)
    expect(q!.endsOn).toBeUndefined()
    expect(await repos.memory.patch('nope', { text: 'x' }, NOW)).toBeNull()
  })

  it('soft delete hides, restore brings back', async () => {
    const { repos } = await setup()
    const m = await repos.memory.insert({ text: 'x', kind: 'food' }, 'said', NOW)
    await repos.memory.softDelete(m.id)
    expect(await repos.memory.list()).toEqual([])
    expect(await repos.memory.get(m.id)).toBeNull()
    await repos.memory.restore(m.id)
    expect((await repos.memory.list()).map((x) => x.id)).toEqual([m.id])
  })

  it('softDeleteAll returns the ids it deleted and restoreMany brings exactly those back', async () => {
    const { repos } = await setup()
    const a = await repos.memory.insert({ text: 'a', kind: 'food' }, 'said', NOW)
    const b = await repos.memory.insert({ text: 'b', kind: 'food' }, 'said', NOW + 1)
    await repos.memory.softDelete(a.id)
    const ids = await repos.memory.softDeleteAll(NOW + 10)
    expect(ids).toEqual([b.id])
    await repos.memory.restoreMany(ids)
    expect((await repos.memory.list()).map((x) => x.id)).toEqual([b.id])
  })

  it('purge removes rows deleted at or before the cutoff and rows that ended before the given day', async () => {
    const { repos, db } = await setup()
    const old = await repos.memory.insert({ text: 'old', kind: 'food' }, 'said', NOW)
    const fresh = await repos.memory.insert({ text: 'fresh', kind: 'food' }, 'said', NOW)
    const ended = await repos.memory.insert({ text: 'ended', kind: 'life', endsOn: '2026-11-27' }, 'said', NOW)
    const keep = await repos.memory.insert({ text: 'keep', kind: 'life', endsOn: '2026-11-28' }, 'said', NOW)
    await db.run('UPDATE memory SET deleted=1, updated_at=? WHERE id=?', [1000, old.id])
    await db.run('UPDATE memory SET deleted=1, updated_at=? WHERE id=?', [9000, fresh.id])
    expect(await repos.memory.purge(5000, '2026-11-28')).toBe(2)
    const left = (await db.all<{ id: string }>('SELECT id FROM memory ORDER BY id')).map((r) => r.id).sort()
    expect(left).toEqual([fresh.id, keep.id].sort())
    expect(ended.id).toBeTruthy()
  })
})
