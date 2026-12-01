// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Server-sent events of POST /repr/coach/turn: `data: {json}` frames, a blank line between
// them, `data: [DONE]` last. Pure: feed it text chunks as they arrive, get events back. A frame may be split across
// chunks at any byte, and lines may end in \n or \r\n.
import type { ContentBlock, StopReason, StreamEvent } from './types'

const STOPS: readonly string[] = ['end_turn', 'tool_use', 'max_tokens', 'refusal', 'tool_error']

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** One decoded `data:` payload to zero or more events. Unknown keys are ignored (the server may add fields). */
export function decodeFrame(data: string): StreamEvent[] {
  const trimmed = data.trim()
  if (trimmed === '[DONE]') return [{ type: 'done' }]
  let j: unknown
  try {
    j = JSON.parse(trimmed)
  } catch {
    return [{ type: 'error', code: 'BAD_EVENT', message: 'The coach sent something this app could not read.', retryable: false }]
  }
  if (!isObj(j)) return []
  const out: StreamEvent[] = []
  if (isObj(j.meta)) {
    out.push({ type: 'meta', v: Number(j.meta.v ?? 1), model: asStr(j.meta.model), provider: asStr(j.meta.provider) })
  }
  if (typeof j.delta === 'string') out.push({ type: 'delta', text: j.delta })
  if (isObj(j.toolCall) && typeof j.toolCall.id === 'string' && typeof j.toolCall.name === 'string') {
    out.push({ type: 'toolCall', id: j.toolCall.id, name: j.toolCall.name, input: j.toolCall.input ?? {} })
  }
  if (isObj(j.assistant) && Array.isArray(j.assistant.content)) {
    out.push({ type: 'assistant', content: j.assistant.content.filter(isObj) as ContentBlock[] })
  }
  if (typeof j.stop === 'string' && STOPS.includes(j.stop)) out.push({ type: 'stop', stop: j.stop as StopReason })
  if (isObj(j.usage)) {
    out.push({ type: 'usage', inputTokens: Number(j.usage.inputTokens ?? 0), outputTokens: Number(j.usage.outputTokens ?? 0) })
  }
  if (isObj(j.error)) {
    out.push({
      type: 'error',
      code: asStr(j.error.code) ?? 'ERROR',
      message: asStr(j.error.message) ?? '',
      retryable: j.error.retryable === true,
    })
  }
  return out
}

function asStr(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}

export interface SseParser {
  /** Feed the next chunk of text; returns the events of every frame that is now complete. */
  push(chunk: string): StreamEvent[]
  /** The stream ended: decode a last frame that had no closing blank line. */
  end(): StreamEvent[]
}

export function createSseParser(): SseParser {
  let buf = ''
  let data: string[] = []

  function frame(): StreamEvent[] {
    if (data.length === 0) return []
    const payload = data.join('\n')
    data = []
    return decodeFrame(payload)
  }

  function line(l: string): StreamEvent[] {
    if (l === '') return frame()
    if (l.startsWith(':')) return [] // comment, used as a keep-alive
    const i = l.indexOf(':')
    const field = i === -1 ? l : l.slice(0, i)
    if (field !== 'data') return []
    let value = i === -1 ? '' : l.slice(i + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    data.push(value)
    return []
  }

  return {
    push(chunk) {
      buf += chunk
      const out: StreamEvent[] = []
      let nl: number
      while ((nl = buf.search(/\r\n|\n|\r/)) !== -1) {
        // A lone \r at the very end may be the first half of \r\n: wait for the next chunk.
        if (buf[nl] === '\r' && nl === buf.length - 1) break
        const l = buf.slice(0, nl)
        buf = buf.slice(nl + (buf[nl] === '\r' && buf[nl + 1] === '\n' ? 2 : 1))
        out.push(...line(l))
      }
      return out
    },
    end() {
      const out: StreamEvent[] = []
      if (buf !== '') {
        out.push(...line(buf.replace(/\r$/, '')))
        buf = ''
      }
      out.push(...frame())
      return out
    },
  }
}
