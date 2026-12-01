// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Everything that can go wrong between the phone and Goosie, in the words the chat shows for it.

export type CoachErrorKind =
  | 'offline'     // no network before the first byte
  | 'signin'      // signed out, or goose-auth rejected the refresh
  | 'plan'        // 403 INVALID_PLAN: Goosie is part of Honk
  | 'allowance'   // 429: this month's allowance is used
  | 'server'      // 5xx, or the model is not available
  | 'stream'      // the connection broke after it began
  | 'consent'     // consent was withdrawn
  | 'rejected'    // 4xx the app caused; not retryable

export class CoachError extends Error {
  constructor(readonly kind: CoachErrorKind, message: string, readonly retryable: boolean = false) {
    super(message)
    this.name = 'CoachError'
  }
}

export const COACH_COPY = {
  offline: 'Goosie needs a connection. Your plan works offline.',
  plan: 'Goosie is part of Honk. Your plan still adapts on its own.',
  allowance: "You've used this month's Goosie allowance. Your plan still adapts on its own.",
  stream: 'Lost the connection.',
  server: 'Goosie is not available right now.',
  refusal: "Goosie can't help with that one.",
  stuck: 'Goosie got stuck on that one. Try asking another way.',
  signin: 'Sign in to talk to Goosie.',
  consent: 'Goosie needs your OK first.',
  rejected: 'Goosie could not take that request.',
} as const

/** Map an HTTP failure of the turn route (or an in-stream error event) to a CoachError. */
export function errorFromResponse(status: number, code: string | null): CoachError {
  if (status === 401) return new CoachError('signin', COACH_COPY.signin)
  if (status === 403 && (code === 'INVALID_PLAN' || code === null)) return new CoachError('plan', COACH_COPY.plan)
  if (status === 429) return new CoachError('allowance', COACH_COPY.allowance)
  if (status >= 500 || status === 408) return new CoachError('server', COACH_COPY.server, true)
  return new CoachError('rejected', COACH_COPY.rejected)
}

/** An `{ error }` event inside the stream. */
export function errorFromEvent(code: string, retryable: boolean): CoachError {
  if (code === 'INVALID_PLAN') return new CoachError('plan', COACH_COPY.plan)
  if (code === 'RATE_LIMIT_EXCEEDED') return new CoachError('allowance', COACH_COPY.allowance)
  if (code === 'INVALID_TOKEN' || code === 'SESSION_REVOKED') return new CoachError('signin', COACH_COPY.signin)
  return new CoachError(retryable ? 'stream' : 'server', retryable ? COACH_COPY.stream : COACH_COPY.server, retryable)
}
