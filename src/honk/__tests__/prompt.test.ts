// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it, vi } from 'vitest'
import { POOL } from '../../coach/pool'
import type { Pattern } from '../../coach/types'
import { MEMORY_PROMPT_MAX, MEMORY_TEXT_MAX, type Memory } from '../../goosie/contracts'
import {
  FIXED_PROMPT, PROMPT_CAPS, SYSTEM_CHARS_MAX, buildGoosiePrompt, buildSystemPrompt, loadPromptInput, renderMoves, renderSnapshotWithin, type PromptInput, type Snapshot,
} from '../prompt'
import { createMemoryStore } from '../../memory/store'
import { fakeCoach } from './fakes'

const BANNED = [['allergy', 'safe'].join('-'), ['allergy', 'safe'].join(' '), 'diag' + 'nos', 're' + 'hab', 'treat' + 'ment', 'physiotherapy ' + 'exercise']

const snapshot = (over: Partial<Snapshot> = {}): Snapshot => ({
  date: '2026-11-21', weekday: 'Saturday', goal: 'hybrid', level: 'intermediate', equipment: ['none', 'pullup_bar', 'rings', 'dip_bars', 'bench', 'box', 'bands', 'jump_rope', 'dumbbells', 'kettlebell', 'barbell', 'rack'],
  daysPerWeek: 5, minutes: 60, limits: ['shoulder (careful)', 'knee (avoid)'],
  today: `session. ${'Week 2 of 4: pushing and legs; ring dips move up a rung today and the ring rows follow. '.repeat(1)}`.slice(0, 150),
  week: ['Monday: strength, Ring dip, 60 min', 'Tuesday: easy run, 30 min', 'Wednesday: strength, Pull-up, 60 min', 'Thursday: rest', 'Friday: strength, Back squat, 60 min', 'Saturday: long run, 50 min', 'Sunday: rest'],
  changes: Array.from({ length: 8 }, (_, i) => `Change number ${i}: ${'a sentence the engine wrote about one lift moving up '.repeat(2)}`.slice(0, 140)),
  ...over,
})

const allMoves = (): { pattern: Pattern; ids: string[] }[] => {
  const by = new Map<Pattern, string[]>()
  for (const m of POOL) by.set(m.pattern, [...(by.get(m.pattern) ?? []), m.id])
  return [...by].map(([pattern, ids]) => ({ pattern, ids }))
}

/** `worst`: the longest line each memory can make (a correction with an end date). */
const memories = (n: number, len = MEMORY_TEXT_MAX, worst = false): Memory[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `m${i}`, text: `${i} ${'x'.repeat(len)}`.slice(0, len), kind: worst ? 'correction' : (['body', 'food', 'training', 'life', 'correction'] as const)[i % 5]!, source: 'said' as const,
    ...(worst || i % 2 ? { endsOn: '2026-11-29' } : {}), createdAt: 1000 - i, updatedAt: 1000 - i,
  }))

describe('the fixed rules', () => {
  it('fit their share of the budget and carry the prompt rules', () => {
    expect(FIXED_PROMPT.length).toBeLessThanOrEqual(PROMPT_CAPS.fixed)
    expect(FIXED_PROMPT).toMatch(/^You are Goosie, inside Repr/)
    for (const rule of [/never invent a number/i, /draft_session/, /usable list/, /more careful, never less/, /see a physio/, /Choices: a \| b \| c/, /at most three short sentences/, /one question at a time/i, /remember/]) {
      expect(FIXED_PROMPT, String(rule)).toMatch(rule)
    }
  })

  it('never says what the business review bans', () => {
    const modes = (['chat', 'setup', 'checkin'] as const).map((mode) => buildGoosiePrompt({ snapshot: snapshot(), memories: memories(3), moves: allMoves(), mode, context: 'Today' }).system)
    for (const text of modes) for (const b of BANNED) expect(text.toLowerCase(), b).not.toContain(b)
  })
})

