// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Wire types of the Goosie chat. The phone and the goose-agents route
// POST /repr/coach/turn agree on these and on nothing else.
import type { ChangeProposal } from '../coach/m2'
import type { MemoryOut } from '../goosie/contracts'

/** One block of a message. Assistant blocks (text, tool_use, thinking) are echoed back exactly as the server sent them. */
export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: string; [k: string]: unknown }

export interface WireMessage {
  role: 'user' | 'assistant'
  content: ContentBlock[]
  /**
   * Phone only, never sent (the route allows only role and content; `wireOf` strips it): a user message that came from a
   * tapped chip, not from typing. Its numbers and words do not count as the person's own.
   */
  fromChip?: boolean
}

export interface ToolDef {
  name: string
  description: string
  input_schema: Record<string, unknown>
}

export interface TurnRequest {
  v: 1
  system: string
  tools: ToolDef[]
  messages: WireMessage[]
  maxTokens?: number
}

export type StopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'tool_error'

export type StreamEvent =
  | { type: 'meta'; v: number; model?: string; provider?: string }
  | { type: 'delta'; text: string }
  | { type: 'toolCall'; id: string; name: string; input: unknown }
  | { type: 'assistant'; content: ContentBlock[] }
  | { type: 'stop'; stop: StopReason }
  | { type: 'usage'; inputTokens: number; outputTokens: number }
  | { type: 'error'; code: string; message: string; retryable: boolean }
  | { type: 'done' }

/** What the chat screen shows. No bubbles: these are rows. */
export type ChatItem =
  | { kind: 'user'; id: string; text: string; /** sent by tapping a chip: not typed */ fromChip?: true }
  | { kind: 'coach'; id: string; text: string; masked?: boolean; /** engine sentences this reply may quote */ quotes?: string[]; choices?: string[] }
  | { kind: 'proposal'; id: string; proposal: ChangeProposal; status: 'open' | 'applied' | 'declined' }
  | { kind: 'activity'; id: string; label: string }
  | { kind: 'memory'; id: string; out: MemoryOut; status: 'saved' | 'undone' | 'open' | 'kept' | 'dismissed'; memoryId?: string; text?: string }

/** v2: the wire holds only the twelve-tool conversation. A saved v1 thread keeps its rows but loses its wire. */
export interface Thread {
  v: 1 | 2
  /** Messages as sent to the model, last 50. Always starts on a plain user message. */
  wire: WireMessage[]
  items: ChatItem[]
  /** "[Proposal p_1 applied]" lines owed to the model: they open the next user message. */
  notes: string[]
}

export const MAX_WIRE = 50
/** Rows kept in the saved thread. Activity lines and cards share the room with the words, so a turn takes more rows than in the first version. */
export const MAX_ITEMS = 120
