// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { memoryFile } from '../files'
import { deleteThread, emptyThread, isTurnStart, lastMessages, loadThread, saveThread } from '../thread'
import { MAX_WIRE, type WireMessage } from '../types'

const u = (t: string): WireMessage => ({ role: 'user', content: [{ type: 'text', text: t }] })
const a = (t: string): WireMessage => ({ role: 'assistant', content: [{ type: 'text', text: t }] })
const use: WireMessage = { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'get_today', input: {} }] }
const res: WireMessage = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{}' }] }

describe('thread', () => {
  it('a window never starts on a tool result', () => {
    const wire = [u('1'), use, res, a('x'), u('2'), a('y')]
    expect(lastMessages(wire, 4)).toEqual([u('2'), a('y')])          // cut would have begun at a('x'): moves on to the next turn
    expect(lastMessages(wire, 5)).toEqual([u('2'), a('y')])          // begins at res: skipped
    expect(lastMessages(wire, 6)).toEqual(wire)
    expect(lastMessages([use, res], 2)).toEqual([])
    expect(isTurnStart(res)).toBe(false)
    expect(isTurnStart(u('x'))).toBe(true)
  })

  it('saves the last 50 messages and loads them back', async () => {
    const f = memoryFile()
    const wire: WireMessage[] = Array.from({ length: 80 }, (_, i) => (i % 2 ? a(`a${i}`) : u(`u${i}`)))
    await saveThread(f, { ...emptyThread(), wire, items: [{ kind: 'user', id: '1', text: 'hi' }], notes: ['[Proposal p_1 applied]'] })
    const t = await loadThread(f)
    expect(t.wire.length).toBeLessThanOrEqual(MAX_WIRE)
    expect(t.wire[0].role).toBe('user')
    expect(t.wire.at(-1)).toEqual(wire.at(-1))
    expect(t.items).toHaveLength(1)
    expect(t.notes).toEqual(['[Proposal p_1 applied]'])
  })

  it('a missing, corrupt or foreign file is an empty thread', async () => {
    expect(await loadThread(memoryFile())).toEqual(emptyThread())
    expect(await loadThread(memoryFile('{not json'))).toEqual(emptyThread())
    expect(await loadThread(memoryFile('{"v":3,"wire":[{"role":"user","content":[{"type":"text","text":"x"}]}],"items":[]}'))).toEqual(emptyThread())
    expect(await loadThread(memoryFile('{"v":2,"wire":[],"items":[]}'))).toEqual(emptyThread())
  })

  it('a new thread is v2', () => {
    expect(emptyThread().v).toBe(2)
  })

  it('delete removes it', async () => {
    const f = memoryFile()
    await saveThread(f, emptyThread())
    await deleteThread(f)
    expect(f.text).toBeNull()
  })
})

describe('threads saved with an empty assistant turn', () => {
  it('are repaired on load, so every later request is accepted', async () => {
    const file = { read: async () => JSON.stringify({ v: 2, wire: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }, { role: 'assistant', content: [] }], items: [], notes: [] }), write: async () => {}, remove: async () => {} }
    const t = await loadThread(file)
    expect(t.wire[1]!.content).toEqual([{ type: 'text', text: '(no reply)' }])
  })
})

describe('thread v2', () => {
  const oldWire = [u('swap'), { role: 'assistant' as const, content: [{ type: 'tool_use', id: 't1', name: 'regenerate_session', input: {} }] }, res, a('done')]
  const items = [
    { kind: 'user', id: '1', text: 'make it short' },
    { kind: 'coach', id: '2', text: 'Done.' },
    { kind: 'proposal', id: '3', status: 'applied', proposal: { id: 'p_1', request: { kind: 'deload_week' }, summary: 's', before: [], after: [], scope: 'week', basedOn: 'r' } },
  ]

  it('a v1 thread keeps its rows on screen and drops the wire and the notes', async () => {
    const t = await loadThread(memoryFile(JSON.stringify({ v: 1, wire: oldWire, items, notes: ['[Proposal p_1 applied]'] })))
    expect(t.v).toBe(2)
    expect(t.wire).toEqual([])
    expect(t.notes).toEqual([])
    expect(t.items).toHaveLength(3)
  })

  it('a thread saved by this build loads back as v2 with its wire', async () => {
    const f = memoryFile()
    await saveThread(f, { ...emptyThread(), wire: [u('hi'), a('hello')], items: [{ kind: 'user', id: '1', text: 'hi' }] })
    expect(JSON.parse(f.text!).v).toBe(2)
    const t = await loadThread(f)
    expect(t.v).toBe(2)
    expect(t.wire).toHaveLength(2)
  })

  it('accepts activity and memory rows, and drops a row of a kind it does not know', async () => {
    const rows = [
      { kind: 'activity', id: 'a1', label: 'READ YOUR PLAN' },
      { kind: 'memory', id: 'm1', out: { status: 'suggested', draft: { text: 'Left shoulder', kind: 'body' } }, status: 'open', text: 'Left shoulder' },
      { kind: 'coach', id: 'c1', text: 'Gym or home?', choices: ['Gym', 'Home'] },
      { kind: 'mystery', id: 'x' },
    ]
    const t = await loadThread(memoryFile(JSON.stringify({ v: 2, wire: [], items: rows, notes: [] })))
    expect(t.items.map((i) => i.kind)).toEqual(['activity', 'memory', 'coach'])
    expect((t.items[2] as { choices?: string[] }).choices).toEqual(['Gym', 'Home'])
  })
})
