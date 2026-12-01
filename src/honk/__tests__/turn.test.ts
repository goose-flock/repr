// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { CoachError } from '../errors'
import { applyTurnEvent } from '../items'
import { emptyThread } from '../thread'
import { createMemoryStore } from '../../memory/store'
import { setup } from '../../data/__tests__/helpers'
import { MAX_ROUNDS, REQUEST_BODY_MAX, noteFor, runTurn, userTextsOf, type TurnDeps, type TurnEvent } from '../turn'
import { byteLength } from '../tools'
import type { ChatItem, ContentBlock, Thread } from '../types'
import { consentError, delta, fakeCoach, scriptedTransport, stop, toolCall } from './fakes'

function deps(transport: ReturnType<typeof scriptedTransport>, over: Partial<TurnDeps> = {}) {
  const logged: string[] = []
  let n = 0
  const d: TurnDeps = {
    transport,
    coach: fakeCoach(),
    system: async () => 'SYSTEM',
    assertConsent: async () => {},
    log: async (b) => { logged.push(b) },
    newId: () => `id${++n}`,
    // no repo: a test that reaches the memory store passes its own (see the memory row test)
    memory: createMemoryStore(null as never),
    ...over,
  }
  return { d, logged }
}

const collect = () => {
  const events: TurnEvent[] = []
  let items: ChatItem[] = []
  return { events, emit: (e: TurnEvent) => { events.push(e); items = applyTurnEvent(items, e) }, items: () => items }
}

const THINKING = { type: 'thinking', thinking: 'secret', signature: 'sig123' }
const ASSISTANT_TOOL: ContentBlock[] = [THINKING, { type: 'text', text: 'Let me look.' }, { type: 'tool_use', id: 'tu_1', name: 'get_today', input: {} }]

