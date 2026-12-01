// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Collection, KeyValueStore, OutboxChange, PushPayload, PushRowPayload } from './types'
import { isRowCollection } from './types'

/** One pending change. Rows are keyed by collection+id, singletons by collection. */
export interface OutboxEntry {
  key: string
  collection: Collection
  id?: string
  data: unknown
  updated_at: number
  deleted?: boolean
}

interface OutboxState {
  entries: OutboxEntry[]
  attempts: number
  nextAttemptAt: number
}

const OUTBOX_KEY = 'repr.sync.outbox.v1'

export function entryKey(collection: Collection, id?: string): string {
  return isRowCollection(collection) ? `${collection}:${id}` : collection
}

/** Exponential backoff: base * 2^(attempts-1), capped, with optional jitter in [0,1). */
export function backoffDelay(attempts: number, opts: { baseMs?: number; maxMs?: number; random?: () => number } = {}): number {
  const base = opts.baseMs ?? 2_000
  const max = opts.maxMs ?? 5 * 60_000
  const exp = Math.min(max, base * 2 ** Math.max(0, attempts - 1))
  const jitter = opts.random ? 0.5 + opts.random() * 0.5 : 1
  return Math.round(exp * jitter)
}

/**
 * Persisted outbox. Changes to the same row coalesce to the newest updated_at
 * (last-write-wins, same rule as the server). State is written to the
 * KeyValueStore after every mutation so a killed app loses nothing.
 */
export class Outbox {
  private state: OutboxState = { entries: [], attempts: 0, nextAttemptAt: 0 }
  private loaded = false
  private chain: Promise<unknown> = Promise.resolve()

  constructor(
    private store: KeyValueStore,
    private opts: { baseMs?: number; maxMs?: number; random?: () => number; now?: () => number } = {},
  ) {}

  private now(): number {
    return (this.opts.now ?? Date.now)()
  }

  /** Serialise all mutations so concurrent enqueue/ack cannot lose writes. */
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn)
    this.chain = next.catch(() => undefined)
    return next
  }

  private async load(): Promise<void> {
    if (this.loaded) return
    try {
      const raw = await this.store.get(OUTBOX_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<OutboxState>
        if (Array.isArray(parsed.entries)) {
          this.state = {
            entries: parsed.entries,
            attempts: parsed.attempts ?? 0,
            nextAttemptAt: parsed.nextAttemptAt ?? 0,
          }
        }
      }
    } catch {
      // corrupt blob: start empty rather than blocking sync forever
    }
    this.loaded = true
  }

  private async save(): Promise<void> {
    await this.store.set(OUTBOX_KEY, JSON.stringify(this.state))
  }

  enqueue(change: OutboxChange): Promise<void> {
    return this.run(async () => {
      await this.load()
      const id = 'id' in change ? change.id : undefined
      const key = entryKey(change.collection, id)
      const existing = this.state.entries.find(e => e.key === key)
      if (existing && existing.updated_at > change.updated_at) return
      const entry: OutboxEntry = {
        key,
        collection: change.collection,
        ...(id !== undefined ? { id } : {}),
        data: change.data,
        updated_at: change.updated_at,
        ...('deleted' in change && change.deleted ? { deleted: true } : {}),
      }
      this.state.entries = [...this.state.entries.filter(e => e.key !== key), entry]
      await this.save()
    })
  }

  async size(): Promise<number> {
    return this.run(async () => {
      await this.load()
      return this.state.entries.length
    })
  }

  async isDue(): Promise<boolean> {
    return this.run(async () => {
      await this.load()
      return this.state.entries.length > 0 && this.now() >= this.state.nextAttemptAt
    })
  }

  async nextAttemptAt(): Promise<number> {
    return this.run(async () => {
      await this.load()
      return this.state.nextAttemptAt
    })
  }

  /** Up to `limit` oldest entries (by updated_at), not removed until ack(). */
  async peek(limit: number): Promise<OutboxEntry[]> {
    return this.run(async () => {
      await this.load()
      return [...this.state.entries].sort((a, b) => a.updated_at - b.updated_at).slice(0, limit)
    })
  }

  /** Remove sent entries, unless a newer write for the same key arrived while the push was in flight. */
  ack(sent: OutboxEntry[]): Promise<void> {
    return this.run(async () => {
      await this.load()
      this.state.entries = this.state.entries.filter(e => {
        const s = sent.find(x => x.key === e.key)
        return !(s && s.updated_at === e.updated_at)
      })
      this.state.attempts = 0
      this.state.nextAttemptAt = 0
      await this.save()
    })
  }

  /** Record a failed attempt and schedule the next one. Returns the delay in ms. */
  fail(retryAfterMs?: number): Promise<number> {
    return this.run(async () => {
      await this.load()
      this.state.attempts += 1
      const delay = Math.max(retryAfterMs ?? 0, backoffDelay(this.state.attempts, this.opts))
      this.state.nextAttemptAt = this.now() + delay
      await this.save()
      return delay
    })
  }

  /** Drop everything (sign-out / account switch). */
  clear(): Promise<void> {
    return this.run(async () => {
      this.state = { entries: [], attempts: 0, nextAttemptAt: 0 }
      this.loaded = true
      await this.store.remove(OUTBOX_KEY)
    })
  }
}

/** Group entries into the wire payload for POST /sync/push. */
export function toPushPayload(entries: OutboxEntry[]): PushPayload {
  const payload: Record<string, unknown> = {}
  for (const e of entries) {
    if (isRowCollection(e.collection)) {
      const row: PushRowPayload = { id: e.id as string, data: e.data, updated_at: e.updated_at }
      if (e.deleted) row.deleted = true
      const list = (payload[e.collection] as PushRowPayload[] | undefined) ?? []
      list.push(row)
      payload[e.collection] = list
    } else {
      payload[e.collection] = { data: e.data, updated_at: e.updated_at }
    }
  }
  return payload as PushPayload
}
