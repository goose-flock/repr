// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Where the session lives. The interface is all the rest of the module knows;
 * expo-secure-store is reached only through createSecureTokenStore(), which
 * takes the module as an argument so nothing here imports it (tests and tsc
 * never need it installed).
 */

export interface StoredSession {
  accessToken: string
  refreshToken: string
  sessionId: string
  userId: string
  /** Unix ms, read from the access token's exp claim. */
  accessExpiresAt: number
}

export interface TokenStore {
  load(): Promise<StoredSession | null>
  save(session: StoredSession): Promise<void>
  clear(): Promise<void>
}

/** A sign-in that has been sent to the browser and not yet redeemed. */
export interface PendingSignIn {
  state: string
  verifier: string
  startedAt: number
}

export interface PendingStore {
  load(): Promise<PendingSignIn | null>
  save(pending: PendingSignIn): Promise<void>
  clear(): Promise<void>
}

export function createMemoryTokenStore(initial: StoredSession | null = null): TokenStore & { snapshot(): StoredSession | null } {
  let current = initial ? { ...initial } : null
  return {
    load: async () => (current ? { ...current } : null),
    save: async s => void (current = { ...s }),
    clear: async () => void (current = null),
    snapshot: () => (current ? { ...current } : null),
  }
}

export function createMemoryPendingStore(initial: PendingSignIn | null = null): PendingStore {
  let current = initial ? { ...initial } : null
  return {
    load: async () => (current ? { ...current } : null),
    save: async p => void (current = { ...p }),
    clear: async () => void (current = null),
  }
}

/** The slice of expo-secure-store this module uses. */
export interface SecureStoreLike {
  getItemAsync(key: string, options?: unknown): Promise<string | null>
  setItemAsync(key: string, value: string, options?: unknown): Promise<void>
  deleteItemAsync(key: string, options?: unknown): Promise<void>
}

export interface SecureStoreOptions {
  /** Key prefix; keys may contain only letters, digits, ".", "-" and "_". */
  prefix?: string
  /**
   * Passed through to every call, e.g. `{ keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK }`
   * so background sync can read the session while the phone is locked.
   */
  options?: unknown
}

/**
 * The whole session is ONE JSON value under ONE key, so a save is atomic: it
 * either lands completely or not at all. (Two keys could tear: a new access
 * token next to an already-rotated refresh token, which goose-auth treats as a
 * replay and answers by deleting the session.) An RS256 JWT plus a refresh
 * token is well under expo-secure-store's ~2 KB value limit.
 */
export function createSecureTokenStore(secure: SecureStoreLike, opts: SecureStoreOptions = {}): TokenStore {
  const key = `${opts.prefix ?? 'repr.auth'}.session.v2`
  return {
    async load() {
      const raw = await secure.getItemAsync(key, opts.options)
      if (!raw) return null
      try {
        const m = JSON.parse(raw) as Partial<StoredSession>
        if (
          typeof m.accessToken !== 'string' ||
          typeof m.refreshToken !== 'string' || !m.refreshToken ||
          typeof m.sessionId !== 'string' || typeof m.userId !== 'string' ||
          typeof m.accessExpiresAt !== 'number'
        ) {
          return null
        }
        return {
          accessToken: m.accessToken,
          refreshToken: m.refreshToken,
          sessionId: m.sessionId,
          userId: m.userId,
          accessExpiresAt: m.accessToken ? m.accessExpiresAt : 0,
        }
      } catch {
        return null
      }
    },
    save: s =>
      secure.setItemAsync(
        key,
        JSON.stringify({ accessToken: s.accessToken, refreshToken: s.refreshToken, sessionId: s.sessionId, userId: s.userId, accessExpiresAt: s.accessExpiresAt }),
        opts.options,
      ),
    clear: () => secure.deleteItemAsync(key, opts.options),
  }
}

export function createSecurePendingStore(secure: SecureStoreLike, opts: SecureStoreOptions = {}): PendingStore {
  const key = `${opts.prefix ?? 'repr.auth'}.pending.v1`
  return {
    async load() {
      const raw = await secure.getItemAsync(key, opts.options)
      if (!raw) return null
      try {
        const p = JSON.parse(raw) as Partial<PendingSignIn>
        if (typeof p.state !== 'string' || typeof p.verifier !== 'string' || typeof p.startedAt !== 'number') return null
        return { state: p.state, verifier: p.verifier, startedAt: p.startedAt }
      } catch {
        return null
      }
    },
    save: p => secure.setItemAsync(key, JSON.stringify(p), opts.options),
    clear: () => secure.deleteItemAsync(key, opts.options),
  }
}