describe('turn loop', () => {
  it('a plain answer is one call', async () => {
    const t = scriptedTransport([[delta('Rest is fine.'), stop('end_turn')]])
    const { d, logged } = deps(t)
    const c = collect()
    const r = await runTurn(d, emptyThread(), 'Can I rest today?', c.emit)
    expect(r.status).toBe('done')
    expect(t.requests).toHaveLength(1)
    expect(t.requests[0]).toMatchObject({ v: 1, system: 'SYSTEM', maxTokens: 1024 })
    expect(t.requests[0].tools).toHaveLength(12)
    expect(logged).toHaveLength(1)
    expect(JSON.parse(logged[0])).toEqual(t.requests[0]) // exactly what was sent
    expect(r.thread.wire.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(c.items()).toEqual([{ kind: 'coach', id: 'id1', text: 'Rest is fine.' }])
  })

  it('tool call, local run, result sent back with the assistant turn echoed untouched', async () => {
    const t = scriptedTransport([
      [delta('Let me look.'), toolCall('tu_1', 'get_today', {}), { type: 'assistant', content: ASSISTANT_TOOL }, stop('tool_use')],
      [delta('Four sets of ring dips.'), stop('end_turn')],
    ])
    const { d } = deps(t)
    const c = collect()
    const r = await runTurn(d, emptyThread(), 'What is today?', c.emit)
    expect(r.status).toBe('done')
    expect(t.requests).toHaveLength(2)
    const second = t.requests[1].messages
    expect(second.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(second[1].content).toEqual(ASSISTANT_TOOL) // thinking block and signature kept exactly
    const result = second[2].content[0] as { type: string; tool_use_id: string; content: string; is_error?: boolean }
    expect(result).toMatchObject({ type: 'tool_result', tool_use_id: 'tu_1' })
    expect(result.is_error).toBeUndefined()
    expect(JSON.parse(result.content).title).toBe('Ring dip day')
    expect(r.thread.wire).toHaveLength(4)
    expect(c.events.filter((e) => e.type === 'tool').map((e) => (e as { phase: string }).phase)).toEqual(['start', 'end'])
  })

  it('a failed tool goes back as is_error and the loop continues', async () => {
    const t = scriptedTransport([
      [toolCall('tu_1', 'swap_exercise', { moveId: 'nope', toMoveId: 'x', scope: 'today' }), stop('tool_use')],
      [delta('That swap is not available.'), stop('end_turn')],
    ])
    const { d } = deps(t)
    const r = await runTurn(d, emptyThread(), 'swap it', collect().emit)
    expect(r.status).toBe('done')
    const res = t.requests[1].messages[2].content[0] as { is_error?: boolean }
    expect(res.is_error).toBe(true)
  })

  it('a proposal shows up as a card, nothing is applied, and the model is told after the tap', async () => {
    const coach = fakeCoach()
    const t = scriptedTransport([
      [toolCall('tu_1', 'draft_session', { focus: 'upper', minutes: 25 }), stop('tool_use')],
      [delta('I made it 25 minutes. Tap Apply.'), stop('end_turn')],
    ])
    const { d } = deps(t, { coach })
    const c = collect()
    const r = await runTurn(d, emptyThread(), 'I have 25 minutes', c.emit)
    expect(c.items().map((i) => i.kind).filter((k) => k !== 'activity')).toEqual(['proposal', 'coach'])
    expect(r.proposals).toHaveLength(1)
    expect(coach.apply).not.toHaveBeenCalled()

    // The user taps Apply; the note opens the next user message.
    const next: Thread = { ...r.thread, notes: [noteFor('p_1', 'applied')] }
    const t2 = scriptedTransport([[delta('Good.'), stop('end_turn')]])
    await runTurn(deps(t2).d, next, 'thanks', collect().emit)
    const last = t2.requests[0].messages.at(-1)!
    expect(last.content[0]).toEqual({ type: 'text', text: '[Proposal p_1 applied]' })
    expect(last.content.at(-1)).toEqual({ type: 'text', text: 'thanks' })
  })

  it('stops after 4 model calls with "stuck" and keeps the thread unchanged', async () => {
    const again = [toolCall('tu', 'get_today', {}), stop('tool_use')]
    const t = scriptedTransport(Array.from({ length: MAX_ROUNDS }, () => again as never))
    const before = emptyThread()
    const r = await runTurn(deps(t).d, before, 'loop forever', collect().emit)
    expect(r.status).toBe('stuck')
    expect(t.requests).toHaveLength(MAX_ROUNDS)
    expect(r.thread).toBe(before)
  })

  it('a refusal shows nothing and is not remembered', async () => {
    const t = scriptedTransport([[delta('I will not.'), stop('refusal')]])
    const c = collect()
    const before = emptyThread()
    const r = await runTurn(deps(t).d, before, 'x', c.emit)
    expect(r.status).toBe('refusal')
    expect(c.items()).toEqual([])
    expect(r.thread).toBe(before)
  })

  it('max_tokens keeps the words and runs no tools', async () => {
    const coach = fakeCoach()
    const t = scriptedTransport([[delta('Today is half'), toolCall('tu', 'get_today', {}), { type: 'assistant', content: [{ type: 'text', text: 'Today is half' }, { type: 'tool_use', id: 'tu', name: 'get_today', input: {} }] }, stop('max_tokens')]])
    const r = await runTurn(deps(t, { coach }).d, emptyThread(), 'x', collect().emit)
    expect(r.status).toBe('max_tokens')
    expect(coach.today).not.toHaveBeenCalled()
    expect(r.thread.wire.at(-1)).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'Today is half' }] })
  })

  it('masks numbers nobody gave, after the reply finished', async () => {
    const t = scriptedTransport([[delta('Do 5 x 20 kg weighted dips.'), stop('end_turn')]])
    const c = collect()
    await runTurn(deps(t).d, emptyThread(), 'Give me a weighted dip workout', c.emit)
    expect(c.items()[0]).toMatchObject({ kind: 'coach', text: 'Do – weighted dips.', masked: true })
  })

  it('numbers from this turn\'s tool results are not masked, and engine sentences are marked for quoting', async () => {
    const t = scriptedTransport([
      [toolCall('tu', 'get_today', {}), stop('tool_use')],
      [delta('Week 2 of 4: pushing and legs; ring dips move up a rung today. It is 4 sets of 5-8 reps.'), stop('end_turn')],
    ])
    const c = collect()
    await runTurn(deps(t).d, emptyThread(), 'why?', c.emit)
    const item = c.items().find((i) => i.kind === 'coach') as Extract<ChatItem, { kind: 'coach' }>
    expect(item.masked).toBeUndefined()
    expect(item.quotes).toContain('Week 2 of 4: pushing and legs; ring dips move up a rung today.')
  })

  it('checks consent before every request, and nothing is sent without it', async () => {
    const t = scriptedTransport([])
    const r = await runTurn(deps(t, { assertConsent: async () => { throw consentError() } }).d, emptyThread(), 'x', collect().emit)
    expect(r.status).toBe('error')
    expect(r.error?.kind).toBe('consent')
    expect(t.requests).toHaveLength(0)
  })

  it('consent withdrawn between rounds stops the second request', async () => {
    let calls = 0
    const t = scriptedTransport([[toolCall('tu', 'get_today', {}), stop('tool_use')]])
    const r = await runTurn(deps(t, { assertConsent: async () => { if (++calls === 2) throw consentError() } }).d, emptyThread(), 'x', collect().emit)
    expect(r.error?.kind).toBe('consent')
    expect(t.requests).toHaveLength(1)
  })

  it('a transport failure keeps the partial reply and the old thread', async () => {
    const t = scriptedTransport([[delta('Partial'), stop('end_turn')]])
    // a stream that yields a delta then breaks
    const broken = { requests: t.requests, stream: () => (async function* () { yield delta('Partial'); throw new CoachError('stream', 'Lost', true) })() }
    const c = collect()
    const before = emptyThread()
    const r = await runTurn(deps(broken as never).d, before, 'x', c.emit)
    expect(r.status).toBe('error')
    expect(r.error?.retryable).toBe(true)
    expect(c.items()[0]).toMatchObject({ text: 'Partial' })
    expect(r.thread).toBe(before)
  })

  it('an abort ends quietly with the partial reply kept', async () => {
    const ac = new AbortController()
    const t = { requests: [], stream: () => (async function* () { yield delta('Half'); ac.abort(); throw Object.assign(new Error('x'), { name: 'AbortError' }) })() }
    const c = collect()
    const r = await runTurn(deps(t as never).d, emptyThread(), 'x', c.emit, ac.signal)
    expect(r.status).toBe('aborted')
    expect(c.items()[0]).toMatchObject({ text: 'Half' })
  })

  it('sends only the last 12 messages, starting on a plain user message', async () => {
    const wire = Array.from({ length: 30 }, (_, i) =>
      i % 2 === 0 ? { role: 'user' as const, content: [{ type: 'text', text: `u${i}` }] } : { role: 'assistant' as const, content: [{ type: 'text', text: `a${i}` }] })
    const t = scriptedTransport([[delta('ok'), stop('end_turn')]])
    await runTurn(deps(t).d, { ...emptyThread(), wire }, 'new', collect().emit)
    const sent = t.requests[0].messages
    expect(sent.length).toBeLessThanOrEqual(13)
    expect(sent[0].role).toBe('user')
    expect(sent.at(-1)!.content.at(-1)).toEqual({ type: 'text', text: 'new' })
  })
})

