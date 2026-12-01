// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The chat thread lives on the phone only, in one file: the last 50 messages as sent to the
// model, plus what the screen shows. "New chat" and "Delete chat history" remove it.
//
// Thread v2: a thread saved before the twelve-tool chat keeps the rows on screen but drops its wire. Its old tool_use
// blocks name tools that no longer exist, and the route refuses a request whose messages name a tool it was not given.
import { readJson, type TextFile } from './files'
import { MAX_ITEMS, MAX_WIRE, type ChatItem, type Thread, type WireMessage } from './types'

/** What goes on the wire for a model reply that had no words and no tool call: the server refuses empty assistant content. */
export const NO_REPLY_TEXT = '(no reply)'

export function emptyThread(): Thread {
  return { v: 2, wire: [], items: [], notes: [] }
}

/** A user message that starts a turn: plain text, no tool results. Only these may open the history sent to the model. */
export function isTurnStart(m: WireMessage): boolean {
  return m.role === 'user' && !m.content.some((b) => b.type === 'tool_result')
}

/**
 * The last `n` messages, cut so the first one is a plain user message: a tool_result must answer a tool_use in the
 * message before it, so a window may never begin in the middle of a tool exchange.
 */
export function lastMessages(wire: WireMessage[], n: number): WireMessage[] {
  const tail = wire.slice(-n)
  const i = tail.findIndex(isTurnStart)
  return i === -1 ? [] : tail.slice(i)
}

export function trimThread(t: Thread): Thread {
  return {
    ...t,
    v: 2,
    wire: lastMessages(t.wire, MAX_WIRE),
    items: t.items.slice(-MAX_ITEMS),
    notes: t.notes.slice(-8),
  }
}

function validItem(i: unknown): i is ChatItem {
  if (!i || typeof i !== 'object') return false
  const k = (i as { kind?: unknown }).kind
  return (k === 'user' || k === 'coach' || k === 'proposal' || k === 'activity' || k === 'memory') && typeof (i as { id?: unknown }).id === 'string'
}

export async function loadThread(file: TextFile): Promise<Thread> {
  const raw = await readJson<Partial<Thread> | null>(file, null)
  if (!raw || (raw.v !== 1 && raw.v !== 2) || !Array.isArray(raw.wire) || !Array.isArray(raw.items)) return emptyThread()
  const items = raw.items.filter(validItem)
  // v1: the rows stay, the conversation the model saw does not
  if (raw.v === 1) return trimThread({ v: 2, wire: [], items, notes: [] })
  return trimThread({
    v: 2,
    wire: raw.wire
      .filter((m): m is WireMessage => !!m && (m.role === 'user' || m.role === 'assistant') && Array.isArray(m.content))
      // an empty assistant turn would be refused by the server in every later request
      .map((m) => (m.role === 'assistant' && m.content.length === 0 ? { ...m, content: [{ type: 'text' as const, text: NO_REPLY_TEXT }] } : m)),
    items,
    notes: Array.isArray(raw.notes) ? raw.notes.filter((n): n is string => typeof n === 'string') : [],
  })
}

export async function saveThread(file: TextFile, t: Thread): Promise<void> {
  await file.write(JSON.stringify(trimThread(t)))
}

export async function deleteThread(file: TextFile): Promise<void> {
  await file.remove()
}
