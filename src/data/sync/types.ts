// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Wire + local types for repr-api blob sync (POST /sync/push, GET /sync/pull). */

export const ROW_COLLECTIONS = [
  'workouts',
  'plans',
  'programs',
  'journeys',
  'conversations',
  'customExercises',
  'reprAdoptionRecords',
] as const
export const SINGLETON_COLLECTIONS = ['profile', 'appSettings', 'aiCoachSettings'] as const

export type RowCollection = (typeof ROW_COLLECTIONS)[number]
export type SingletonCollection = (typeof SINGLETON_COLLECTIONS)[number]
export type Collection = RowCollection | SingletonCollection

export function isRowCollection(c: string): c is RowCollection {
  return (ROW_COLLECTIONS as readonly string[]).includes(c)
}

/** A row as stored on the server. updated_at is unix ms, set by the writing client. */
export interface SyncRow {
  id: string
  data: unknown
  updated_at: number
  deleted: boolean
}

export interface SyncSingleton {
  data: unknown
  updated_at: number
}

export interface PushRowPayload {
  id: string
  data: unknown
  updated_at: number
  deleted?: boolean
}

export type PushPayload = {
  [K in RowCollection]?: PushRowPayload[]
} & {
  [K in SingletonCollection]?: SyncSingleton
}

export type PullResult = {
  [K in RowCollection]: SyncRow[]
} & {
  [K in SingletonCollection]: SyncSingleton | null
} & { pulledAt: number }

/** What the app writes into the outbox after a local change. */
export type OutboxChange =
  | { collection: RowCollection; id: string; data: unknown; updated_at: number; deleted?: boolean }
  | { collection: SingletonCollection; data: unknown; updated_at: number }

/** Auth adapter: the sync client never knows how sign-in works. */
export interface TokenProvider {
  /** Current access token, or null when signed out. */
  getToken(): Promise<string | null>
  /** Try to get a fresh token after a 401. Return null if impossible. */
  refresh(staleToken?: string | null): Promise<string | null>
  /** Called when the server says the session is revoked or refresh failed. */
  onSignedOut?(reason: 'revoked' | 'invalid'): void
}

/** Minimal async key-value persistence (expo-sqlite / AsyncStorage adapters implement this). */
export interface KeyValueStore {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}

/** The local database as seen by sync. Implemented by the SQLite layer. */
export interface LocalSyncStore {
  /** Local updated_at of a row/singleton, or null if absent. */
  getUpdatedAt(collection: Collection, id?: string): Promise<number | null>
  /** Apply remote rows that already won last-write-wins (deleted rows = tombstones). */
  applyRemoteRows(collection: RowCollection, rows: SyncRow[]): Promise<void>
  applyRemoteSingleton(collection: SingletonCollection, value: SyncSingleton): Promise<void>
}

export type SyncErrorKind =
  | 'signed-out' // no token / session revoked: stop, do not retry
  | 'storage-limit' // 403 STORAGE_LIMIT_EXCEEDED: stop, user must act
  | 'rate-limited' // 429: retry later
  | 'server' // 5xx / network: retry with backoff
  | 'client' // other 4xx: payload problem, not retryable

export class SyncError extends Error {
  kind: SyncErrorKind
  status: number | null
  code: string | null
  details: Record<string, unknown> | null
  constructor(
    message: string,
    kind: SyncErrorKind,
    status: number | null = null,
    code: string | null = null,
    details: Record<string, unknown> | null = null,
  ) {
    super(message)
    this.name = 'SyncError'
    this.kind = kind
    this.status = status
    this.code = code
    this.details = details
  }
  get retryable(): boolean {
    return this.kind === 'server' || this.kind === 'rate-limited'
  }
}
