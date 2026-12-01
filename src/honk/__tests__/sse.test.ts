// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { createSseParser, decodeFrame } from '../sse'
import type { StreamEvent } from '../types'

// The wire format of POST /repr/coach/turn.
const STREAM = [
  'data: {"meta":{"v":1,"model":"claude-haiku-5-5","provider":"anthropic"}}\n\n',
  'data: {"delta":"Let me "}\n\n',
  'data: {"delta":"look."}\n\n',
  'data: {"toolCall":{"id":"tu_1","name":"get_today","input":{}}}\n\n',
  'data: {"assistant":{"content":[{"type":"thinking","thinking":"hm","signature":"s"},{"type":"text","text":"Let me look."},{"type":"tool_use","id":"tu_1","name":"get_today","input":{}}]}}\n\n',
  'data: {"stop":"tool_use"}\n\n',
  'data: {"usage":{"model":"claude-haiku-5-5","provider":"anthropic","inputTokens":6000,"outputTokens":350}}\n\n',
  'data: [DONE]\n\n',
].join('')

function all(chunks: string[]): StreamEvent[] {
  const p = createSseParser()
  return [...chunks.flatMap((c) => p.push(c)), ...p.end()]
}

describe('sse parser', () => {
  it('decodes a whole tool-call stream in order', () => {
    const ev = all([STREAM])
    expect(ev.map((e) => e.type)).toEqual(['meta', 'delta', 'delta', 'toolCall', 'assistant', 'stop', 'usage', 'done'])
    expect(ev[3]).toEqual({ type: 'toolCall', id: 'tu_1', name: 'get_today', input: {} })
    const a = ev[4] as Extract<StreamEvent, { type: 'assistant' }>
    expect(a.content.map((b) => b.type)).toEqual(['thinking', 'text', 'tool_use'])
    expect(ev[5]).toEqual({ type: 'stop', stop: 'tool_use' })
  })

  it('gives the same events however the bytes are cut', () => {
    const whole = all([STREAM])
    for (const size of [1, 2, 3, 7, 19, 64]) {
      const chunks: string[] = []
      for (let i = 0; i < STREAM.length; i += size) chunks.push(STREAM.slice(i, i + size))
      expect(all(chunks)).toEqual(whole)
    }
  })

  it('handles CRLF line ends, even split between chunks', () => {
    const ev = all(['data: {"delta":"a"}\r', '\n\r\ndata: {"delta":"b"}\r\n\r\n'])
    expect(ev).toEqual([{ type: 'delta', text: 'a' }, { type: 'delta', text: 'b' }])
  })

  it('ignores comments and unknown fields, joins multi-line data', () => {
    const ev = all([': keep-alive\n\nevent: x\nid: 4\ndata: {"delta":\ndata: "hi"}\n\n'])
    expect(ev).toEqual([{ type: 'delta', text: 'hi' }])
  })

  it('decodes a last frame that has no closing blank line', () => {
    expect(all(['data: {"stop":"end_turn"}'])).toEqual([{ type: 'stop', stop: 'end_turn' }])
  })

  it('turns an error frame into an error event', () => {
    expect(decodeFrame('{"error":{"code":"RATE_LIMIT_EXCEEDED","message":"x","retryable":false}}')).toEqual([
      { type: 'error', code: 'RATE_LIMIT_EXCEEDED', message: 'x', retryable: false },
    ])
  })

  it('does not trust unknown stop reasons or malformed json', () => {
    expect(decodeFrame('{"stop":"banana"}')).toEqual([])
    const bad = decodeFrame('{oops')
    expect(bad[0]).toMatchObject({ type: 'error', code: 'BAD_EVENT' })
  })
})
