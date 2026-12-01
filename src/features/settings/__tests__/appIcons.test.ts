// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_ICON_SET, ICON_SETS, iconLabel } from '../iconSets'

const root = join(__dirname, '..', '..', '..', '..')
const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')).expo
const entry = (app.plugins as unknown[]).find((p) => Array.isArray(p) && p[0] === '@goose/app-icons') as [string, { sets: Record<string, string | boolean>[]; notificationIcon: string }]

describe('app icon sets', () => {
  it('app.json configures the same sets as the picker, clay first, cutout the only default', () => {
    expect(entry).toBeTruthy()
    const sets = entry[1].sets
    expect(sets.map((s) => [s.id, s.label])).toEqual(ICON_SETS.map((s) => [s.id, s.label]))
    expect(sets.filter((s) => s.default).map((s) => s.id)).toEqual(['cutout'])
    expect(DEFAULT_ICON_SET).toBe('cutout')
  })

  it('every configured image exists, and the themed and notification icons are the cutout silhouette for every set', () => {
    for (const s of entry[1].sets) {
      for (const k of ['foreground', 'background', 'full', 'monochrome']) expect(existsSync(join(root, s[k] as string)), `${s.id} ${k}`).toBe(true)
      expect(s.monochrome).toBe('./assets/icons/cutout/monochrome.png')
      expect(existsSync(join(root, `assets/icons/${s.id}/preview.png`)), `${s.id} preview`).toBe(true)
    }
    expect(entry[1].notificationIcon).toBe('./assets/icons/cutout/monochrome.png')
  })

  it('@goose/app-icons is listed before expo-notifications (expo-notifications would remove the notification icon entry otherwise)', () => {
    const names = (app.plugins as unknown[]).map((p) => (Array.isArray(p) ? p[0] : p))
    expect(names.indexOf('@goose/app-icons')).toBeGreaterThanOrEqual(0)
    expect(names.indexOf('@goose/app-icons')).toBeLessThan(names.indexOf('expo-notifications'))
  })

  it('the old launcher setup is gone', () => {
    expect(app.icon).toBeUndefined()
    expect(app.android.icon).toBeUndefined()
    expect(app.android.adaptiveIcon).toBeUndefined()
  })

  it('iconLabel names a set and reads an unknown id as the default', () => {
    expect(iconLabel('cutout')).toBe('Cutout')
    expect(iconLabel('')).toBe('Cutout')
    expect(iconLabel('nope')).toBe('Cutout')
  })
})
