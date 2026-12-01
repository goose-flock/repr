// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Outbox, toPushPayload } from './queue'
import type {
  Collection,
  KeyValueStore,
  LocalSyncStore,
  OutboxChange,
  PullResult,
  PushPayload,
  RowCollection,
  SingletonCollection,
  SyncRow,
  TokenProvider,
} from './types'
import { ROW_COLLECTIONS, SINGLETON_COLLECTIONS, SyncError } from './types'

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface SyncClientOptions {
  baseUrl: string
  tokens: TokenProvider
  store: KeyValueStore
  local: LocalSyncStore
  fetch?: FetchLike
  now?: () => number
  /** Max rows per push request. */
  pushBatchSize?: number
  /**
   * Pull "since" is lastPulledAt minus this overlap. Re-applying a row is
   * idempotent under last-write-wins, so overlap only costs bandwidth.
   */
  pullOverlapMs?: number
  backoff?: { baseMs?: number; maxMs?: number; random?: () => number }
}

export type SyncStatus = 'idle' | 'signed-out' | 'storage-limit' | 'backing-off' | 'failed'

export interface SyncResult {
  status: SyncStatus
  pushed: number
  pulled: number
  /** Remote rows ignored because the local copy was newer or equal. */
  skipped: number
  error?: SyncError
}

const CURSOR_KEY = 'repr.sync.cursor.v1'

/** Sync client: durable outbox + delta pull, last-write-wins by updated_at. */
export class SyncClient {
  readonly outbox: Outbox
  private fetchFn: FetchLike
  private inFlight: Promise<SyncResult> | null = null

