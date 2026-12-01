// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * What `@goose/flock-link` stored for Repr (a ContentProvider `call()` while Repr may have been closed): sender check, the
 * one-time "accept this build" hold, then the same receive as the deep link. Pure of React Native.
 *
 * Held events live in kv `flock.pending` as a list (at most MAX_PENDING, the newest kept; with quiet sends several runs can arrive
 * before the person answers) and the accepted senders in `flock.accepted`. An older build stored one `PendingEvent` there: it still
 * reads, as a list of one. The deep link `repr://runr/report?e=` does not come here: it has no sender to check, and runr only
 * opens it on the person's explicit "Send to Repr" tap.
 */
import { decodePayload } from '@goose/flock-events'
import type { KvRepo } from '../data/repo'
import { receiveFlockEvent, type ReceiveDeps, type ReceiveResult } from './receive'
import { acceptKey, checkSender, KNOWN_CERTS, type Sender } from './trust'

export const KV_ACCEPTED = 'flock.accepted'
export const KV_PENDING = 'flock.pending'
/** Held events kept while the person has not answered; over it the oldest are dropped. */
export const MAX_PENDING = 20

/** A held event: raw text, so nothing is trusted before it is validated at acceptance time. */
export interface PendingEvent { eventJson: string; packageName: string; certSha256: string; at: number }

export type InboxDeps = ReceiveDeps & { repos: ReceiveDeps['repos'] & { kv: KvRepo } }

export type InboxResult =
  | ReceiveResult
  | { kind: 'refused'; reason: 'unknown-sender' | 'no-certificate' }
  | { kind: 'needs-accept'; held: PendingEvent[] }

/** Parse JSON that came in an extra; undefined for anything that is not JSON. */
function parse(json: string): unknown {
  try { return JSON.parse(json) } catch { return undefined }
}

const isPending = (v: unknown): v is PendingEvent => {
  const o = v as Partial<PendingEvent> | null
  return !!o && typeof o === 'object' && typeof o.eventJson === 'string' && typeof o.packageName === 'string'
    && typeof o.certSha256 === 'string' && typeof o.at === 'number'
}

/** The held events, oldest first. An old single value reads as a list of one; anything unreadable is dropped. */
export async function heldEvents(kv: KvRepo): Promise<PendingEvent[]> {
  const raw = await kv.get<unknown>(KV_PENDING, [])
  return (Array.isArray(raw) ? raw : [raw]).filter(isPending)
}

/** One kv writer at a time: a drain adding a held event, an Accept and a "Not now" never read and write `flock.pending` over each other. */
let queue: Promise<unknown> = Promise.resolve()
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => undefined)
  return run
}

const sameEntry = (a: PendingEvent, b: PendingEvent): boolean =>
  a.eventJson === b.eventJson && a.packageName === b.packageName && a.certSha256 === b.certSha256 && a.at === b.at

/** The sender Accept and "Not now" are about: the newest held event's (the one the question was last asked for). */
export interface ShownSender { packageName: string; certSha256: string }

export function shownSender(held: readonly PendingEvent[]): ShownSender | null {
  const h = held[held.length - 1]
  return h ? { packageName: h.packageName, certSha256: h.certSha256 } : null
}

const isShown = (h: PendingEvent, s: ShownSender): boolean => h.packageName === s.packageName && h.certSha256 === s.certSha256

/** An event the provider stored: `eventJson` is its text, `sender` what the system said about who called. */
export function receiveFromSender(eventJson: string, sender: Sender, deps: InboxDeps, now: number): Promise<InboxResult> {
  return serial(async () => {
    const trust = checkSender(sender, await deps.repos.kv.get<string[]>(KV_ACCEPTED, []))
    if (!trust.ok) {
      if (trust.reason !== 'needs-accept') return { kind: 'refused', reason: trust.reason } as const
      const entry: PendingEvent = { eventJson, packageName: trust.packageName, certSha256: trust.certSha256, at: now }
      const held = await heldEvents(deps.repos.kv)
      // the same event twice (a re-send) is held once
      const next = held.some((h) => h.eventJson === eventJson && h.packageName === entry.packageName && h.certSha256 === entry.certSha256)
        ? held
        : [...held, entry].slice(-MAX_PENDING)
      await deps.repos.kv.set(KV_PENDING, next)
      return { kind: 'needs-accept', held: next } as const
    }
    const input = parse(eventJson)
    if (input === undefined) return { kind: 'invalid', errors: ['the event is not JSON'] } as const
    return receiveFlockEvent(input, deps)
  })
}

/**
 * The person said yes to the sender the question showed (`shown`, by default the newest held event's): remember that one
 * (package, certificate) and take in its held events, oldest first. Only entries actually accepted leave the held list, by
 * identity, so an event that arrived meanwhile, or one from another certificate, is still held. Accept trusts a package and a
 * certificate, not a build: every Runr signed with the same certificate is trusted from then on. Only packages Repr knows
 * (`KNOWN_CERTS`) are remembered; a held entry for any other package is dropped.
 */
export async function acceptHeld(deps: InboxDeps, shown?: ShownSender | null): Promise<InboxResult[]> {
  const mine = await serial(async () => {
    const held = await heldEvents(deps.repos.kv)
    const who = shown === undefined ? shownSender(held) : shown
    if (!who) return []
    const take = held.filter((h) => isShown(h, who))
    if (take.length === 0) return []
    if (who.packageName in KNOWN_CERTS) {
      const accepted = await deps.repos.kv.get<string[]>(KV_ACCEPTED, [])
      const key = acceptKey(who.packageName, who.certSha256)
      if (!accepted.includes(key)) await deps.repos.kv.set(KV_ACCEPTED, [...accepted, key])
    }
    const rest = held.filter((h) => !take.some((t) => sameEntry(h, t)))
    if (rest.length) await deps.repos.kv.set(KV_PENDING, rest)
    else await deps.repos.kv.remove(KV_PENDING)
    return take.filter((h) => h.packageName in KNOWN_CERTS)
  })
  const results: InboxResult[] = []
  for (const h of mine) {
    const input = parse(h.eventJson)
    results.push(input === undefined ? { kind: 'invalid', errors: ['the event is not JSON'] } : await receiveFlockEvent(input, deps))
  }
  return results
}

/** "Not now": the held events of the sender the question showed (`undefined`: all of them; `null`: none) are dropped; the next report asks again. */
export function declineHeld(kv: KvRepo, shown?: ShownSender | null): Promise<void> {
  return serial(async () => {
    if (shown === null) return // no question was showing: nothing was answered
    if (shown === undefined) {
      await kv.remove(KV_PENDING)
      return
    }
    const rest = (await heldEvents(kv)).filter((h) => !isShown(h, shown))
    if (rest.length) await kv.set(KV_PENDING, rest)
    else await kv.remove(KV_PENDING)
  })
}

/** The deep link `repr://runr/report?e=<base64url JSON>`: decode, validate, take in. Anything bad is `invalid`. */
export function receiveFromLink(payload: string | undefined, deps: ReceiveDeps): Promise<ReceiveResult> {
  const input = payload ? decodePayload(payload) : null
  if (input === null) return Promise.resolve({ kind: 'invalid', errors: ['the link carries no readable event'] })
  return receiveFlockEvent(input, deps)
}
