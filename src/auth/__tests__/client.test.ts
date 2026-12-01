// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { AuthApiError, createAuthClient, parseCallbackUrl } from '../client'
import { REDIRECT_URI } from '../config'
import { createPkce } from '../pkce'
import { createClock, createFakeGooseAuth } from './fake-goose-auth'
import { randomBytes } from 'node:crypto'

const rnd = (n: number) => new Uint8Array(randomBytes(n))

function setup() {
  const clock = createClock()
  const fake = createFakeGooseAuth({ clock })
  const client = createAuthClient({
    baseUrl: 'https://auth.test/',
    clientId: 'repr-app',
    redirectUri: REDIRECT_URI,
    fetch: fake.fetch,
  })
  return { clock, fake, client }
}

describe('authorizeUrl', () => {
  it('carries the documented query parameters, encoded', () => {
    const { client } = setup()
    const url = client.authorizeUrl({ challenge: 'c_h-1', state: 's t', prompt: 'login' })
    const q = new URL(url).searchParams
    expect(url.startsWith('https://auth.test/auth/sso/authorize?')).toBe(true)
    expect(Object.fromEntries(q)).toEqual({
      clientId: 'repr-app',
      redirectUri: 'https://repr.gooseapps.eu/auth/callback',
      state: 's t',
      codeChallenge: 'c_h-1',
      codeChallengeMethod: 'S256',
      prompt: 'login',
    })
  })

  it('omits prompt unless asked', () => {
    const { client } = setup()
    expect(client.authorizeUrl({ challenge: 'c', state: 's' })).not.toContain('prompt')
  })
})

describe('parseCallback', () => {
  const ok = 'abc123'
  it('accepts a code with the right state', () => {
    expect(parseCallbackUrl(`${REDIRECT_URI}?code=XYZ&state=${ok}`, REDIRECT_URI, ok)).toEqual({ kind: 'code', code: 'XYZ' })
  })
  it('ignores the case of the host', () => {
    expect(parseCallbackUrl(`https://REPR.gooseapps.eu/auth/callback?code=XYZ&state=${ok}`, REDIRECT_URI, ok)).toEqual({ kind: 'code', code: 'XYZ' })
  })
  it('rejects the legacy custom-scheme callback', () => {
    expect(parseCallbackUrl(`com.repr.app://auth/callback?code=XYZ&state=${ok}`, REDIRECT_URI, ok)).toEqual({ kind: 'invalid', reason: 'not-callback' })
  })
  it('decodes percent escapes and ignores the fragment', () => {
    expect(parseCallbackUrl(`${REDIRECT_URI}?code=a%2Bb&state=${ok}#frag`, REDIRECT_URI, ok)).toEqual({ kind: 'code', code: 'a+b' })
  })
  it('rejects a wrong or missing state, before looking at code or error', () => {
    expect(parseCallbackUrl(`${REDIRECT_URI}?code=X&state=nope`, REDIRECT_URI, ok)).toEqual({ kind: 'invalid', reason: 'state-mismatch' })
    expect(parseCallbackUrl(`${REDIRECT_URI}?code=X`, REDIRECT_URI, ok)).toEqual({ kind: 'invalid', reason: 'state-mismatch' })
    expect(parseCallbackUrl(`${REDIRECT_URI}?error=login_required&state=nope`, REDIRECT_URI, ok)).toEqual({ kind: 'invalid', reason: 'state-mismatch' })
  })
  it('surfaces login_required', () => {
    expect(parseCallbackUrl(`${REDIRECT_URI}?error=login_required&state=${ok}`, REDIRECT_URI, ok)).toEqual({ kind: 'error', error: 'login_required' })
  })
  it('rejects other URLs and a missing code', () => {
    expect(parseCallbackUrl(`repr://auth/callback?code=X&state=${ok}`, REDIRECT_URI, ok)).toEqual({ kind: 'invalid', reason: 'not-callback' })
    expect(parseCallbackUrl(`https://evil.test/auth/callback?code=X&state=${ok}`, REDIRECT_URI, ok)).toEqual({ kind: 'invalid', reason: 'not-callback' })
    expect(parseCallbackUrl(`${REDIRECT_URI}?state=${ok}`, REDIRECT_URI, ok)).toEqual({ kind: 'invalid', reason: 'missing-code' })
  })
  it('keeps the first value when a parameter repeats', () => {
    expect(parseCallbackUrl(`${REDIRECT_URI}?state=${ok}&code=first&code=second`, REDIRECT_URI, ok)).toEqual({ kind: 'code', code: 'first' })
  })
})

