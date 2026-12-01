// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The rows the chat screen shows, built from the turn loop's events. Pure, so the screen only renders them.
import type { ChangeProposal } from '../coach/m2'
import type { MemoryOut } from '../goosie/contracts'
import type { ChatItem } from './types'
import type { TurnEvent } from './turn'

type MemoryItem = Extract<ChatItem, { kind: 'memory' }>
type CoachItem = Extract<ChatItem, { kind: 'coach' }>

/**
 * The row a `memory` event makes: a saved one shows "Remembered", an inferred one a Keep card, a list read the "See and
 * edit all" link to What Goosie knows, which stays below the reply that follows it.
 */
export function memoryItem(id: string, out: MemoryOut): MemoryItem {
  if (out.status === 'saved') return { kind: 'memory', id, out, status: 'saved', memoryId: out.memory.id, text: out.memory.text }
  if (out.status === 'suggested') return { kind: 'memory', id, out, status: 'open', text: out.draft.text }
  return { kind: 'memory', id, out, status: 'kept' }
}

function isListLink(i: ChatItem | undefined): boolean {
  return i?.kind === 'memory' && i.out.status === 'listed'
}

export function applyTurnEvent(items: ChatItem[], ev: TurnEvent): ChatItem[] {
  switch (ev.type) {
    case 'round': {
      // the reply to a list read goes above its "See and edit all" link
      const row: CoachItem = { kind: 'coach', id: ev.itemId, text: '' }
      let at = items.length
      while (at > 0 && isListLink(items[at - 1])) at--
      return [...items.slice(0, at), row, ...items.slice(at)]
    }
    case 'text':
      return items.map((i) => (i.kind === 'coach' && i.id === ev.itemId ? { ...i, text: i.text + ev.delta } : i))
    case 'final':
      // A round that said nothing (it only called tools) leaves no empty row behind.
      if (ev.text.trim() === '') return items.filter((i) => !(i.kind === 'coach' && i.id === ev.itemId))
      return items.map((i) => (i.kind === 'coach' && i.id === ev.itemId
        ? { ...i, text: ev.text, ...(ev.masked ? { masked: true } : {}), ...(ev.quotes.length ? { quotes: ev.quotes } : {}), ...(ev.choices?.length ? { choices: ev.choices } : {}) }
        : i))
    case 'proposal':
      return [...items, { kind: 'proposal', id: ev.itemId, proposal: ev.proposal, status: 'open' }]
    case 'memory': {
      // one link per turn is enough
      if (ev.out.status === 'listed' && items.some((i, k) => isListLink(i) && !items.slice(k + 1).some((j) => j.kind === 'user'))) return items
      return [...items, memoryItem(ev.itemId, ev.out)]
    }
    case 'tool':
      // While a tool runs the screen shows its pulsing label; when it ends, its done line stays in the thread.
      if (ev.phase === 'end' && ev.done) return [...items, { kind: 'activity', id: ev.itemId ?? `act${items.length}`, label: ev.done }]
      return items
    default:
      return items
  }
}

/** "READ 1 MEMORY" / "READ 3 MEMORIES": the line a turn opens with when memories went into the prompt. */
export function memoriesLine(n: number): string {
  return n === 1 ? 'READ 1 MEMORY' : `READ ${n} MEMORIES`
}

/**
 * Drop everything after the user's message at `userItemId`: the partial reply of a failed attempt, before a retry. A memory
 * row that was already stored ("Remembered · Undo", a kept card) stays: the memory is in the store whatever the retry does.
 */
export function dropAfter(items: ChatItem[], userItemId: string): ChatItem[] {
  const i = items.findIndex((x) => x.kind === 'user' && x.id === userItemId)
  if (i === -1) return items
  return [...items.slice(0, i + 1), ...items.slice(i + 1).filter((x) => x.kind === 'memory' && (x.status === 'saved' || x.status === 'kept'))]
}

export function setProposalStatus(items: ChatItem[], proposalId: string, status: 'open' | 'applied' | 'declined'): ChatItem[] {
  return items.map((i) => (i.kind === 'proposal' && i.proposal.id === proposalId ? { ...i, status } : i))
}

export function replaceProposal(items: ChatItem[], oldId: string, fresh: ChangeProposal): ChatItem[] {
  return items.map((i) => (i.kind === 'proposal' && i.proposal.id === oldId ? { ...i, proposal: fresh, status: 'open' as const } : i))
}

export function patchMemory(items: ChatItem[], itemId: string, patch: Partial<Pick<MemoryItem, 'status' | 'memoryId' | 'text'>>): ChatItem[] {
  return items.map((i) => (i.kind === 'memory' && i.id === itemId ? { ...i, ...patch } : i))
}

export function findMemory(items: ChatItem[], itemId: string): MemoryItem | undefined {
  return items.find((i): i is MemoryItem => i.kind === 'memory' && i.id === itemId)
}

/** The chips under the newest reply: only while that reply is the last row (a "See and edit all" link aside) and nothing is running. */
export function activeChoices(items: ChatItem[], busy: boolean): string[] {
  if (busy) return []
  let at = items.length - 1
  while (at >= 0 && isListLink(items[at])) at--
  const last = items[at] as ChatItem | undefined
  return last && last.kind === 'coach' ? ((last as CoachItem).choices ?? []) : []
}

/** What a memory row says in small caps and in its sentence, for the card. */
export function memoryCardView(item: MemoryItem): { label: string; text: string; sub?: string } {
  const text = item.text ?? (item.out.status === 'saved' ? item.out.memory.text : item.out.status === 'suggested' ? item.out.draft.text : '')
  const ends = item.out.status === 'saved' ? item.out.memory.endsOn : item.out.status === 'suggested' ? item.out.draft.endsOn : undefined
  const label = item.status === 'kept' || item.status === 'saved' ? 'REMEMBERED' : item.status === 'open' ? 'REMEMBER' : 'NOT KEPT'
  return { label, text, ...(ends ? { sub: endsLabel(ends) } : {}) }
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Ends Sun 29 Nov" from a local YYYY-MM-DD; the raw string when it is not one. */
export function endsLabel(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return `Ends ${day}`
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return `Ends ${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}
