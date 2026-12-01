// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { MASK, maskUngrounded } from '../mask'

const TOOL = JSON.stringify({ sets: 4, reps: [5, 8], minutes: 42, why: 'Week 2 of 4: ring dips move up a rung today.' })

describe('ungrounded numbers', () => {
  it('keeps numbers that a tool returned', () => {
    const r = maskUngrounded('Today is 4 sets of 5-8 reps, about 42 minutes.', [TOOL])
    expect(r).toEqual({ text: 'Today is 4 sets of 5-8 reps, about 42 minutes.', masked: 0 })
  })

  it('keeps numbers the user wrote', () => {
    expect(maskUngrounded('Okay, 25 minutes.', ['I have 25 minutes']).masked).toBe(0)
  })

  it('masks a number with a training unit that nobody gave', () => {
    const r = maskUngrounded('Try 5 x 20 kg weighted dips.', [TOOL, 'Give me a weighted dip workout'])
    expect(r.text).toBe(`Try ${MASK} weighted dips.`)
    expect(r.masked).toBe(1)
  })

  it('masks each unit family: kg, lb, reps, sets, min, s, km', () => {
    const src = ['nothing relevant 1']
    for (const t of ['60 kg', '135 lb', '12 reps', '3 sets', '45 min', '90 s', '90 sec', '10 km', '3 x 8', '8-12 reps', '45-minute']) {
      const r = maskUngrounded(`Do ${t} today.`, src)
      expect(r.masked, t).toBe(1)
      expect(r.text, t).toBe(`Do ${MASK} today.`)
    }
  })

  it('masks only the ungrounded one when several appear', () => {
    const r = maskUngrounded('4 sets, then 30 kg for 8 reps.', [TOOL])
    expect(r.text).toBe(`4 sets, then ${MASK} for 8 reps.`)
    expect(r.masked).toBe(1) // 30 is not in the tool result; the 8 in "8 reps" is
  })

  it('leaves numbers without a training unit alone', () => {
    const r = maskUngrounded('Week 3 of 4, Saturday 21 November, you rated it 5.', [])
    expect(r.masked).toBe(0)
  })

  it('does not mistake words that start with s or m for units', () => {
    expect(maskUngrounded('You did 5 sessions and 3 more days, 2 meters from the wall.', []).masked).toBe(0)
  })

  it('reads decimal commas', () => {
    expect(maskUngrounded('Add 2,5 kg.', ['{"step":2.5}']).masked).toBe(0)
    expect(maskUngrounded('Add 2,5 kg.', []).masked).toBe(1)
  })
})