describe('turn loop: review fixes', () => {
  it('an empty model reply goes on the wire as a placeholder, so the next request is not refused', async () => {
    const t = scriptedTransport([
      [{ type: 'assistant', content: [] }, stop('end_turn')],
      [delta('Back again.'), stop('end_turn')],
    ])
    const { d } = deps(t)
    const first = await runTurn(d, emptyThread(), 'Hello', collect().emit)
    expect(first.status).toBe('done')
    for (const m of first.thread.wire) expect(m.content.length).toBeGreaterThan(0)
    const second = await runTurn(d, first.thread, 'Anyone there?', collect().emit)
    expect(second.status).toBe('done')
    for (const m of t.requests[1].messages) expect(m.content.length).toBeGreaterThan(0)
  })

  it('what Goosie saw lists only requests that left the phone', async () => {
    const t = scriptedTransport([new CoachError('offline', 'No connection.', true)])
    const { d, logged } = deps(t)
    const r = await runTurn(d, emptyThread(), 'Hello', collect().emit)
    expect(r.status).toBe('error')
    expect(logged).toHaveLength(0)
  })

  it('a number from the system snapshot is grounded, so it is not masked', async () => {
    const t = scriptedTransport([[delta('You have 45 min today.'), stop('end_turn')]])
    const { d } = deps(t, { system: async () => 'Today: session, 45 min.' })
    const c = collect()
    await runTurn(d, emptyThread(), 'How long is today?', c.emit)
    expect(c.items()).toEqual([{ kind: 'coach', id: 'id1', text: 'You have 45 min today.' }])
  })
})

