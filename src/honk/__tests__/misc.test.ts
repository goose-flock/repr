// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { applyTurnEvent, dropAfter, replaceProposal, setProposalStatus } from '../items'
import { LOG_KEEP, appendLog, clearLog, readLog } from '../log'
import { memoryFile } from '../files'
import { planFromToken } from '../plan'
import { engineSentences, segments } from '../quote'
import { proposal } from './fakes'
import type { ChatItem } from '../types'

const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`

describe('what Honk saw', () => {
  it('keeps the last 20 requests exactly as written', async () => {
    const f = memoryFile()
    for (let i = 0; i < 25; i++) await appendLog(f, JSON.stringify({ n: i }), 1000 + i)
    const all = await readLog(f)
    expect(all).toHaveLength(LOG_KEEP)
    expect(all[0]).toEqual({ at: 1005, body: '{"n":5}' })
    expect(all.at(-1)).toEqual({ at: 1024, body: '{"n":24}' })
    await clearLog(f)
    expect(await readLog(f)).toEqual([])
  })

  it('a corrupt log reads as empty', async () => {
    expect(await readLog(memoryFile('nope'))).toEqual([])
    expect(await readLog(memoryFile('{"a":1}'))).toEqual([])
  })
})

describe('plan from token', () => {
  it('founder and active pro pass, expired pro and others do not', () => {
    expect(planFromToken(jwt({ plan: 'founder' }))).toBe('founder')
    expect(planFromToken(jwt({ plan: 'pro', plan_expires: Date.now() + 1000 }))).toBe('pro')
    expect(planFromToken(jwt({ plan: 'pro', plan_expires: Date.now() - 1000 }))).toBe('none')
    expect(planFromToken(jwt({ plan: 'free' }))).toBe('none')
    expect(planFromToken(jwt({}))).toBe('none')
    expect(planFromToken('garbage')).toBeNull()
    expect(planFromToken(null)).toBeNull()
  })
})

describe('quoted engine sentences', () => {
  it('collects sentences from tool results and finds them in a reply', () => {
    const s = engineSentences([JSON.stringify({ why: 'Week 2 of 4: pushing and legs.', items: [{ name: 'Ring dip' }], changes: ['Ring dips move up to 6-9 reps.'] })])
    expect(s).toEqual(['Week 2 of 4: pushing and legs.', 'Ring dips move up to 6-9 reps.'])
    expect(segments('It says Week 2 of 4: pushing and legs and also Ring dips move up to 6-9 reps. Fine.', s)).toEqual([
      { text: 'It says ', quoted: false },
      { text: 'Week 2 of 4: pushing and legs', quoted: true },
      { text: ' and also ', quoted: false },
      { text: 'Ring dips move up to 6-9 reps.', quoted: true },
      { text: ' Fine.', quoted: false },
    ])
    expect(segments('nothing here', s)).toEqual([{ text: 'nothing here', quoted: false }])
  })
})

describe('chat rows', () => {
  const user: ChatItem = { kind: 'user', id: 'u1', text: 'hi' }
  it('builds a coach row from deltas and drops an empty one', () => {
    let items: ChatItem[] = [user]
    items = applyTurnEvent(items, { type: 'round', itemId: 'c1' })
    items = applyTurnEvent(items, { type: 'text', itemId: 'c1', delta: 'He' })
    items = applyTurnEvent(items, { type: 'text', itemId: 'c1', delta: 'llo' })
    expect(items[1]).toMatchObject({ text: 'Hello' })
    items = applyTurnEvent(items, { type: 'final', itemId: 'c1', text: 'Hello', masked: false, quotes: [] })
    items = applyTurnEvent(items, { type: 'round', itemId: 'c2' })
    items = applyTurnEvent(items, { type: 'final', itemId: 'c2', text: '', masked: false, quotes: [] })
    expect(items).toHaveLength(2)
  })

  it('drops everything after the user row before a retry, and tracks proposal state', () => {
    const p = proposal('p_1', { kind: 'deload_week' })
    let items: ChatItem[] = [user, { kind: 'coach', id: 'c', text: 'partial' }, { kind: 'proposal', id: 'x', proposal: p, status: 'open' }]
    expect(dropAfter(items, 'u1')).toEqual([user])
    items = setProposalStatus(items, 'p_1', 'applied')
    expect(items[2]).toMatchObject({ status: 'applied' })
    items = replaceProposal(items, 'p_1', proposal('p_2', { kind: 'deload_week' }))
    expect(items[2]).toMatchObject({ status: 'open', proposal: { id: 'p_2' } })
  })
})

describe('dropAfter keeps a stored memory (N4)', () => {
  it('a retry removes the partial reply but not the "Remembered" row of a memory that is already saved', () => {
    const u: ChatItem = { kind: 'user', id: 'u1', text: 'remember I train at 6' }
    const mem = (id: string, status: 'saved' | 'kept' | 'open' | 'undone'): ChatItem => ({ kind: 'memory', id, status, out: { status: 'listed', count: 0 } })
    const items: ChatItem[] = [u, { kind: 'coach', id: 'c', text: 'partial' }, mem('m1', 'saved'), mem('m2', 'open'), mem('m3', 'kept'), mem('m4', 'undone')]
    expect(dropAfter(items, 'u1').map((i) => i.id)).toEqual(['u1', 'm1', 'm3'])
  })
})