  constructor(private opts: SyncClientOptions) {
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init))
    this.outbox = new Outbox(opts.store, { ...opts.backoff, now: opts.now })
  }

  /** Record a local change; call sync() (or let a scheduler) push it. */
  enqueue(change: OutboxChange): Promise<void> {
    return this.outbox.enqueue(change)
  }

  /** Forget sync state on sign-out or account switch. */
  async reset(): Promise<void> {
    await this.outbox.clear()
    await this.opts.store.remove(CURSOR_KEY)
  }

  async getCursor(): Promise<number> {
    const raw = await this.opts.store.get(CURSOR_KEY)
    const n = raw ? Number(raw) : 0
    return Number.isFinite(n) && n > 0 ? n : 0
  }

  /**
   * Push pending changes then pull remote ones. Concurrent calls share one run.
   * Never throws: failures come back in the result so UI/scheduler can decide.
   * Pass force to ignore the backoff timer (e.g. user tapped "sync now").
   */
  sync(opts: { force?: boolean } = {}): Promise<SyncResult> {
    if (!this.inFlight) {
      this.inFlight = this.runSync(opts.force ?? false).finally(() => {
        this.inFlight = null
      })
    }
    return this.inFlight
  }

  private async runSync(force: boolean): Promise<SyncResult> {
    const result: SyncResult = { status: 'idle', pushed: 0, pulled: 0, skipped: 0 }
    const now = (this.opts.now ?? Date.now)()
    try {
      if ((await this.outbox.size()) > 0 && !force && now < (await this.outbox.nextAttemptAt())) {
        return { ...result, status: 'backing-off' }
      }
      result.pushed = await this.pushAll()
      await this.pull(result)
      return result
    } catch (err) {
      const e = err instanceof SyncError ? err : new SyncError(String(err), 'server')
      result.error = e
      if (e.kind === 'signed-out') result.status = 'signed-out'
      else if (e.kind === 'storage-limit') result.status = 'storage-limit'
      else if (e.retryable) {
        await this.outbox.fail(retryAfter(e))
        result.status = 'backing-off'
      } else result.status = 'failed'
      return result
    }
  }

  private async pushAll(): Promise<number> {
    const size = this.opts.pushBatchSize ?? 200
    let total = 0
    for (;;) {
      const batch = await this.outbox.peek(size)
      if (batch.length === 0) return total
      await this.request<unknown>('/sync/push', { method: 'POST', body: JSON.stringify(toPushPayload(batch) satisfies PushPayload) })
      await this.outbox.ack(batch)
      total += batch.length
    }
  }

  private async pull(result: SyncResult): Promise<void> {
    const cursor = await this.getCursor()
    const since = Math.max(0, cursor - (this.opts.pullOverlapMs ?? 60_000))
    const pulled = await this.request<PullResult>(`/sync/pull?since=${since}`, { method: 'GET' })

    for (const c of ROW_COLLECTIONS) {
      const rows = (pulled[c] ?? []) as SyncRow[]
      const winners: SyncRow[] = []
      for (const row of rows) {
        const local = await this.opts.local.getUpdatedAt(c, row.id)
        // Server rule: strictly newer wins. Ties keep the local copy.
        if (local === null || row.updated_at > local) winners.push(row)
        else result.skipped += 1
      }
      if (winners.length) await this.opts.local.applyRemoteRows(c, winners)
      result.pulled += winners.length
    }
    for (const c of SINGLETON_COLLECTIONS) {
      const remote = pulled[c]
      if (!remote) continue
      const local = await this.opts.local.getUpdatedAt(c)
      if (local === null || remote.updated_at > local) {
        await this.opts.local.applyRemoteSingleton(c, remote)
        result.pulled += 1
      } else result.skipped += 1
    }
    // Advance only after everything applied; a crash mid-apply re-pulls.
    if (typeof pulled.pulledAt === 'number') await this.opts.store.set(CURSOR_KEY, String(pulled.pulledAt))
  }

  /** One authenticated call; on 401 refreshes the token once and retries. */
  private async request<T>(path: string, init: { method: string; body?: string }): Promise<T> {
    const tokens = this.opts.tokens
    let token = await tokens.getToken()
    if (!token) throw new SyncError('Not signed in.', 'signed-out')

    for (let attempt = 0; attempt < 2; attempt++) {
      let res: Response
      try {
        res = await this.fetchFn(`${this.opts.baseUrl}${path}`, {
          ...init,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        })
      } catch (e) {
        throw new SyncError(e instanceof Error ? e.message : 'Network error', 'server')
      }
      if (res.ok) return (await res.json().catch(() => ({}))) as T

      const body = (await res.json().catch(() => ({}))) as {
        error?: { code?: string; message?: string; details?: Record<string, unknown> }
      }
      const code = body.error?.code ?? null
      const message = body.error?.message ?? `Sync error ${res.status}`
      const details = body.error?.details ?? null

      if (res.status === 401) {
        if (code === 'SESSION_REVOKED') {
          tokens.onSignedOut?.('revoked')
          throw new SyncError(message, 'signed-out', 401, code)
        }
        const fresh: string | null = attempt === 0 ? await tokens.refresh(token) : null
        if (!fresh) {
          tokens.onSignedOut?.('invalid')
          throw new SyncError(message, 'signed-out', 401, code)
        }
        token = fresh
        continue
      }
      if (res.status === 403 && code === 'STORAGE_LIMIT_EXCEEDED') {
        throw new SyncError(message, 'storage-limit', 403, code, details)
      }
      if (res.status === 429) {
        const ra = Number(res.headers.get('Retry-After'))
        throw new SyncError(message, 'rate-limited', 429, code, Number.isFinite(ra) && ra > 0 ? { retryAfterMs: ra * 1000 } : null)
      }
      throw new SyncError(message, res.status >= 500 ? 'server' : 'client', res.status, code, details)
    }
    throw new SyncError('Unauthorized', 'signed-out', 401)
  }
}

function retryAfter(e: SyncError): number | undefined {
  const v = e.details?.retryAfterMs
  return typeof v === 'number' ? v : undefined
}

/** Auth adapter stub: fixed token, no refresh. For tests. */
export function createStubTokenProvider(token: string | null = null): TokenProvider & { setToken(t: string | null): void } {
  let current = token
  return {
    getToken: async () => current,
    refresh: async () => null,
    setToken(t) {
      current = t
    },
  }
}

/** In-memory KeyValueStore for tests and for running before SQLite is wired. */
export function createMemoryStore(): KeyValueStore {
  const m = new Map<string, string>()
  return {
    get: async k => m.get(k) ?? null,
    set: async (k, v) => void m.set(k, v),
    remove: async k => void m.delete(k),
  }
}

export type { Collection, RowCollection, SingletonCollection }
