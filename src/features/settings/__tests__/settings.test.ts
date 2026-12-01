// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { setup } from '../../../data/__tests__/helpers'
import { DELETE_PHRASE, confirmMatches, exportFileName, formatBytes, kgToDisplay, restLabel, summarizeImport } from '../logic'
import { buildExport, deleteAllLocalData, runImport, storageBytes } from '../store'

const STRONG = `Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE
2026-01-05 10:00:00,Push,1h 0m,Bench Press (Barbell),1,100,5,0,0,,,
2026-01-05 10:00:00,Push,1h 0m,Bench Press (Barbell),2,100,5,0,0,,,
`

describe('logic', () => {
  it('formats rest and bytes', () => {
    expect(restLabel(90)).toBe('1:30')
    expect(restLabel(60)).toBe('1:00')
    expect(formatBytes(512)).toEqual({ value: '512', unit: 'B' })
    expect(formatBytes(150 * 1024)).toEqual({ value: '150', unit: 'KB' })
    expect(formatBytes(2.5 * 1024 * 1024)).toEqual({ value: '2.5', unit: 'MB' })
    expect(formatBytes(-1).unit).toBe('B')
  })
  it('converts kg for display', () => {
    expect(kgToDisplay(100, 'kg')).toBe(100)
    expect(kgToDisplay(100, 'lb')).toBe(220.5)
  })
  it('matches the delete phrase loosely', () => {
    expect(confirmMatches(' delete ')).toBe(true)
    expect(confirmMatches('delet')).toBe(false)
    expect(confirmMatches(DELETE_PHRASE)).toBe(true)
  })
  it('names export files by date', () => {
    expect(exportFileName('csv', new Date(2026, 10, 6))).toBe('repr-export-2026-11-06.csv')
  })
  it('caps warnings', () => {
    const r = summarizeImport({ created: 0, skipped: 0, exercisesCreated: [], failed: [], warnings: Array.from({ length: 12 }, (_, i) => `w${i}`) }, 8)
    expect(r.warnings).toHaveLength(8)
    expect(r.moreWarnings).toBe(4)
    expect(r.empty).toBe(true)
  })
})

describe('store', () => {
  it('imports, exports and deletes', async () => {
    const { db, repos } = await setup()
    const first = await runImport(repos, STRONG)
    expect(first.created).toBe(1)
    const again = await runImport(repos, STRONG)
    expect(again.created).toBe(0)
    expect(again.skipped).toBe(1)
    const bad = await runImport(repos, 'nonsense')
    expect(bad.empty).toBe(true)
    expect(bad.warnings.length).toBeGreaterThan(0)

    const csv = await buildExport(repos, 'csv')
    expect(csv.sessions).toBe(1)
    expect(csv.text).toContain('Bench Press')
    const json = await buildExport(repos, 'json')
    expect(JSON.parse(json.text).sessions[0].exercises[0].sets).toHaveLength(2)

    expect(await storageBytes(db)).toBeGreaterThan(0)
    await repos.profile.setSetting('weightUnit', 'lb')
    await deleteAllLocalData(db)
    expect(await repos.sessions.list()).toHaveLength(0)
    expect((await repos.profile.getSettings()).weightUnit).toBe('kg')
    expect(await repos.exercises.findByName('Bench Press (Barbell)')).toBeNull()
  })
})
