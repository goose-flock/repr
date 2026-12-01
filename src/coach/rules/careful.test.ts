// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { COACH_LADDERS } from '../ladders'
import { createEngine } from '../engine'
import { remapExcluded } from '../generate/program'
import { isUsable, makeEnv } from '../generate/select'
import { applyCarefulExclusions } from '../ext/careful'
import { buildReplacement } from '../ext/overrides'
import { POOL, POOL_BY_ID } from '../pool'
import { TEMPLATES } from './split'
import type { Assessment, Pattern } from '../types'
import { CAREFUL_EXCLUDES, carefulAreas, carefulExcludedPatterns, carefulSentence } from './careful'

const base: Assessment = {
  level: 'intermediate', equipment: ['none', 'pullup_bar', 'rings', 'bench', 'dip_bars', 'dumbbells', 'barbell', 'rack'], daysPerWeek: 5, minutesPerSession: 50, limits: [], benchmarks: [],
}
const careful: Assessment = { ...base, limits: [{ area: 'shoulder', severity: 'careful' }] }
const patternsOf = (items: { moveId: string; role: string }[]) => items.filter((i) => i.role !== 'warmup').map((i) => POOL_BY_ID.get(i.moveId)!.pattern)

describe('the table', () => {
  it('a careful shoulder takes out overhead pushing, and nothing else', () => {
    expect(CAREFUL_EXCLUDES.shoulder).toEqual(['v_push'])
    expect([...carefulExcludedPatterns(['shoulder'])]).toEqual(['v_push'])
    expect(carefulExcludedPatterns(['knee']).size).toBe(0)
    expect(carefulSentence(['shoulder'])).toBe('No overhead pressing while the shoulder limit is on.')
    expect(carefulSentence(['knee'])).toBeUndefined()
    expect([...carefulAreas([{ area: 'shoulder', severity: 'careful' }, { area: 'knee', severity: 'avoid' }])]).toEqual(['shoulder'])
  })
})

describe('usable moves', () => {
  it('no overhead push is usable under a careful shoulder, all of them are without it', () => {
    const on = makeEnv(careful, COACH_LADDERS)
    const off = makeEnv(base, COACH_LADDERS)
    const vp = POOL.filter((m) => m.pattern === 'v_push' && m.equipment.every((e) => e === 'none' || base.equipment.includes(e)) && !m.minLevel)
    expect(vp.length).toBeGreaterThan(0)
    for (const m of vp) { expect(isUsable(m, on, 'advanced')).toBe(false); expect(isUsable(m, off, 'advanced')).toBe(true) }
  })

  it('a move the person never wants is not usable', () => {
    const env = makeEnv({ ...base, avoidMoves: ['pull-up'] }, COACH_LADDERS)
    expect(isUsable(POOL_BY_ID.get('pull-up')!, env, 'advanced')).toBe(false)
    expect(isUsable(POOL_BY_ID.get('chin-up')!, env, 'advanced')).toBe(true)
  })
})

describe('template slots', () => {
  const ex = new Set<Pattern>(['v_push'])
  const entries = (name: string) => TEMPLATES[name]!.entries.map((e) => ({ ...e }))

  it('a main overhead push becomes a chest-height push accessory', () => {
    const out = remapExcluded(entries('upper_b'), ex)
    expect(out.map((e) => `${e.pattern}:${e.role}`)).toEqual(['h_push:accessory', 'h_pull:main', 'h_push:accessory', 'v_pull:accessory', 'core:accessory'])
  })

  it('is left out when the day already has two chest-height pushes', () => {
    const out = remapExcluded(entries('push_a'), ex)
    expect(out.some((e) => e.pattern === 'v_push')).toBe(false)
    expect(out.filter((e) => e.pattern === 'h_push')).toHaveLength(2)
  })

  it('leaves a template without the pattern alone', () => {
    const e = entries('lower_a')
    expect(remapExcluded(e, ex)).toBe(e)
  })
})

describe('programs', () => {
  const engine = createEngine({})
  const goals = ['strength', 'hypertrophy', 'hybrid', 'calisthenics', 'general'] as const

  it('no archetype plans an overhead push in any week while the shoulder is careful', () => {
    for (const archetype of goals) {
      const p = engine.createProgram({ goal: { archetype }, assessment: careful, history: [], seed: 5, startedAt: Date.UTC(2026, 10, 9) })
      for (const b of p.blocks) for (const w of b.weeks) for (const d of w.days) {
        if (d.session) expect(patternsOf(d.session.items), `${archetype} ${d.weekday}`).not.toContain('v_push')
      }
      expect(p.blocks[0]!.slots.some((s) => s.pattern === 'v_push')).toBe(false)
    }
  })

  it('without the limit they do', () => {
    const p = engine.createProgram({ goal: { archetype: 'strength' }, assessment: base, history: [], seed: 5, startedAt: Date.UTC(2026, 10, 9) })
    const all = p.blocks.flatMap((b) => b.weeks.flatMap((w) => w.days.flatMap((d) => (d.session ? patternsOf(d.session.items) : []))))
    expect(all).toContain('v_push')
  })
})

describe('read time: a program made before the limit', () => {
  const engine = createEngine({})
  const env = { pool: POOL, ladders: COACH_LADDERS }
  const old = engine.createProgram({ goal: { archetype: 'strength' }, assessment: base, history: [], seed: 5, startedAt: Date.UTC(2026, 10, 9) })

  it('is returned as it is when no limit is on', () => {
    expect(applyCarefulExclusions(old, env, buildReplacement)).toBe(old)
  })

  it('loses its overhead pushes, keeps its time budget and its warm-ups in step', () => {
    const limited = { ...old, assessment: careful }
    const fixed = applyCarefulExclusions(limited, env, buildReplacement)
    expect(fixed).not.toBe(limited)
    for (const b of fixed.blocks) {
      expect(b.slots.some((s) => POOL_BY_ID.get(s.moveId)!.pattern === 'v_push')).toBe(false)
      for (const w of b.weeks) for (const d of w.days) {
        if (!d.session) continue
        expect(d.session.items.some((i) => POOL_BY_ID.get(i.moveId)!.pattern === 'v_push')).toBe(false)
        expect(d.session.estMin).toBeGreaterThan(0)
        expect(d.session.estMin).toBeLessThanOrEqual(limited.assessment.minutesPerSession + 5)
        // the replacement never makes a day push-heavy
        expect(d.session.items.filter((i) => i.role !== 'warmup' && POOL_BY_ID.get(i.moveId)!.pattern === 'h_push').length).toBeLessThanOrEqual(3)
      }
    }
  })
})