describe('turn loop: chat events', () => {
  it('a finished tool leaves its done line as an activity row, after the words that called it', async () => {
    const t = scriptedTransport([
      [delta('Let me look.'), toolCall('tu_1', 'get_today', {}), stop('tool_use')],
      [delta('Four sets of ring dips.'), stop('end_turn')],
    ])
    const c = collect()
    await runTurn(deps(t).d, emptyThread(), 'What is today?', c.emit)
    const end = c.events.find((e) => e.type === 'tool' && e.phase === 'end') as Extract<TurnEvent, { type: 'tool' }>
    expect(end.done).toBeTruthy()
    expect(end.itemId).toBeTruthy()
    expect(c.items().map((i) => i.kind)).toEqual(['coach', 'activity', 'coach'])
    expect(c.items()[1]).toMatchObject({ kind: 'activity', label: end.done })
  })

  it('a tool that failed leaves no done line', async () => {
    const t = scriptedTransport([
      [toolCall('tu_1', 'swap_exercise', { moveId: 'nope', toMoveId: 'x', scope: 'today' }), stop('tool_use')],
      [delta('Not available.'), stop('end_turn')],
    ])
    const c = collect()
    await runTurn(deps(t).d, emptyThread(), 'swap it', c.emit)
    expect(c.items().some((i) => i.kind === 'activity')).toBe(false)
  })

  it('a saved memory comes out as a memory row; a plain turn makes none', async () => {
    const t = scriptedTransport([
      [toolCall('tu_1', 'remember', { op: 'save', text: 'Vegetarian on weekdays', kind: 'food' }), stop('tool_use')],
      [delta('Done.'), stop('end_turn')],
    ])
    const c = collect()
    // B's store over a real database: the remember tool writes through it
    const { repos } = await setup()
    await runTurn(deps(t, { memory: createMemoryStore(repos.memory) }).d, emptyThread(), "remember I'm vegetarian on weekdays", c.emit)
    const mem = c.events.find((e) => e.type === 'memory') as Extract<TurnEvent, { type: 'memory' }> | undefined
    expect(mem?.out.status).toBe('saved')
    expect(c.items().find((i) => i.kind === 'memory')).toMatchObject({ status: 'saved', text: 'Vegetarian on weekdays' })

    const plain = collect()
    await runTurn(deps(scriptedTransport([[delta('Rest is fine.'), stop('end_turn')]])).d, emptyThread(), 'Can I rest?', plain.emit)
    expect(plain.items().some((i) => i.kind === 'memory')).toBe(false)
  })

  it('the usage of a reply goes to the log entry of its request, after the entry was written', async () => {
    const t = scriptedTransport([[delta('Hi.'), { type: 'usage', inputTokens: 9412, outputTokens: 312 }, stop('end_turn')]])
    const order: string[] = []
    const logs: { body: string; at?: number }[] = []
    const usage: { at: number; inputTokens: number; outputTokens: number }[] = []
    const { d } = deps(t, {
      now: () => 5_000,
      log: async (body, at) => { order.push('log'); logs.push({ body, at }) },
      logUsage: async (at, u) => { order.push('usage'); usage.push({ at, ...u }) },
    })
    const c = collect()
    await runTurn(d, emptyThread(), 'Hello', c.emit)
    expect(order).toEqual(['log', 'usage'])
    expect(usage).toEqual([{ at: logs[0].at, inputTokens: 9412, outputTokens: 312 }])
    expect(c.events.filter((e) => e.type === 'usage')).toEqual([{ type: 'usage', usage: { inputTokens: 9412, outputTokens: 312 } }])
  })

  it('each round of a turn logs its own usage under its own request', async () => {
    const t = scriptedTransport([
      [toolCall('tu', 'get_today', {}), { type: 'usage', inputTokens: 100, outputTokens: 10 }, stop('tool_use')],
      [delta('ok'), { type: 'usage', inputTokens: 200, outputTokens: 20 }, stop('end_turn')],
    ])
    let clock = 1000
    const usage: [number, number][] = []
    const ats: number[] = []
    const { d } = deps(t, {
      now: () => (clock += 10),
      log: async (_b, at) => { ats.push(at!) },
      logUsage: async (at, u) => { usage.push([at, u.inputTokens]) },
    })
    await runTurn(d, emptyThread(), 'x', collect().emit)
    expect(ats).toHaveLength(2)
    expect(usage).toEqual([[ats[0], 100], [ats[1], 200]])
  })

  it('a request that never left the phone has no usage to log', async () => {
    const calls: number[] = []
    const { d } = deps(scriptedTransport([new CoachError('offline', 'No connection.', true)]), { logUsage: async (at) => { calls.push(at) } })
    await runTurn(d, emptyThread(), 'x', collect().emit)
    expect(calls).toEqual([])
  })

  it('a failing log or usage write never breaks the turn', async () => {
    const t = scriptedTransport([[delta('Hi.'), { type: 'usage', inputTokens: 1, outputTokens: 1 }, stop('end_turn')]])
    const { d } = deps(t, { log: async () => { throw new Error('disk') }, logUsage: async () => { throw new Error('disk') } })
    const r = await runTurn(d, emptyThread(), 'x', collect().emit)
    expect(r.status).toBe('done')
  })

  it('a Choices line becomes chips and is not part of the words or of the masking', async () => {
    const t = scriptedTransport([[delta('How long have you got?\nChoices: Gym, 45 min | Gym, 60 min | Home'), stop('end_turn')]])
    const c = collect()
    await runTurn(deps(t).d, emptyThread(), 'I am working out today', c.emit)
    expect(c.items()[0]).toEqual({ kind: 'coach', id: 'id1', text: 'How long have you got?', choices: ['Gym, 45 min', 'Gym, 60 min', 'Home'] })
    // the chip's own numbers did not count as a masked number in the reply
    expect((c.items()[0] as { masked?: boolean }).masked).toBeUndefined()
  })

  it('a chip with a load nobody gave is dropped, the others stay', async () => {
    const t = scriptedTransport([[delta('Pick one.\nChoices: Squat 140 kg | Home'), stop('end_turn')]])
    const c = collect()
    await runTurn(deps(t).d, emptyThread(), 'hi', c.emit)
    expect((c.items()[0] as { choices?: string[] }).choices).toEqual(['Home'])
  })

  it('a chip with a load the person typed is kept', async () => {
    const t = scriptedTransport([[delta('Which?\nChoices: 140 kg | Lighter'), stop('end_turn')]])
    const c = collect()
    await runTurn(deps(t).d, emptyThread(), '5 x 5 at 140 kg on squat', c.emit)
    expect((c.items()[0] as { choices?: string[] }).choices).toEqual(['140 kg', 'Lighter'])
  })
})

