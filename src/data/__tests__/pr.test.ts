// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { detectPrs, setMetrics } from '../repo/pr'

describe('setMetrics', () => {
  it('barbell: weight, e1rm (Epley) and volume', () => {
    const m = setMetrics('weight_and_reps', { weightKg: 100, reps: 5 })
    expect(m.find((x) => x.type === 'weight')!.value).toBe(100)
    expect(m.find((x) => x.type === 'e1rm')!.value).toBeCloseTo(116.67, 1)
    expect(m.find((x) => x.type === 'volume')!.value).toBe(500)
  })
  it('bodyweight: reps at an added load; weight only when loaded', () => {
    expect(setMetrics('bodyweight_reps', { reps: 12 }).map((x) => x.type)).toEqual(['reps'])
    const m = setMetrics('bodyweight_reps', { reps: 6, addedLoadKg: 10 })
    expect(m.find((x) => x.type === 'reps')!.load).toBe(10)
    expect(m.find((x) => x.type === 'weight')!.value).toBe(10)
  })
  it('run: distance, and pace only over 1 km', () => {
    expect(setMetrics('distance_and_duration', { distanceM: 400, durationSec: 100 }).map((x) => x.type)).toEqual(['distance'])
    const m = setMetrics('distance_and_duration', { distanceM: 5000, durationSec: 1500 })
    expect(m.find((x) => x.type === 'pace')!.value).toBe(300)
  })
  it('ignores empty sets', () => {
    expect(setMetrics('weight_and_reps', { weightKg: 0, reps: 10 })).toEqual([])
    expect(setMetrics('weight_and_reps', {})).toEqual([])
  })
})

describe('detectPrs', () => {
  const bw = (reps: number, add = 0) => setMetrics('bodyweight_reps', { reps, addedLoadKg: add })
  it('first time is a baseline, not a PR (unless asked)', () => {
    expect(detectPrs([bw(10)], [])).toEqual([])
    expect(detectPrs([bw(10)], [], true).map((p) => p.type)).toEqual(['reps'])
  })
  it('beats the previous best, ties do not count', () => {
    expect(detectPrs([bw(11)], [bw(10)])).toMatchObject([{ type: 'reps', value: 11, previousValue: 10 }])
    expect(detectPrs([bw(10)], [bw(10)])).toEqual([])
  })
  it('reps at a lighter load do not beat reps at a heavier one', () => {
    expect(detectPrs([bw(12)], [bw(12, 10)])).toEqual([])
    expect(detectPrs([bw(12)], [bw(10, 10)])).toMatchObject([{ type: 'reps', previousValue: 10 }]) // more than anyone at that load or heavier
    expect(detectPrs([bw(12, 10)], [bw(10, 10), bw(15)])).toMatchObject([{ type: 'reps', value: 12 }])
  })
  it('lower pace is better', () => {
    const run = (t: number) => setMetrics('distance_and_duration', { distanceM: 5000, durationSec: t })
    expect(detectPrs([run(1400)], [run(1500)]).map((p) => p.type)).toContain('pace')
    expect(detectPrs([run(1600)], [run(1500)]).map((p) => p.type)).not.toContain('pace')
  })
  it('keeps one PR per type: the best set', () => {
    const w = (kg: number, reps: number) => setMetrics('weight_and_reps', { weightKg: kg, reps })
    const prs = detectPrs([w(105, 5), w(110, 3)], [w(100, 5)])
    expect(prs.filter((p) => p.type === 'weight')).toHaveLength(1)
    expect(prs.find((p) => p.type === 'weight')).toMatchObject({ value: 110, index: 1 })
  })
})
