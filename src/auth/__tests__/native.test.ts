// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { redirectSystemPath } from '../../app/+native-intent'
import { REDIRECT_HOST, REDIRECT_PATH, REDIRECT_URI } from '../config'
import { isAuthCallbackUrl } from '../native'

const app = JSON.parse(readFileSync(join(__dirname, '../../../app.json'), 'utf8')).expo

describe('redirect URI', () => {
  it('survives goose-auth\'s normalisation unchanged (it compares the normalised string with the registered one)', () => {
    expect(new URL(REDIRECT_URI).toString()).toBe(REDIRECT_URI)
  })

  it('is the https App Link on repr.gooseapps.eu', () => {
    expect(REDIRECT_URI).toBe('https://repr.gooseapps.eu/auth/callback')
    expect(new URL(REDIRECT_URI).host).toBe(REDIRECT_HOST)
    expect(new URL(REDIRECT_URI).pathname).toBe(REDIRECT_PATH)
  })
})

describe('app.json', () => {
  it('keeps the package id and drops the custom auth scheme', () => {
    expect(app.android.package).toBe('com.repr.app')
    const schemes: string[] = Array.isArray(app.scheme) ? app.scheme : [app.scheme]
    expect(schemes).toContain('repr')
    expect(schemes).not.toContain('com.repr.app')
  })

  it('has exactly one verified https intent filter for the callback, with an exact path', () => {
    const verified = (app.android.intentFilters ?? []).filter((f: { autoVerify?: boolean }) => f.autoVerify)
    expect(verified).toHaveLength(1)
    const f = verified[0]
    expect(f.action).toBe('VIEW')
    expect([...f.category].sort()).toEqual(['BROWSABLE', 'DEFAULT'])
    expect(f.data).toHaveLength(1)
    const d = f.data[0]
    expect(d.scheme).toBe('https')
    expect(d.host).toBe(new URL(REDIRECT_URI).host)
    expect(d.path).toBe(new URL(REDIRECT_URI).pathname)
    expect(d).not.toHaveProperty('pathPrefix')
    expect(d).not.toHaveProperty('pathPattern')
  })
})

describe('deep link recognition', () => {
  it('matches the callback with a query, and with an upper-case host', () => {
    expect(isAuthCallbackUrl('https://repr.gooseapps.eu/auth/callback?code=a&state=b')).toBe(true)
    expect(isAuthCallbackUrl('https://REPR.gooseapps.eu/auth/callback?code=a')).toBe(true)
  })
  it('rejects everything else, including other schemes, hosts and look-alike paths', () => {
    expect(isAuthCallbackUrl('http://repr.gooseapps.eu/auth/callback')).toBe(false)
    expect(isAuthCallbackUrl('https://repr.gooseapps.eu.evil.example/auth/callback')).toBe(false)
    expect(isAuthCallbackUrl('https://auth.gooseapps.eu/auth/callback')).toBe(false)
    expect(isAuthCallbackUrl('https://repr.gooseapps.eu/auth/callbackx')).toBe(false)
    expect(isAuthCallbackUrl('https://repr.gooseapps.eu/auth/callback/extra')).toBe(false)
    expect(isAuthCallbackUrl('https://repr.gooseapps.eu/auth/direct/callback')).toBe(false)
    expect(isAuthCallbackUrl('com.repr.app://auth/callback')).toBe(false)
    expect(isAuthCallbackUrl('repr://auth/callback')).toBe(false)
  })
})

describe('expo-router native intent', () => {
  it('keeps the router where it is for the auth callback and passes other paths through', () => {
    expect(redirectSystemPath({ path: 'https://repr.gooseapps.eu/auth/callback?code=a&state=b', initial: false })).toBeNull()
    expect(redirectSystemPath({ path: 'https://repr.gooseapps.eu/auth/callback?code=a&state=b', initial: true })).toBeNull()
    expect(redirectSystemPath({ path: '/plan/3', initial: false })).toBe('/plan/3')
  })
})
