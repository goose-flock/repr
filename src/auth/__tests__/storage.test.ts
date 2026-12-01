// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { SecureStoreLike, StoredSession } from '../storage'
import { createMemoryPendingStore, createMemoryTokenStore, createSecurePendingStore, createSecureTokenStore } from '../storage'

function fakeSecureStore() {
  const m = new Map<string, string>()
  const calls: { op: string; key: string; options?: unknown }[] = []
  const s: SecureStoreLike = {
    getItemAsync: async (key, options) => (calls.push({ op: 'get', key, options }), m.get(key) ?? null),
    setItemAsync: async (key, value, options) => {
      calls.push({ op: 'set', key, options })
      if (new TextEncoder().encode(value).length > 2048) throw new Error('value too large')
      m.set(key, value)
    },
    deleteItemAsync: async (key, options) => (calls.push({ op: 'delete', key, options }), void m.delete(key)),
  }
  return { s, m, calls }
}

const session: StoredSession = {
  accessToken: 'h.p.s'.repeat(150), // ~750 bytes, like a real JWT
  refreshToken: 'rt_' + 'x'.repeat(60),
  sessionId: 'ses_1',
  userId: 'usr_1',
  accessExpiresAt: 1234,
}

describe('memory stores', () => {
  it('round-trip and clear, without sharing references', async () => {
    const st = createMemoryTokenStore()
    expect(await st.load()).toBeNull()
    await st.save(session)
    const a = (await st.load())!
    a.userId = 'mutated'
    expect((await st.load())!.userId).toBe('usr_1')
    await st.clear()
    expect(await st.load()).toBeNull()

    const p = createMemoryPendingStore()
    await p.save({ state: 's', verifier: 'v', startedAt: 1 })
    expect(await p.load()).toEqual({ state: 's', verifier: 'v', startedAt: 1 })
    await p.clear()
    expect(await p.load()).toBeNull()
  })
})

describe('secure token store', () => {
  it('stores the whole session as one value under one key, within the size limit', async () => {
    const { s, m } = fakeSecureStore()
    const st = createSecureTokenStore(s)
    await st.save(session)
    expect([...m.keys()]).toEqual(['repr.auth.session.v2'])
    expect(await st.load()).toEqual(session)
    await st.clear()
    expect(m.size).toBe(0)
  })

  it('a failed save leaves the previous session whole, never a torn mix', async () => {
    const { s, m } = fakeSecureStore()
    const st = createSecureTokenStore(s)
    await st.save(session)
    const failing: SecureStoreLike = { ...s, setItemAsync: async () => { throw new Error('keystore busy') } }
    const next = { ...session, accessToken: 'A2', refreshToken: 'R2', accessExpiresAt: 9999 }
    await expect(createSecureTokenStore(failing).save(next)).rejects.toThrow()
    expect(await st.load()).toEqual(session)
    expect(m.size).toBe(1)
  })

  it('passes options (keychain accessibility) to every call', async () => {
    const { s, calls } = fakeSecureStore()
    const options = { keychainAccessible: 'AFTER_FIRST_UNLOCK' }
    const st = createSecureTokenStore(s, { options })
    await st.save(session)
    await st.load()
    await st.clear()
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every(c => c.options === options)).toBe(true)
  })

  it('treats corrupt or partial data as signed out', async () => {
    const { s, m } = fakeSecureStore()
    const st = createSecureTokenStore(s)
    m.set('repr.auth.session.v2', '{not json')
    expect(await st.load()).toBeNull()
    m.set('repr.auth.session.v2', JSON.stringify({ accessToken: 'a', refreshToken: '', sessionId: 's', userId: 'u', accessExpiresAt: 1 }))
    expect(await st.load()).toBeNull()
    m.set('repr.auth.session.v2', JSON.stringify({ refreshToken: 'r' }))
    expect(await st.load()).toBeNull()
  })

  it('an empty cached access token loads as already expired, so the first use refreshes', async () => {
    const { s } = fakeSecureStore()
    const st = createSecureTokenStore(s)
    await st.save({ ...session, accessToken: '' })
    expect(await st.load()).toMatchObject({ accessToken: '', accessExpiresAt: 0, refreshToken: session.refreshToken })
  })

  it('honours a custom prefix', async () => {
    const { s, m } = fakeSecureStore()
    await createSecureTokenStore(s, { prefix: 'x.y' }).save(session)
    expect([...m.keys()].every(k => k.startsWith('x.y.'))).toBe(true)
  })
})

describe('secure pending store', () => {
  it('round-trips and rejects junk', async () => {
    const { s, m } = fakeSecureStore()
    const p = createSecurePendingStore(s)
    await p.save({ state: 'st', verifier: 'ver', startedAt: 5 })
    expect(await p.load()).toEqual({ state: 'st', verifier: 'ver', startedAt: 5 })
    m.set('repr.auth.pending.v1', '[]')
    expect(await p.load()).toBeNull()
    await p.clear()
    expect(await p.load()).toBeNull()
  })
})
