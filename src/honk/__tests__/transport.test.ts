// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { CoachError } from '../errors'
import { createAgentsTransport } from '../transport'
import type { StreamEvent, TurnRequest } from '../types'

const REQ: TurnRequest = { v: 1, system: 's', tools: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }

function sse(frames: string[], chunkSize = 1_000_000): Response {
  const bytes = new TextEncoder().encode(frames.join(''))
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += chunkSize) c.enqueue(bytes.slice(i, i + chunkSize))
      c.close()
    },
  })
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

const OK = ['data: {"delta":"Hi"}\n\n', 'data: {"stop":"end_turn"}\n\n', 'data: [DONE]\n\n']

async function collect(t: ReturnType<typeof createAgentsTransport>, signal?: AbortSignal): Promise<StreamEvent[]> {
  const out: StreamEvent[] = []
  for await (const e of t.stream(REQ, signal)) out.push(e)
  return out
}

function kindOf(p: Promise<unknown>): Promise<string> {
  return p.then(() => 'none', (e) => (e instanceof CoachError ? e.kind : `other:${(e as Error).name}`))
}

describe('agents transport', () => {
  it('posts the body as a string to /repr/coach/turn and streams events, splitting bytes anywhere', async () => {
    let seen: { url: string; init: RequestInit } | null = null
    const t = createAgentsTransport({
      fetch: async (url, init) => {
        seen = { url, init: init! }
        return sse(OK, 5)
      },
    })
    const ev = await collect(t)
    expect(ev.map((e) => e.type)).toEqual(['delta', 'stop'])
    expect(seen!.url).toBe('https://agents.gooseapps.eu/repr/coach/turn')
    expect(seen!.init.method).toBe('POST')
    expect(typeof seen!.init.body).toBe('string')
    expect(JSON.parse(seen!.init.body as string)).toEqual(REQ)
  })

  it('reads a body with no stream as one piece', async () => {
    const res = new Response(OK.join(''), { status: 200 })
    Object.defineProperty(res, 'body', { value: null })
    const ev = await collect(createAgentsTransport({ fetch: async () => res }))
    expect(ev.map((e) => e.type)).toEqual(['delta', 'stop'])
  })

  const http = (status: number, code: string) =>
    kindOf(collect(createAgentsTransport({ fetch: async () => new Response(JSON.stringify({ error: { code, message: 'x' } }), { status }) })))

  it('maps HTTP failures to the cases of the HTTP errors', async () => {
    expect(await http(403, 'INVALID_PLAN')).toBe('plan')
    expect(await http(429, 'RATE_LIMIT_EXCEEDED')).toBe('allowance')
    expect(await http(401, 'INVALID_TOKEN')).toBe('signin')
    expect(await http(503, 'COACH_MODEL_UNAVAILABLE')).toBe('server')
    expect(await http(500, 'X')).toBe('server')
    expect(await http(400, 'INVALID_MESSAGES')).toBe('rejected')
  })

  it('says offline when there is no route, signin when there is no session', async () => {
    expect(await kindOf(collect(createAgentsTransport({ fetch: async () => { throw new TypeError('Network request failed') } })))).toBe('offline')
    const notSignedIn = Object.assign(new Error('Not signed in.'), { name: 'NotSignedInError' })
    expect(await kindOf(collect(createAgentsTransport({ fetch: async () => { throw notSignedIn } })))).toBe('signin')
    const rejected = Object.assign(new Error('x'), { name: 'AuthApiError', kind: 'rejected' })
    expect(await kindOf(collect(createAgentsTransport({ fetch: async () => { throw rejected } })))).toBe('signin')
    const net = Object.assign(new Error('x'), { name: 'AuthApiError', kind: 'network' })
    expect(await kindOf(collect(createAgentsTransport({ fetch: async () => { throw net } })))).toBe('offline')
  })

  it('a stream that ends without a stop event is a broken connection', async () => {
    const t = createAgentsTransport({ fetch: async () => sse(['data: {"delta":"Hi"}\n\n']) })
    expect(await kindOf(collect(t))).toBe('stream')
  })

  it('a body that fails halfway is a broken connection and keeps what arrived', async () => {
    let pulls = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (pulls++ === 0) c.enqueue(new TextEncoder().encode('data: {"delta":"Hi"}\n\n'))
        else c.error(new Error('reset'))
      },
    })
    const t = createAgentsTransport({ fetch: async () => new Response(stream) })
    const got: StreamEvent[] = []
    const kind = await kindOf((async () => { for await (const e of t.stream(REQ)) got.push(e) })())
    expect(kind).toBe('stream')
    expect(got).toEqual([{ type: 'delta', text: 'Hi' }])
  })

  it('an error event inside the stream becomes the matching error', async () => {
    const t = createAgentsTransport({ fetch: async () => sse(['data: {"error":{"code":"RATE_LIMIT_EXCEEDED","message":"x","retryable":false}}\n\n']) })
    expect(await kindOf(collect(t))).toBe('allowance')
    const t2 = createAgentsTransport({ fetch: async () => sse(['data: {"error":{"code":"UPSTREAM","message":"x","retryable":true}}\n\n']) })
    expect(await kindOf(collect(t2))).toBe('stream')
  })

  it('lets an abort through as an abort', async () => {
    const ac = new AbortController()
    const t = createAgentsTransport({
      fetch: async (_u, init) => {
        ac.abort()
        throw Object.assign(new Error('aborted'), { name: 'AbortError', signal: init?.signal })
      },
    })
    expect(await kindOf(collect(t, ac.signal))).toBe('other:AbortError')
  })
})