describe('userTextsOf', () => {
  const text = (role: 'user' | 'assistant', t: string) => ({ role, content: [{ type: 'text', text: t }] })
  it('is the person\'s own words only: not the assistant, tool results, or the notes the app adds', () => {
    const messages = [
      { role: 'user' as const, content: [{ type: 'text', text: '[Proposal p_1 applied]' }, { type: 'text', text: '5 x 5 at 100' }] },
      text('assistant', 'Use 90 kg.'),
      { role: 'user' as const, content: [{ type: 'tool_result', tool_use_id: 't', content: '{"sets":4}' }] },
      text('user', 'and 12 reps'),
    ]
    expect(userTextsOf(messages)).toEqual(['5 x 5 at 100', 'and 12 reps'])
  })
})

describe('tapped chips', () => {
  const chipThread = (): Thread => ({
    ...emptyThread(),
    wire: [
      { role: 'user', content: [{ type: 'text', text: 'Remember that I train at 6' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Noted.' }] },
    ],
  })

  it('a chip is flagged on the phone but the request carries role and content only', async () => {
    const t = scriptedTransport([[delta('Ok.'), stop('end_turn')]])
    const { d, logged } = deps(t)
    const r = await runTurn(d, emptyThread(), '3 sets of 8', collect().emit, undefined, { fromChip: true })
    expect(t.requests[0]!.messages[0]).toEqual({ role: 'user', content: [{ type: 'text', text: '3 sets of 8' }] })
    expect(logged[0]).not.toContain('fromChip')
    expect(r.thread.wire[0]).toMatchObject({ role: 'user', fromChip: true })
    // the next turn's history keeps the flag on the phone and still does not send it
    const t2 = scriptedTransport([[delta('Ok.'), stop('end_turn')]])
    await runTurn(deps(t2).d, r.thread, 'and then?', collect().emit)
    expect(JSON.stringify(t2.requests[0])).not.toContain('fromChip')
  })

  it('a tapped chip grounds no number: "140 for 5" is not the person\'s own', async () => {
    const draft = { focus: 'upper', minutes: 45, moves: [{ moveId: 'bench-press', role: 'main', sets: 5, load: 140 }] }
    const script = () => scriptedTransport([[toolCall('tu_1', 'draft_session', draft), stop('tool_use')], [delta('Done.'), stop('end_turn')]])
    const tapped = script()
    await runTurn(deps(tapped).d, emptyThread(), '140 for 5', collect().emit, undefined, { fromChip: true })
    const res = JSON.parse((tapped.requests[1]!.messages[2]!.content[0] as { content: string }).content)
    expect(res.rejected).toBe('Use only numbers the person typed.')
    const typed = script()
    await runTurn(deps(typed).d, emptyThread(), '140 for 5', collect().emit)
    expect(JSON.parse((typed.requests[1]!.messages[2]!.content[0] as { content: string }).content).rejected).toBeUndefined()
  })

  it('a tapped chip is never an explicit "remember", even after a typed one', async () => {
    const save = [toolCall('tu_1', 'remember', { op: 'save', text: 'Trains at 6 am' }), stop('tool_use')]
    const memory = createMemoryStore(null as never)
    let added = 0
    memory.current = async () => []
    memory.add = async (draft) => { added++; return { id: 'm1', ...draft, source: 'said', createdAt: 1, updatedAt: 1 } as never }
    const t = scriptedTransport([save, [delta('Done.'), stop('end_turn')]])
    const c = collect()
    await runTurn(deps(t, { memory }).d, chipThread(), 'Yes, remember that', c.emit, undefined, { fromChip: true })
    expect(added).toBe(0)
    expect(c.events.find((e) => e.type === 'memory')).toMatchObject({ out: { status: 'suggested' } })
    const typed = scriptedTransport([save, [delta('Done.'), stop('end_turn')]])
    await runTurn(deps(typed, { memory }).d, chipThread(), 'Yes, remember that', collect().emit)
    expect(added).toBe(1)
  })

  it('a chip holding a number the person never typed is dropped from the reply', async () => {
    const t = scriptedTransport([[delta('How many?\nChoices: 140 for 5 | 8 reps | Lighter'), stop('end_turn')]])
    const c = collect()
    await runTurn(deps(t).d, emptyThread(), 'bench 8 reps please', c.emit)
    expect((c.items()[0] as { choices?: string[] }).choices).toEqual(['8 reps', 'Lighter'])
  })

  it('userTextsOf skips a chip message', () => {
    const messages = [
      { role: 'user' as const, content: [{ type: 'text', text: 'bench 100' }] },
      { role: 'user' as const, content: [{ type: 'text', text: '140 for 5' }], fromChip: true },
    ]
    expect(userTextsOf(messages)).toEqual(['bench 100'])
  })
})

describe('request size (S4)', () => {
  const turn = (i: number, size: number): Thread['wire'] => [
    { role: 'user', content: [{ type: 'text', text: `q${i} ${'ü'.repeat(size)}` }] },
    { role: 'assistant', content: [{ type: 'text', text: `a${i}` }] },
  ]

  it('drops the oldest whole turns until the body is under 90,000 bytes, and keeps the new message', async () => {
    const wire = [...turn(1, 20_000), ...turn(2, 20_000), ...turn(3, 20_000), ...turn(4, 20_000)]
    const t = scriptedTransport([[delta('Ok.'), stop('end_turn')]])
    const r = await runTurn(deps(t).d, { ...emptyThread(), wire }, 'latest question', collect().emit)
    const sent = t.requests[0]!
    expect(byteLength(JSON.stringify(sent))).toBeLessThanOrEqual(REQUEST_BODY_MAX)
    expect(sent.messages[0]!.role).toBe('user')
    expect(JSON.stringify(sent.messages[0])).toMatch(/q[234] /)
    expect(sent.messages.length % 2).toBe(1) // whole turns plus the new user message
    expect(sent.messages[sent.messages.length - 1]).toEqual({ role: 'user', content: [{ type: 'text', text: 'latest question' }] })
    expect(JSON.stringify(sent.messages)).not.toContain('q1 ')
    expect(r.status).toBe('done')
  })

  it('a small thread is sent whole', async () => {
    const t = scriptedTransport([[delta('Ok.'), stop('end_turn')]])
    await runTurn(deps(t).d, { ...emptyThread(), wire: [...turn(1, 10), ...turn(2, 10)] }, 'hi', collect().emit)
    expect(t.requests[0]!.messages).toHaveLength(5)
  })

  it('what is dropped from the window no longer grounds a number', async () => {
    const wire: Thread['wire'] = [
      { role: 'user', content: [{ type: 'text', text: `bench 140 ${'ü'.repeat(100_000)}` }] },
      { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
    ]
    const draft = { focus: 'upper', minutes: 45, moves: [{ moveId: 'bench-press', role: 'main', load: 140 }] }
    const t = scriptedTransport([[toolCall('tu_1', 'draft_session', draft), stop('tool_use')], [delta('Done.'), stop('end_turn')]])
    await runTurn(deps(t).d, { ...emptyThread(), wire }, 'something else', collect().emit)
    expect(JSON.parse((t.requests[1]!.messages.at(-1)!.content[0] as { content: string }).content).rejected).toBe('Use only numbers the person typed.')
  })
})
