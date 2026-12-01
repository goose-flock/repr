// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { activeChoices, applyTurnEvent, endsLabel, findMemory, memoriesLine, memoryCardView, memoryItem, patchMemory } from '../items'
import type { ChatItem } from '../types'
import type { Memory, MemoryOut } from '../../goosie/contracts'
import type { TurnEvent } from '../turn'
import { proposal } from './fakes'

const mem = (over: Partial<Memory> = {}): Memory => ({ id: 'mem1', text: 'Vegetarian on weekdays', kind: 'food', source: 'said', createdAt: 1, updatedAt: 1, ...over })
const saved: MemoryOut = { status: 'saved', memory: mem() }
const suggested: MemoryOut = { status: 'suggested', draft: { text: 'Left shoulder: careful with overhead pressing', kind: 'body', limitArea: 'shoulder' } }

const run = (items: ChatItem[], ...events: TurnEvent[]) => events.reduce(applyTurnEvent, items)

describe('activity rows', () => {
  it('a tool that ends with a done line adds it; one that ends without adds nothing; a start adds nothing', () => {
    const start: TurnEvent = { type: 'tool', name: 'get_today', label: 'Reading your plan', phase: 'start' }
    const end: TurnEvent = { type: 'tool', name: 'get_today', label: 'Reading your plan', phase: 'end', done: 'READ YOUR PLAN', itemId: 'a1' }
    expect(run([], start)).toEqual([])
    expect(run([], end)).toEqual([{ kind: 'activity', id: 'a1', label: 'READ YOUR PLAN' }])
    expect(run([], { ...end, done: undefined, itemId: undefined })).toEqual([])
  })

  it('a done line without an id still gets one', () => {
    const rows = run([{ kind: 'user', id: 'u', text: 'x' }], { type: 'tool', name: 'get_today', label: 'l', phase: 'end', done: 'READ YOUR PLAN' })
    expect(rows[1]).toMatchObject({ kind: 'activity', label: 'READ YOUR PLAN' })
    expect((rows[1] as { id: string }).id).toBeTruthy()
  })

  it('the memories line reads one or many', () => {
    expect(memoriesLine(1)).toBe('READ 1 MEMORY')
    expect(memoriesLine(2)).toBe('READ 2 MEMORIES')
  })
})

describe('memory rows', () => {
  it('a saved memory is a "Remembered" row, a suggestion is an open Keep card, a list read is the "See and edit all" link', () => {
    expect(memoryItem('m1', saved)).toEqual({ kind: 'memory', id: 'm1', out: saved, status: 'saved', memoryId: 'mem1', text: 'Vegetarian on weekdays' })
    expect(memoryItem('m2', suggested)).toMatchObject({ kind: 'memory', id: 'm2', status: 'open', text: 'Left shoulder: careful with overhead pressing' })
    expect(memoryItem('m3', { status: 'listed', count: 4 })).toEqual({ kind: 'memory', id: 'm3', out: { status: 'listed', count: 4 }, status: 'kept' })
    expect(run([], { type: 'memory', itemId: 'm3', out: { status: 'listed', count: 4 } })).toHaveLength(1)
    expect(run([], { type: 'memory', itemId: 'm1', out: saved })).toHaveLength(1)
  })

  it('the "See and edit all" link sits below the reply to a list read, once per turn, and keeps the reply\'s chips', () => {
    const listed: MemoryOut = { status: 'listed', count: 2 }
    const rows = run([{ kind: 'user', id: 'u1', text: 'what do you know about me?' }],
      { type: 'round', itemId: 'c1' },
      { type: 'final', itemId: 'c1', text: '', masked: false, quotes: [] },
      { type: 'memory', itemId: 'm1', out: listed },
      { type: 'memory', itemId: 'm2', out: listed },
      { type: 'round', itemId: 'c2' },
      { type: 'final', itemId: 'c2', text: 'Vegetarian on weekdays. Left shoulder careful.', masked: false, quotes: [], choices: ['Thanks'] },
    )
    expect(rows.map((r) => r.id)).toEqual(['u1', 'c2', 'm1'])
    expect(activeChoices(rows, false)).toEqual(['Thanks'])
  })

  it('Keep, Undo and dismiss only change that one row', () => {
    const rows = run([], { type: 'memory', itemId: 'm1', out: saved }, { type: 'memory', itemId: 'm2', out: suggested })
    const kept = patchMemory(rows, 'm2', { status: 'kept', memoryId: 'mem9', text: 'Left shoulder' })
    expect(findMemory(kept, 'm2')).toMatchObject({ status: 'kept', memoryId: 'mem9', text: 'Left shoulder' })
    expect(findMemory(kept, 'm1')?.status).toBe('saved')
    expect(findMemory(kept, 'nope')).toBeUndefined()
  })

  it('the card view says REMEMBER while open, REMEMBERED once stored, and shows an end date', () => {
    expect(memoryCardView(memoryItem('m2', suggested)!)).toEqual({ label: 'REMEMBER', text: 'Left shoulder: careful with overhead pressing' })
    expect(memoryCardView(memoryItem('m1', saved)!)).toEqual({ label: 'REMEMBERED', text: 'Vegetarian on weekdays' })
    const trip: MemoryOut = { status: 'suggested', draft: { text: 'Travelling 23–29 Nov, hotel gym', kind: 'life', endsOn: '2026-11-29' } }
    expect(memoryCardView(memoryItem('m3', trip)!).sub).toBe('Ends Sun 29 Nov')
    const edited = { ...memoryItem('m2', suggested)!, text: 'Left shoulder, no overhead' }
    expect(memoryCardView(edited).text).toBe('Left shoulder, no overhead')
  })

  it('end dates are written the way the knows screen writes them', () => {
    expect(endsLabel('2026-11-29')).toBe('Ends Sun 29 Nov')
    expect(endsLabel('2027-01-01')).toBe('Ends Fri 1 Jan')
    expect(endsLabel('soon')).toBe('Ends soon')
  })
})

