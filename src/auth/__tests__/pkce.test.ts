// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { createHash, randomBytes as nodeRandom } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  base64UrlDecode,
  base64UrlEncode,
  challengeFromVerifier,
  constantTimeEqual,
  createPkce,
  isValidVerifier,
  sha256,
  webCryptoRandomBytes,
} from '../pkce'

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')

describe('sha256', () => {
  it('matches known vectors', () => {
    expect(hex(sha256(new Uint8Array()))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(hex(sha256(Buffer.from('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('matches node:crypto across padding boundaries', () => {
    for (const n of [0, 1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 1000]) {
      const data = new Uint8Array(nodeRandom(n))
      expect(hex(sha256(data))).toBe(createHash('sha256').update(data).digest('hex'))
    }
  })
})

describe('base64url', () => {
  it('round-trips every length and matches node', () => {
    for (let n = 0; n < 40; n++) {
      const data = new Uint8Array(nodeRandom(n))
      const enc = base64UrlEncode(data)
      expect(enc).toBe(Buffer.from(data).toString('base64url'))
      expect(enc).not.toMatch(/[+/=]/)
      expect(Array.from(base64UrlDecode(enc)!)).toEqual(Array.from(data))
    }
  })

  it('rejects characters outside the alphabet and impossible lengths', () => {
    expect(base64UrlDecode('ab+/')).toBeNull()
    expect(base64UrlDecode('a')).toBeNull()
  })
})

describe('PKCE', () => {
  it('reproduces the RFC 7636 appendix B vector', () => {
    expect(challengeFromVerifier('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    )
  })

  it('creates a valid verifier, a matching S256 challenge and a distinct state', () => {
    const p = createPkce(n => new Uint8Array(nodeRandom(n)))
    expect(isValidVerifier(p.verifier)).toBe(true)
    expect(p.verifier).toHaveLength(43)
    expect(p.challenge).toBe(createHash('sha256').update(p.verifier).digest('base64url'))
    expect(p.state).toHaveLength(22)
    expect(p.state).not.toBe(p.verifier)
  })

  it('never repeats', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) seen.add(createPkce(n => new Uint8Array(nodeRandom(n))).verifier)
    expect(seen.size).toBe(200)
  })

  it('refuses a random source that returns the wrong amount', () => {
    expect(() => createPkce(() => new Uint8Array(3))).toThrow(/random source/)
  })

  it('validates verifier shape', () => {
    expect(isValidVerifier('a'.repeat(42))).toBe(false)
    expect(isValidVerifier('a'.repeat(43))).toBe(true)
    expect(isValidVerifier('a'.repeat(129))).toBe(false)
    expect(isValidVerifier('a'.repeat(42) + '+')).toBe(false)
  })

  it('compares states in constant time semantics', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true)
    expect(constantTimeEqual('abc', 'abd')).toBe(false)
    expect(constantTimeEqual('abc', 'ab')).toBe(false)
  })

  it('webCryptoRandomBytes uses the platform source and refuses to degrade', () => {
    expect(webCryptoRandomBytes()(8)).toHaveLength(8)
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true })
    try {
      expect(() => webCryptoRandomBytes()(8)).toThrow(/secure random/)
    } finally {
      if (saved) Object.defineProperty(globalThis, 'crypto', saved)
    }
  })
})
