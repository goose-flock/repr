// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The turn loop. One user message becomes at most 4 model calls: stream a call, collect its
// tool calls, run them against the local coach, send the results back, repeat until the model answers in text.
// Nothing here knows about React; the screen listens to the events.
import { deviceUtcOffset } from '../coach'
import type { ChangeProposal, CoachM2 } from '../coach/m2'
import type { GoosieMode, MemoryOut, MemoryStore, TokenUsage } from '../goosie/contracts'
import { maskChoices, parseChoices } from './choices'
import { CoachError, COACH_COPY } from './errors'
import { maskUngrounded } from './mask'
import { engineSentences } from './quote'
import { NO_REPLY_TEXT, isTurnStart, lastMessages, trimThread } from './thread'
import { MAX_PROPOSALS_PER_MESSAGE, byteLength, runTool, toolDefs, toolLabel, type ToolContext } from './tools'
import { isAbort, type CoachTransport } from './transport'
import type { ContentBlock, StopReason, Thread, ToolDef, TurnRequest, WireMessage } from './types'

export const MAX_ROUNDS = 4
export const HISTORY_MESSAGES = 12
export const MAX_REPLY_TOKENS = 1024
/** The route refuses a body over 96 KB (REPR_COACH_LIMITS.bodyBytes); the phone stays under 90,000 bytes. */
export const REQUEST_BODY_MAX = 90_000

export interface TurnDeps {
  transport: CoachTransport
  coach: CoachM2
  /** The system prompt, built fresh for each user message from the snapshot. */
  system(): Promise<string>
  /** Throws CoachError('consent') when consent is missing or withdrawn. Checked before every request. */
  assertConsent(): Promise<void>
  /**
   * Called with the exact request body once it has left the phone ("What Goosie saw"). `at` is the time of this request;
   * the token counts of its reply come back through `logUsage` with the same `at`, so write the entry with it.
   */
  log(body: string, at?: number): Promise<void>
  newId(): string
  tools?: ToolDef[]
  memory: MemoryStore
  mode?: GoosieMode
  units?: 'kg' | 'lb'
  /** The token counts of the reply to the request logged at `at`. Called after `log` has finished. */
  logUsage?(at: number, u: TokenUsage): Promise<void>
  /** The clock; tests pass their own. */
  now?(): number
}

export type TurnEvent =
  | { type: 'round'; itemId: string }
  | { type: 'text'; itemId: string; delta: string }
  /** The reply of one round is complete (or cut off): its text with ungrounded numbers masked. */
  | { type: 'final'; itemId: string; text: string; masked: boolean; quotes: string[]; /** reply chips from a `Choices:` line, never with an ungrounded load */ choices?: string[] }
  /** `done` is the finished line ("READ YOUR PLAN") and `itemId` the id of its row; both come with phase 'end'. */
  | { type: 'tool'; name: string; label: string; phase: 'start' | 'end'; done?: string; itemId?: string }
  | { type: 'memory'; itemId: string; out: MemoryOut }
  | { type: 'usage'; usage: TokenUsage }
  | { type: 'proposal'; itemId: string; proposal: ChangeProposal }

export type TurnStatus = 'done' | 'max_tokens' | 'refusal' | 'stuck' | 'aborted' | 'error'

export interface TurnResult {
  status: TurnStatus
  /** The thread to keep. Only 'done' and 'max_tokens' add this turn to it; for the rest it is the one passed in. */
  thread: Thread
  proposals: ChangeProposal[]
  error?: CoachError
}

export function noteFor(proposalId: string, status: 'applied' | 'declined'): string {
  return `[Proposal ${proposalId} ${status}]`
}

function userMessage(notes: string[], text: string, fromChip?: boolean): WireMessage {
  return { role: 'user', content: [...notes.map((t) => ({ type: 'text', text: t })), { type: 'text', text }], ...(fromChip ? { fromChip: true } : {}) }
}

/** The messages as the route takes them: role and content only, the phone-side flags left off. */
export function wireOf(messages: WireMessage[]): WireMessage[] {
  return messages.map((m) => ({ role: m.role, content: m.content }))
}

