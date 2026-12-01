// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { Memory } from '../../../goosie/contracts'
import { GROUP_ORDER, endOptions, groupMemories, isAllergy, limitQuestion, resolveEnd, subLine } from '../groups'
import { clearLimit, limitIsOn } from '../useLimitLink'

const T = Date.UTC(2026, 10, 12, 10)
const mem = (o: Partial<Memory> & Pick<Memory, 'id' | 'text' | 'kind'>): Memory => ({ source: 'said', createdAt: T, updatedAt: T, ...o })

describe('what Goosie knows: grouping', () => {
  const list: Memory[] = [
    mem({ id: '1', text: 'Travelling 23-29 Nov, hotel gym', kind: 'life', endsOn: '2026-11-29' }),
    mem({ id: '2', text: 'Allergic: peanuts', kind: 'food' }),
    mem({ id: '3', text: 'Left shoulder: careful with overhead pressing', kind: 'body', limitArea: 'shoulder' }),
    mem({ id: '4', text: 'No mushrooms', kind: 'food' }),
  ]

  it('orders groups body, food, training, life, corrections and leaves empty ones out', () => {
    const g = groupMemories(list, 0)
    expect(g.map((x) => x.kind)).toEqual(['body', 'food', 'life'])
    expect(GROUP_ORDER).toEqual(['body', 'food', 'training', 'life', 'correction'])
    expect(g.map((x) => x.title)).toEqual(['Body', 'Food', 'Life'])
  })

  it('counts each group and keeps the incoming (newest first) order inside', () => {
    const g = groupMemories(list, 0)
    expect(g.map((x) => x.count)).toEqual([1, 2, 1])
    expect(g[1].rows.map((r) => r.memory.id)).toEqual(['2', '4'])
  })

  it('shows Corrections only when there are some', () => {
    expect(groupMemories([mem({ id: '9', text: 'I am left-handed', kind: 'correction' })], 0).map((x) => x.title)).toEqual(['Corrections'])
  })

  it('an empty list has no groups', () => {
    expect(groupMemories([], 0)).toEqual([])
  })

  it('marks allergy lines only', () => {
    expect(isAllergy('Allergic: peanuts')).toBe(true)
    expect(isAllergy('allergic to cats')).toBe(true)
    expect(isAllergy('Not allergic to anything')).toBe(false)
    expect(isAllergy('No mushrooms')).toBe(false)
    const rows = groupMemories(list, 0).flatMap((g) => g.rows)
    expect(rows.filter((r) => r.allergy).map((r) => r.memory.id)).toEqual(['2'])
  })

  it('sub lines: link, end date, both, neither', () => {
    expect(subLine(list[2], 0)).toBe("Kept 12 Nov in Repr · linked to Repr's shoulder limit")
    expect(subLine(list[0], 0)).toBe('Ends Sun 29 Nov')
    expect(subLine(list[3], 0)).toBeUndefined()
    expect(subLine(mem({ id: '5', text: 'x', kind: 'body', limitArea: 'lower_back', endsOn: '2026-11-29' }), 0)).toBe(
      "Kept 12 Nov in Repr · linked to Repr's lower back limit · ends Sun 29 Nov",
    )
  })

  it('asks the limit question with the area word', () => {
    expect(limitQuestion('shoulder')).toBe("Also clear Repr's shoulder limit?")
  })
})

describe('limit link', () => {
  it('limitIsOn reads the coach program limits', async () => {
    const program = async () => ({ assessment: { limits: [{ area: 'shoulder', severity: 'careful' }] } }) as never
    expect(await limitIsOn({ program }, 'shoulder')).toBe(true)
    expect(await limitIsOn({ program }, 'knee')).toBe(false)
    expect(await limitIsOn({ program: async () => null }, 'shoulder')).toBe(false)
  })

  it('clearLimit proposes a clear, then applies that proposal', async () => {
    const calls: unknown[] = []
    const coach = {
      propose: async (r: unknown) => { calls.push(r); return { ok: true as const, proposal: { id: 'p1' } as never } },
      apply: async (p: unknown) => { calls.push(p); return { ok: true as const, sentences: [] } },
    }
    expect(await clearLimit(coach, 'shoulder')).toEqual({ ok: true, proposalId: 'p1' })
    expect(calls[0]).toEqual({ kind: 'limit', area: 'shoulder', severity: 'clear' })
  })

  it('clearLimit passes a refusal back and never applies', async () => {
    let applied = false
    const coach = {
      propose: async () => ({ ok: false as const, reason: 'No coach program yet' }),
      apply: async () => { applied = true; return { ok: true as const, sentences: [] } },
    }
    expect(await clearLimit(coach, 'shoulder')).toEqual({ ok: false, reason: 'No coach program yet' })
    expect(applied).toBe(false)
  })
})

describe('end date choices', () => {
  it('offers the current end date only when there is one', () => {
    expect(endOptions(undefined).map((o) => o.value)).toEqual(['none', '7', '14', '30'])
    expect(endOptions('2026-11-29').map((o) => o.value)).toEqual(['none', 'keep', '7', '14', '30'])
    expect(endOptions('2026-11-29')[1].label).toBe('Sun 29 Nov')
  })
  it('resolves a choice to a day', () => {
    expect(resolveEnd('none', '2026-11-21', '2026-11-29')).toBeUndefined()
    expect(resolveEnd('keep', '2026-11-21', '2026-11-29')).toBe('2026-11-29')
    expect(resolveEnd('7', '2026-11-21', undefined)).toBe('2026-11-28')
    expect(resolveEnd('30', '2026-11-21', undefined)).toBe('2026-12-21')
  })
})
