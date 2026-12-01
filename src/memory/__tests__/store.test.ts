// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { setup } from '../../data/__tests__/helpers'
import { MEMORY_TEXT_MAX, UNDO_MS } from '../../goosie/contracts'
import { addDays, endsLine, isDay, keptLine, localDay, shortDay, weekdayDay } from '../dates'
import { cleanText, createMemoryStore } from '../store'

const NOW = 1_700_000_000_000

async function make() {
  const s = await setup()
  return { ...s, store: createMemoryStore(s.repos.memory) }
}

describe('memory store', () => {
  it('add trims the text, caps it at 160 characters and returns the row', async () => {
    const { store } = await make()
    const m = await store.add({ text: `   Vegetarian   on weekdays ${'x'.repeat(300)}`, kind: 'food' }, 'said', NOW)
    expect(m.text.length).toBeLessThanOrEqual(MEMORY_TEXT_MAX)
    expect(m.text.startsWith('Vegetarian on weekdays xxx')).toBe(true)
    expect(m).toMatchObject({ source: 'said', createdAt: NOW, updatedAt: NOW })
  })

  it('cleanText cuts on a word edge when one is near', () => {
    const t = `${'word '.repeat(40)}tail`
    const c = cleanText(t)
    expect(c.length).toBeLessThanOrEqual(MEMORY_TEXT_MAX)
    expect(c.endsWith('word')).toBe(true)
  })

  it('refuses empty text, an unknown kind and a bad day', async () => {
    const { store } = await make()
    await expect(store.add({ text: '   ', kind: 'food' }, 'said', NOW)).rejects.toThrow()
    await expect(store.add({ text: 'x', kind: 'bogus' as never }, 'said', NOW)).rejects.toThrow()
    await expect(store.add({ text: 'x', kind: 'life', endsOn: '2026-13-01' }, 'said', NOW)).rejects.toThrow()
    await expect(store.add({ text: 'x', kind: 'life', startsOn: '2026-11-10', endsOn: '2026-11-09' }, 'said', NOW)).rejects.toThrow()
  })

  it('keeps limitArea only on a body memory', async () => {
    const { store } = await make()
    const body = await store.add({ text: 'Left shoulder: careful', kind: 'body', limitArea: 'shoulder' }, 'kept', NOW)
    expect(body.limitArea).toBe('shoulder')
    const food = await store.add({ text: 'No mushrooms', kind: 'food', limitArea: 'shoulder' }, 'said', NOW + 1)
    expect(food.limitArea).toBeUndefined()
    const moved = await store.update(body.id, { kind: 'life' }, NOW + 2)
    expect(moved!.limitArea).toBeUndefined()
  })

  it('update edits sentence, kind and end date; null for an unknown id', async () => {
    const { store } = await make()
    const m = await store.add({ text: 'Travelling', kind: 'life' }, 'said', NOW)
    const u = await store.update(m.id, { text: 'Travelling, hotel gym', endsOn: '2026-11-29' }, NOW + 9)
    expect(u).toMatchObject({ text: 'Travelling, hotel gym', endsOn: '2026-11-29', updatedAt: NOW + 9, createdAt: NOW })
    expect((await store.update(m.id, { endsOn: undefined }, NOW + 10))!.endsOn).toBeUndefined()
    expect(await store.update('nope', { text: 'x' }, NOW)).toBeNull()
    await expect(store.update(m.id, { endsOn: '2026-11-01', startsOn: '2026-11-05' }, NOW)).rejects.toThrow()
  })

  it('current hides ended memories; all shows every live one', async () => {
    const { store } = await make()
    await store.add({ text: 'forever', kind: 'life' }, 'said', NOW)
    await store.add({ text: 'trip', kind: 'life', endsOn: '2026-11-29' }, 'said', NOW + 1)
    expect((await store.current('2026-11-29')).map((m) => m.text)).toEqual(['trip', 'forever'])
    expect((await store.current('2026-11-30')).map((m) => m.text)).toEqual(['forever'])
    expect(await store.all()).toHaveLength(2)
    expect(await store.count('2026-11-30')).toBe(1)
  })

  it('remove + restore round trip; purge removes it for good only after twice the undo window', async () => {
    const { store, db } = await make()
    const m = await store.add({ text: 'x', kind: 'food' }, 'said', NOW)
    await store.remove(m.id)
    expect(await store.all()).toEqual([])
    await store.restore(m.id)
    expect(await store.all()).toHaveLength(1)
    await store.remove(m.id)
    const stamp = (await db.get<{ updated_at: number }>('SELECT updated_at FROM memory WHERE id=?', [m.id]))!.updated_at
    // the Undo bar can arm after the reload that follows the delete: the row survives the whole window and a margin
    await store.purge(stamp + UNDO_MS + 1000, '2026-11-21')
    expect((await db.all('SELECT id FROM memory')).length).toBe(1)
    await store.purge(stamp + 2 * UNDO_MS - 1, '2026-11-21')
    expect((await db.all('SELECT id FROM memory')).length).toBe(1)
    await store.purge(stamp + 2 * UNDO_MS, '2026-11-21')
    expect((await db.all('SELECT id FROM memory')).length).toBe(0)
  })

  it('forgetAll then restoreAll brings everything back; without Undo purge empties the table', async () => {
    const { store, db } = await make()
    const a = await store.add({ text: 'a', kind: 'food' }, 'said', NOW)
    const b = await store.add({ text: 'b', kind: 'life' }, 'said', NOW + 1)
    const ids = await store.forgetAll(NOW + 100)
    expect(ids.sort()).toEqual([a.id, b.id].sort())
    expect(await store.all()).toEqual([])
    await store.restoreAll(ids)
    expect(await store.all()).toHaveLength(2)
    await store.forgetAll(NOW + 200)
    await store.purge(NOW + 200 + 2 * UNDO_MS, '2026-11-21')
    expect((await db.all('SELECT id FROM memory')).length).toBe(0)
  })

  it('purge hard-deletes memories that ended before yesterday, keeps yesterday', async () => {
    const { store, db } = await make()
    await store.add({ text: 'two days ago', kind: 'life', endsOn: '2026-11-27' }, 'said', NOW)
    await store.add({ text: 'yesterday', kind: 'life', endsOn: '2026-11-28' }, 'said', NOW + 1)
    await store.purge(NOW, '2026-11-29')
    expect((await db.all<{ text: string }>('SELECT text FROM memory')).map((r) => r.text)).toEqual(['yesterday'])
  })
})

describe('memory dates', () => {
  it('localDay follows the zone offset', () => {
    const t = Date.UTC(2026, 10, 21, 23, 30)
    expect(localDay(t, 0)).toBe('2026-11-21')
    expect(localDay(t, 60)).toBe('2026-11-22')
    expect(localDay(t, -300)).toBe('2026-11-21')
  })
  it('addDays crosses month and year edges', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01')
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
  it('isDay rejects impossible days', () => {
    expect(isDay('2026-02-30')).toBe(false)
    expect(isDay('2026-2-3')).toBe(false)
    expect(isDay('2026-11-29')).toBe(true)
  })
  it('formats the screen lines', () => {
    expect(shortDay('2026-11-12')).toBe('12 Nov')
    expect(weekdayDay('2026-11-29')).toBe('Sun 29 Nov')
    expect(endsLine('2026-11-29')).toBe('Ends Sun 29 Nov')
    const t = Date.UTC(2026, 10, 12, 10)
    expect(keptLine(t, 0)).toBe('Kept 12 Nov in Repr')
    expect(keptLine(t, 0, 'shoulder')).toBe("Kept 12 Nov in Repr · linked to Repr's shoulder limit")
  })
})