/**
 * Drops the oldest turns, whole turns only so the window still starts at a turn, until the request body is under
 * REQUEST_BODY_MAX bytes. The turn in progress (from `current` on) always stays. Returns the new index of `current`.
 */
export function dropOldTurns(messages: WireMessage[], current: number, body: (messages: WireMessage[]) => string): number {
  while (current > 0 && byteLength(body(messages)) > REQUEST_BODY_MAX) {
    const next = messages.findIndex((m, i) => i > 0 && isTurnStart(m))
    if (next === -1 || next > current) break
    messages.splice(0, next)
    current -= next
  }
  return current
}

/** A line the app wrote into the person's turn ("[Proposal p_1 applied]"); it is not the person's own words. */
const isNote = (t: string): boolean => /^\[[\s\S]*\]$/.test(t.trim())

/**
 * The person's own words in the window sent to the model: text blocks of user messages, never tool
 * results, the system prompt, the assistant, or the notes the app adds. The tools check typed numbers against these.
 */
export function userTextsOf(messages: WireMessage[]): string[] {
  const out: string[] = []
  for (const m of messages) {
    if (m.role !== 'user') continue
    if (m.fromChip) continue // a tapped chip is not typed: it grounds nothing
    for (const b of m.content) if (b.type === 'text' && typeof b.text === 'string' && !isNote(b.text)) out.push(b.text)
  }
  return out
}

/** The assistant turn as the server sent it; built from the streamed pieces when the server sent none. */
function assistantContent(sent: ContentBlock[] | null, text: string, calls: { id: string; name: string; input: unknown }[]): ContentBlock[] {
  if (sent && sent.length) return sent
  const out: ContentBlock[] = []
  if (text) out.push({ type: 'text', text })
  for (const c of calls) out.push({ type: 'tool_use', id: c.id, name: c.name, input: c.input })
  return out
}

