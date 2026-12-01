// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { entryDisplay, entryValue, openEntry, pressKey, type Entry, type Key } from '../keypad'

const type = (e: Entry, keys: Key[]) => keys.reduce(pressKey, e)

describe('keypad', () => {
  it('the first digit replaces the prefilled value, then digits append', () => {
    let e = openEntry('decimal', 100)
    expect(entryDisplay(e)).toBe('100')
    e = type(e, ['1', '0', '2', '.', '5'])
    expect(entryValue(e)).toBe(102.5)
    expect(entryDisplay(e)).toBe('102.5')
  })

  it('decimal: one point, two decimals, leading zero added', () => {
    let e = type(openEntry('decimal', null), ['.', '5'])
    expect(entryDisplay(e)).toBe('0.5')
    e = type(e, ['.', '2', '5', '7'])
    expect(entryDisplay(e)).toBe('0.52')
  })

  it('integer ignores the point and caps its length', () => {
    let e = type(openEntry('integer', 5), ['.', '1', '2'])
    expect(entryValue(e)).toBe(12)
    e = type(e, ['3', '4', '5'])
    expect(entryDisplay(e)).toBe('1234')
  })

  it('backspace on a fresh value clears it; later it removes one digit', () => {
    expect(entryValue(pressKey(openEntry('integer', 8), 'back'))).toBeNull()
    expect(entryDisplay(type(openEntry('integer', 8), ['1', '2', 'back']))).toBe('1')
    expect(entryDisplay(pressKey(openEntry('integer', null), 'back'))).toBe('0')
  })

  it('time fills from the right like a phone timer', () => {
    expect(entryValue(type(openEntry('time', null), ['1', '0', '0']))).toBe(60)
    expect(entryDisplay(type(openEntry('time', null), ['1', '0', '0']))).toBe('1:00')
    expect(entryValue(type(openEntry('time', null), ['5']))).toBe(5)
    expect(entryDisplay(type(openEntry('time', null), ['9', '0']))).toBe('1:30')
    expect(entryValue(type(openEntry('time', null), ['0', '0', '4', '5']))).toBe(45)
  })

  it('time opens on the current value', () => {
    const e = openEntry('time', 84)
    expect(entryDisplay(e)).toBe('1:24')
    expect(entryValue(type(e, ['2', '0', '0']))).toBe(120)
    expect(entryDisplay(openEntry('time', 5))).toBe('0:05')
  })

  it('nothing typed is null', () => {
    expect(entryValue(openEntry('decimal', null))).toBeNull()
    expect(entryValue(pressKey(openEntry('decimal', 0), '.'))).toBe(0)
  })
})