describe('exchange / refresh / logout against the fake goose-auth', () => {
  it('exchanges a code for the session payload', async () => {
    const { client, fake } = setup()
    fake.browserSignIn('usr_1')
    const p = createPkce(rnd)
    const cb = fake.authorize(client.authorizeUrl({ challenge: p.challenge, state: p.state }))!
    const parsed = client.parseCallback(cb, p.state)
    expect(parsed.kind).toBe('code')
    const t = await client.exchange({ code: (parsed as { code: string }).code, verifier: p.verifier })
    expect(t.userId).toBe('usr_1')
    expect(t.accessToken.split('.')).toHaveLength(3)
    expect(fake.log.at(-1)?.body).toMatchObject({ clientId: 'repr-app', redirectUri: REDIRECT_URI, codeVerifier: p.verifier })
  })

  it('fails with REDIRECT_URI_MISMATCH while the https URI is not registered', async () => {
    const clock = createClock()
    const fake = createFakeGooseAuth({ clock, redirectUris: ['com.repr.app://auth/callback'] })
    const client = createAuthClient({ baseUrl: 'https://auth.test/', clientId: 'repr-app', redirectUri: REDIRECT_URI, fetch: fake.fetch })
    fake.browserSignIn('usr_1')
    const p = createPkce(rnd)
    expect(fake.authorize(client.authorizeUrl({ challenge: p.challenge, state: p.state }))).toBeNull()
    await expect(client.exchange({ code: 'x', verifier: p.verifier })).rejects.toMatchObject({ code: 'REDIRECT_URI_MISMATCH', kind: 'client' })
  })

  it('fails with rejected on a bad verifier and on reuse of a code', async () => {
    const { client, fake } = setup()
    fake.browserSignIn('usr_1')
    const p = createPkce(rnd)
    const cb = fake.authorize(client.authorizeUrl({ challenge: p.challenge, state: p.state }))!
    const code = (client.parseCallback(cb, p.state) as { code: string }).code
    await expect(client.exchange({ code, verifier: 'x'.repeat(43) })).rejects.toMatchObject({ code: 'INVALID_CODE_CHALLENGE', kind: 'client' })
    await expect(client.exchange({ code, verifier: p.verifier })).rejects.toMatchObject({ code: 'INVALID_AUTH_CODE', kind: 'rejected' })
  })

  it('rotates on refresh and returns no userId', async () => {
    const { client, fake } = setup()
    fake.browserSignIn('usr_1')
    const p = createPkce(rnd)
    const cb = fake.authorize(client.authorizeUrl({ challenge: p.challenge, state: p.state }))!
    const t = await client.exchange({ code: (client.parseCallback(cb, p.state) as { code: string }).code, verifier: p.verifier })
    const r = await client.refresh(t.refreshToken)
    expect(r.refreshToken).not.toBe(t.refreshToken)
    expect(r.sessionId).toBe(t.sessionId)
    expect(Object.keys(r).sort()).toEqual(['accessToken', 'refreshToken', 'sessionId'])
  })

  it('classifies failures', async () => {
    const { client, fake } = setup()
    await expect(client.refresh('nope')).rejects.toMatchObject({ kind: 'rejected', status: 401, code: 'INVALID_TOKEN' })
    fake.failNext('network')
    await expect(client.refresh('x')).rejects.toMatchObject({ kind: 'network' })
    fake.failNext({ status: 503 })
    await expect(client.refresh('x')).rejects.toMatchObject({ kind: 'server' })
    fake.failNext({ status: 429, body: { error: { code: 'RATE_LIMITED', message: 'slow down' } } })
    const e = await client.refresh('x').catch(x => x)
    expect(e).toBeInstanceOf(AuthApiError)
    expect(e).toMatchObject({ kind: 'rate-limited', transient: true })
    fake.failNext({ status: 200, body: { accessToken: 'only' } })
    await expect(client.refresh('x')).rejects.toMatchObject({ kind: 'server' })
  })

  it('logout revokes the session behind the refresh token', async () => {
    const { client, fake } = setup()
    fake.browserSignIn('usr_1')
    const p = createPkce(rnd)
    const cb = fake.authorize(client.authorizeUrl({ challenge: p.challenge, state: p.state }))!
    const t = await client.exchange({ code: (client.parseCallback(cb, p.state) as { code: string }).code, verifier: p.verifier })
    await expect(client.logout(t.refreshToken)).resolves.toEqual({ revokedSessionId: t.sessionId })
    await expect(client.refresh(t.refreshToken)).rejects.toMatchObject({ kind: 'rejected' })
  })
})