export async function runTurn(
  deps: TurnDeps,
  thread: Thread,
  userText: string,
  emit: (e: TurnEvent) => void,
  signal?: AbortSignal,
  opts: { fromChip?: boolean } = {},
): Promise<TurnResult> {
  const tools = deps.tools ?? toolDefs()
  const clock = deps.now ?? Date.now
  const messages: WireMessage[] = [...lastMessages(thread.wire, HISTORY_MESSAGES), userMessage(thread.notes, userText, opts.fromChip)]
  let currentTurn = messages.length - 1
  const startedAt = clock()
  const ctx: ToolContext = {
    coach: deps.coach,
    proposals: [],
    memory: deps.memory,
    userTexts: userTextsOf(messages),
    latestFromChip: !!opts.fromChip,
    memoryCards: 0,
    now: startedAt,
    today: new Date(startedAt + deviceUtcOffset(startedAt) * 60_000).toISOString().slice(0, 10),
    mode: deps.mode ?? 'chat',
    units: deps.units ?? 'kg',
  }
  const grounded: string[] = [userText, ...thread.notes]
  const toolResults: string[] = []
  const rounds: { itemId: string; text: string }[] = []
  let status: TurnStatus = 'done'
  let error: CoachError | undefined
  let committed = false

  const finish = (): TurnResult => {
    const quotes = engineSentences(toolResults)
    for (const r of rounds) {
      // the Choices line is not part of the words: it is cut first, and its chips are checked on their own
      const parsed = parseChoices(r.text)
      const m = maskUngrounded(parsed.text, grounded)
      const choices = maskChoices(parsed.choices, ctx.userTexts)
      emit({ type: 'final', itemId: r.itemId, text: m.text, masked: m.masked > 0, quotes, ...(choices.length ? { choices } : {}) })
    }
    const next = committed ? trimThread({ ...thread, wire: messages, notes: [] }) : thread
    return { status, thread: next, proposals: ctx.proposals, ...(error ? { error } : {}) }
  }

  try {
    const system = await deps.system()
    // numbers the app itself put in the snapshot (today's minutes, the week) are as grounded as the user's own
    grounded.push(system)
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      await deps.assertConsent()
      const body = (m: WireMessage[]): string => JSON.stringify({ v: 1, system, tools, messages: wireOf(m), maxTokens: MAX_REPLY_TOKENS })
      currentTurn = dropOldTurns(messages, currentTurn, body)
      ctx.userTexts = userTextsOf(messages) // what the model is sent is what grounds a number
      const req: TurnRequest = { v: 1, system, tools, messages: wireOf(messages), maxTokens: MAX_REPLY_TOKENS }

      const itemId = deps.newId()
      const cur = { itemId, text: '' }
      rounds.push(cur)
      emit({ type: 'round', itemId })

      let stop: StopReason | null = null
      let sent: ContentBlock[] | null = null
      let usage: TokenUsage | null = null
      let at = 0
      const calls: { id: string; name: string; input: unknown }[] = []
      // "What Goosie saw" lists what left the phone: log once the server has answered (or the first event arrived), never
      // for a request that failed before it was sent (signed out, offline)
      let logged: Promise<void> | undefined
      const markSent = (): void => {
        if (logged) return
        at = clock()
        logged = deps.log(JSON.stringify(req), at).catch(() => undefined)
      }
      try {
        for await (const ev of deps.transport.stream(req, signal, markSent)) {
          markSent()
          if (ev.type === 'delta') {
            cur.text += ev.text
            emit({ type: 'text', itemId, delta: ev.text })
          } else if (ev.type === 'toolCall') calls.push({ id: ev.id, name: ev.name, input: ev.input })
          else if (ev.type === 'assistant') sent = ev.content
          else if (ev.type === 'stop') stop = ev.stop
          else if (ev.type === 'usage') {
            usage = { inputTokens: ev.inputTokens, outputTokens: ev.outputTokens }
            emit({ type: 'usage', usage })
          }
        }
      } finally {
        await logged
        // the counts go on the entry only after the entry exists, so the two file writes never race
        if (usage && logged && deps.logUsage) await deps.logUsage(at, usage).catch(() => undefined)
      }

      if (stop === 'refusal') {
        cur.text = ''
        status = 'refusal'
        return finish()
      }
      if (stop === 'tool_error') throw new CoachError('stream', COACH_COPY.stream, true)

      // an empty assistant message is refused by the server for every later request, so a reply with neither words nor a
      // tool call goes on the wire as a placeholder: the thread keeps alternating and stays usable
      const nonEmpty = (c: ContentBlock[]): ContentBlock[] => (c.length ? c : [{ type: 'text', text: NO_REPLY_TEXT }])
      let content = nonEmpty(assistantContent(sent, cur.text, calls))

      if (stop === 'max_tokens') {
        // No tools run from a cut-off call: keep the words, drop any half-made tool call.
        content = nonEmpty(content.filter((b) => b.type !== 'tool_use'))
        messages.push({ role: 'assistant', content })
        status = 'max_tokens'
        committed = true
        return finish()
      }

      messages.push({ role: 'assistant', content })
      const uses = content.filter((b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use')
      if (stop !== 'tool_use' || uses.length === 0) {
        committed = true
        return finish()
      }
      if (round === MAX_ROUNDS) {
        status = 'stuck'
        return finish()
      }

      const results: ContentBlock[] = []
      for (const use of uses) {
        const label = toolLabel(use.name)
        emit({ type: 'tool', name: use.name, label, phase: 'start' })
        const out = await runTool(ctx, use.name, use.input)
        emit({ type: 'tool', name: use.name, label, phase: 'end', ...(out.done ? { done: out.done, itemId: deps.newId() } : {}) })
        grounded.push(out.content)
        toolResults.push(out.content)
        if (out.proposal) emit({ type: 'proposal', itemId: deps.newId(), proposal: out.proposal })
        if (out.memory) emit({ type: 'memory', itemId: deps.newId(), out: out.memory })
        results.push({ type: 'tool_result', tool_use_id: use.id, content: out.content, ...(out.isError ? { is_error: true } : {}) })
      }
      messages.push({ role: 'user', content: results })
    }
  } catch (e) {
    if (isAbort(e) || signal?.aborted) status = 'aborted'
    else {
      status = 'error'
      error = e instanceof CoachError ? e : new CoachError('stream', COACH_COPY.stream, true)
    }
  }
  return finish()
}

export { MAX_PROPOSALS_PER_MESSAGE }