describe('modes', () => {
  const input = (mode: PromptInput['mode']): PromptInput => ({ snapshot: snapshot(), memories: [], moves: [], mode })

  it('chat has no addendum; setup has the five questions in order; check-in asks for one record_checkin', () => {
    const chat = buildGoosiePrompt(input('chat')).system
    const setup = buildGoosiePrompt(input('setup')).system
    const checkin = buildGoosiePrompt(input('checkin')).system
    expect(chat).not.toMatch(/SET-UP MODE|CHECK-IN MODE/)
    expect(setup).toMatch(/SET-UP MODE/)
    const order = ['1. Goal', '2. Days a week', '3. Where they train', '4. Anything that hurts', '5. Their current lifts', 'plan_program'].map((s) => setup.indexOf(s, setup.indexOf('SET-UP MODE')))
    expect(order.every((x) => x > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(setup).toMatch(/Choices: Gym/)
    expect(checkin).toMatch(/CHECK-IN MODE/)
    expect(checkin).toMatch(/record_checkin/)
    expect(setup).not.toMatch(/CHECK-IN MODE/)
  })
})

describe('the budget', () => {
  it('the worst case fits: 40 memories of 160 characters, a full week, 8 changes, every move, setup mode', () => {
    const built = buildGoosiePrompt({ snapshot: snapshot(), memories: memories(MEMORY_PROMPT_MAX, MEMORY_TEXT_MAX, true), moves: allMoves(), mode: 'setup', context: 'x'.repeat(500) })
    expect(built.system.length).toBeLessThanOrEqual(SYSTEM_CHARS_MAX)
    expect(SYSTEM_CHARS_MAX).toBe(15_500)
    // the route's cap is 16,000
    expect(built.system.length).toBeLessThan(16_000)
    expect(built.memoriesIncluded + built.memoriesLeft).toBe(MEMORY_PROMPT_MAX)
    expect(built.memoriesIncluded).toBeGreaterThan(30)
  })

  it('over the budget the oldest memories go and the prompt says how many are left', () => {
    const mem = memories(MEMORY_PROMPT_MAX, MEMORY_TEXT_MAX, true)
    const built = buildGoosiePrompt({ snapshot: snapshot(), memories: mem, moves: allMoves(), mode: 'checkin' })
    expect(built.memoriesLeft).toBeGreaterThan(0)
    expect(built.system).toContain(`${built.memoriesLeft} more ${built.memoriesLeft === 1 ? 'memory' : 'memories'}: call remember with op list.`)
    // newest first: the first memory is in, the last is the one that left
    expect(built.system).toContain(mem[0]!.text.replace(/\s+/g, ' '))
    expect(built.system).not.toContain(mem[mem.length - 1]!.text)
  })

  it('every part keeps to its own cap', () => {
    expect(renderSnapshotWithin(snapshot(), PROMPT_CAPS.snapshot - 20).length).toBeLessThanOrEqual(PROMPT_CAPS.snapshot - 20)
    expect(renderMoves(allMoves(), PROMPT_CAPS.moves).length).toBeLessThanOrEqual(PROMPT_CAPS.moves)
    const built = buildGoosiePrompt({ snapshot: snapshot(), memories: [], moves: allMoves(), mode: 'chat', context: 'y'.repeat(1000) })
    expect(built.system.match(/Where the person is in the app: (y+…?)/)![1]!.length + 'Where the person is in the app: '.length).toBeLessThanOrEqual(PROMPT_CAPS.context)
  })

  it('a long snapshot loses its recent changes before its week, and a short one loses nothing', () => {
    const long = renderSnapshotWithin(snapshot(), 700)
    expect(long).not.toMatch(/What the coach changed lately/)
    expect(renderSnapshotWithin(snapshot(), 3000)).toMatch(/What the coach changed lately/)
    const small = snapshot({ changes: ['One change.'] })
    expect(renderSnapshotWithin(small, 3000)).toContain('One change.')
  })

  it('moves lose ids from the longest lines and always keep one per pattern', () => {
    const out = renderMoves(allMoves(), 450)
    expect(out.length).toBeLessThanOrEqual(450)
    for (const m of allMoves().filter((x) => x.pattern !== 'mobility')) expect(out, m.pattern).toContain(`${m.pattern}:`)
  })
})

describe('memories in the prompt', () => {
  it('are framed as facts the person told Goosie, one line each, with their end date', () => {
    const mem: Memory[] = [
      { id: 'a', text: 'Left shoulder,\noverhead stuff', kind: 'body', source: 'kept', limitArea: 'shoulder', createdAt: 2, updatedAt: 2 },
      { id: 'b', text: 'Travelling, hotel gym', kind: 'life', source: 'said', endsOn: '2026-11-29', createdAt: 1, updatedAt: 1 },
    ]
    const built = buildGoosiePrompt({ snapshot: snapshot(), memories: mem, moves: [], mode: 'chat' })
    expect(built.memoriesIncluded).toBe(2)
    expect(built.memoriesLeft).toBe(0)
    expect(built.system).toContain('What the person asked you to keep (their words, newest first):\n- body: Left shoulder, overhead stuff\n- life: Travelling, hotel gym (ends 2026-11-29)')
    expect(built.system).not.toMatch(/more memor/)
  })

  it('no memories, no heading', () => {
    const built = buildGoosiePrompt({ snapshot: snapshot(), memories: [], moves: [], mode: 'chat' })
    expect(built.system).not.toMatch(/asked you to keep \(/)
    expect(built.memoriesIncluded).toBe(0)
  })

  it('at most 40 go in', () => {
    const built = buildGoosiePrompt({ snapshot: snapshot(), memories: memories(60, 20), moves: [], mode: 'chat' })
    expect(built.memoriesIncluded).toBe(MEMORY_PROMPT_MAX)
    expect(built.memoriesLeft).toBe(20)
  })
})

describe('loading the input', () => {
  it('reads the snapshot, the memories of the day and the usable moves', async () => {
    const memory = createMemoryStore(null as never)
    const current = vi.spyOn(memory, 'current').mockResolvedValue(memories(2, 30))
    const coach = fakeCoach({ usableMoves: async () => [{ pattern: 'h_push', ids: ['push-up', 'bench-press'] }] })
    const i = await loadPromptInput(coach, memory, 'setup', Date.UTC(2026, 10, 21, 9), 60, 'The person is on Today.')
    expect(i.mode).toBe('setup')
    expect(i.context).toBe('The person is on Today.')
    expect(i.snapshot.date).toBe('2026-11-21')
    expect(i.moves).toEqual([{ pattern: 'h_push', ids: ['push-up', 'bench-press'] }])
    expect(i.memories).toHaveLength(2)
    expect(current).toHaveBeenCalledWith('2026-11-21')
  })

  it('a part that fails leaves the others: no moves, no memories, still a prompt', async () => {
    const memory = createMemoryStore(null as never)
    vi.spyOn(memory, 'current').mockRejectedValue(new Error('db closed'))
    const coach = fakeCoach({ usableMoves: async () => { throw new Error('no program') } })
    const i = await loadPromptInput(coach, memory, 'chat', 0, 0)
    expect(i.moves).toEqual([])
    expect(i.memories).toEqual([])
    expect(buildGoosiePrompt(i).system).toMatch(/^You are Goosie/)
  })

  it('the original entry point still builds a Goosie prompt', () => {
    expect(buildSystemPrompt(snapshot())).toMatch(/^You are Goosie/)
  })
})
