// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * What `@goose/flock-link` stored for Repr (a ContentProvider `call()` while Repr may have been closed): sender check, the
 * one-time "accept this build" hold, then the same receive as the deep link. Pure of React Native.
 *
 * The trust and hold logic is the kit's `createFlockInbox` (`@goose/flock-link/inbox`); this file wraps it with Repr's kv
 * keys, Repr's table of known senders and Repr's own handler (`receiveFlockEvent`). The kv keys are unchanged, so nothing
 * stored by an older build needs a migration: held events in `flock.pending` (a list; an older single value reads as a list of
 * one) and accepted senders in `flock.accepted`. The deep link `repr://runr/report?e=` does not come here: it has no sender to
 * check, and runr only opens it on the person's explicit "Send to Repr" tap.
 *
 * A database failure while taking an event in is thrown, not returned: the drain then leaves the event in the queue and
 * tries again next time. (The deep link has no queue, so `receiveFromLink` still answers `failed`.)
 */
import { decodePayload } from '@goose/flock-events'
import { createFlockInbox, type FlockInbox, type InboxOutcome, type PendingEvent, type ShownSender } from '@goose/flock-link/inbox'
import type { KvRepo } from '../data/repo'
import { receiveFlockEvent, type ReceiveDeps, type ReceiveResult } from './receive'
import { KNOWN_CERTS, type Sender } from './trust'

export { shownSender } from '@goose/flock-link/inbox'
export type { PendingEvent, ShownSender }

export const KV_ACCEPTED = 'flock.accepted'
export const KV_PENDING = 'flock.pending'
/** Held events kept while the person has not answered; over it the oldest are dropped. */
export const MAX_PENDING = 20

export type InboxDeps = ReceiveDeps & { repos: ReceiveDeps['repos'] & { kv: KvRepo } }

export type InboxResult =
  | ReceiveResult
  | { kind: 'refused'; reason: 'unknown-sender' | 'no-certificate' }
  | { kind: 'needs-accept'; held: PendingEvent[] }

interface Slot { inbox: FlockInbox<ReceiveResult>; deps: InboxDeps | null }

/**
 * One kit inbox per kv store, so its one-writer-at-a-time queue is shared by every call (a drain, an Accept and a "Not now"
 * never read and write `flock.pending` over each other). The handler reads the deps of the call in progress.
 */
const slots = new WeakMap<KvRepo, Slot>()

function slotOf(kv: KvRepo): Slot {
  let slot = slots.get(kv)
  if (!slot) {
    const made: Slot = {
      deps: null,
      inbox: createFlockInbox<ReceiveResult>({
        kv,
        known: KNOWN_CERTS,
        keys: { accepted: KV_ACCEPTED, pending: KV_PENDING },
        maxHeld: MAX_PENDING,
        handle: async (event) => {
          if (!made.deps) throw new Error('no deps for the inbox handler')
          const r = await receiveFlockEvent(event, made.deps)
          // a database failure is a retry for the drain, not a final answer
          if (r.kind === 'failed') throw new Error(r.error)
          return r
        },
      }),
    }
    slots.set(kv, made)
    slot = made
  }
  return slot
}

function flat(o: InboxOutcome<ReceiveResult>): InboxResult {
  return o.kind === 'handled' ? o.result : o
}

/** The held events, oldest first. An old single value reads as a list of one; anything unreadable is dropped. */
export function heldEvents(kv: KvRepo): Promise<PendingEvent[]> {
  return slotOf(kv).inbox.held()
}

/**
 * An event the provider stored: `eventJson` is its text, `sender` what the system said about who called. Throws on a database
 * failure (the drain retries it).
 */
export async function receiveFromSender(eventJson: string, sender: Sender, deps: InboxDeps, now: number): Promise<InboxResult> {
  const slot = slotOf(deps.repos.kv)
  slot.deps = deps
  return flat(await slot.inbox.receive({ event: eventJson, sender: sender.packageName, cert: sender.certSha256, at: now }))
}

/**
 * The person said yes to the sender the question showed (`shown`, by default the newest held event's): remember that one
 * (package, certificate) and take in its held events, oldest first. Accept trusts a package and a certificate, not a build.
 */
export async function acceptHeld(deps: InboxDeps, shown?: ShownSender | null): Promise<InboxResult[]> {
  const slot = slotOf(deps.repos.kv)
  slot.deps = deps
  return (await slot.inbox.accept(shown)).map(flat)
}

/** "Not now": the held events of the sender the question showed (`undefined`: all of them; `null`: none) are dropped; the next report asks again. */
export function declineHeld(kv: KvRepo, shown?: ShownSender | null): Promise<void> {
  return slotOf(kv).inbox.decline(shown)
}

/** The deep link `repr://runr/report?e=<base64url JSON>`: decode, validate, take in. Anything bad is `invalid`. */
export function receiveFromLink(payload: string | undefined, deps: ReceiveDeps): Promise<ReceiveResult> {
  const input = payload ? decodePayload(payload) : null
  if (input === null) return Promise.resolve({ kind: 'invalid', errors: ['the link carries no readable event'] })
  return receiveFlockEvent(input, deps)
}