describe('chips', () => {
  const coach = (choices?: string[]): ChatItem => ({ kind: 'coach', id: 'c', text: 'Gym or home?', ...(choices ? { choices } : {}) })

  it('a reply with chips shows them while it is the last row and nothing is running', () => {
    expect(activeChoices([coach(['Gym', 'Home'])], false)).toEqual(['Gym', 'Home'])
    expect(activeChoices([coach(['Gym', 'Home'])], true)).toEqual([])
    expect(activeChoices([coach(['Gym', 'Home']), { kind: 'user', id: 'u', text: 'Gym' }], false)).toEqual([])
    expect(activeChoices([coach(['Gym']), { kind: 'activity', id: 'a', label: 'READ YOUR PLAN' }], false)).toEqual([])
    expect(activeChoices([coach()], false)).toEqual([])
    expect(activeChoices([], false)).toEqual([])
  })

  it('the final event of a round carries its chips onto the row', () => {
    const rows = run([], { type: 'round', itemId: 'c' }, { type: 'text', itemId: 'c', delta: 'Gym or home?' }, { type: 'final', itemId: 'c', text: 'Gym or home?', masked: false, quotes: [], choices: ['Gym', 'Home'] })
    expect(rows).toEqual([{ kind: 'coach', id: 'c', text: 'Gym or home?', choices: ['Gym', 'Home'] }])
  })

  it('a reply in the middle of a turn stays in order with its activity lines and cards', () => {
    const rows = run(
      [{ kind: 'user', id: 'u', text: 'gym, 50 min' }],
      { type: 'round', itemId: 'r1' },
      { type: 'tool', name: 'draft_session', label: 'Drafting', phase: 'end', done: 'DRAFTING · ENGINE SETS THE NUMBERS', itemId: 'a1' },
      { type: 'proposal', itemId: 'p1', proposal: proposal('p_1', { kind: 'deload_week' }) },
      { type: 'round', itemId: 'r2' },
      { type: 'text', itemId: 'r2', delta: "Here's a session." },
      { type: 'final', itemId: 'r1', text: '', masked: false, quotes: [] },
      { type: 'final', itemId: 'r2', text: "Here's a session.", masked: false, quotes: [] },
    )
    expect(rows.map((r) => r.kind)).toEqual(['user', 'activity', 'proposal', 'coach'])
  })
})
