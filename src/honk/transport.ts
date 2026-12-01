// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The one transport: goose-agents, POST /repr/coach/turn. BYOK later adds a
// second implementation of CoachTransport that calls the user's own provider; the turn loop does not change.
import { createSseParser } from './sse'
import { CoachError, COACH_COPY, errorFromEvent, errorFromResponse } from './errors'
import type { StreamEvent, TurnRequest } from './types'

export const AGENTS_BASE_URL = 'https://agents.gooseapps.eu'
export const TURN_PATH = '/repr/coach/turn'

export interface CoachTransport {
  /**
   * Stream one model call. Yields every event up to and including `stop` and `usage`; throws CoachError on any failure
   * (before or after the first byte). Aborting `signal` ends the stream with an AbortError. `onSent` is called once, when
   * the server's response headers arrive: from then on the request body has certainly left the phone ("What Goosie saw").
   */
  stream(req: TurnRequest, signal?: AbortSignal, onSent?: () => void): AsyncIterable<StreamEvent>
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>

export interface AgentsTransportOptions {
  /** createFetchWithAuth(session, ...) wrapped around expo/fetch. */
  fetch: FetchFn
  baseUrl?: string
  /** Test hook: decode bytes to text. Defaults to a streaming TextDecoder. */
  decoder?: () => { decode(b?: Uint8Array, o?: { stream?: boolean }): string }
}

export function isAbort(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: string }).name === 'AbortError'
}

async function errorCodeOf(res: Response): Promise<string | null> {
  try {
    const j = (await res.json()) as { error?: { code?: unknown } }
    return typeof j?.error?.code === 'string' ? j.error.code : null
  } catch {
    return null
  }
}

export function createAgentsTransport(opts: AgentsTransportOptions): CoachTransport {
  const url = (opts.baseUrl ?? AGENTS_BASE_URL) + TURN_PATH
  const makeDecoder = opts.decoder ?? (() => new TextDecoder())

  return {
    async *stream(req, signal, onSent) {
      let res: Response
      try {
        res = await opts.fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify(req), // a string, so a 401 can be retried once with the refreshed token
          signal,
        })
      } catch (e) {
        if (isAbort(e)) throw e
        if (e instanceof CoachError) throw e
        const name = (e as { name?: string })?.name
        if (name === 'NotSignedInError' || name === 'ForbiddenOriginError') throw new CoachError('signin', COACH_COPY.signin)
        // goose-auth unreachable while the cached token has expired: the refresh failed for lack of a network.
        if (name === 'AuthApiError') {
          const kind = (e as { kind?: string }).kind
          if (kind === 'rejected') throw new CoachError('signin', COACH_COPY.signin)
          throw new CoachError('offline', COACH_COPY.offline, true)
        }
        // fetch rejects with a TypeError when there is no route to the server.
        throw new CoachError('offline', COACH_COPY.offline, true)
      }

      onSent?.()
      if (!res.ok) throw errorFromResponse(res.status, await errorCodeOf(res))

      const parser = createSseParser()
      let sawStop = false
      const handle = function* (events: StreamEvent[]): Generator<StreamEvent> {
        for (const ev of events) {
          if (ev.type === 'error') throw errorFromEvent(ev.code, ev.retryable)
          if (ev.type === 'stop') sawStop = true
          if (ev.type === 'done') continue
          yield ev
        }
      }

      try {
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader()
          const dec = makeDecoder()
          try {
            for (;;) {
              const { done, value } = await reader.read()
              if (done) break
              if (value) yield* handle(parser.push(dec.decode(value, { stream: true })))
            }
            yield* handle(parser.push(dec.decode()))
          } finally {
            reader.releaseLock?.()
          }
        } else {
          // No streaming body on this runtime: read it whole. Text then arrives in one piece.
          yield* handle(parser.push(await res.text()))
        }
        yield* handle(parser.end())
      } catch (e) {
        if (isAbort(e) || e instanceof CoachError) throw e
        throw new CoachError('stream', COACH_COPY.stream, true)
      }
      // A stream that ends with no stop event was cut off.
      if (!sawStop) throw new CoachError('stream', COACH_COPY.stream, true)
    },
  }
}
