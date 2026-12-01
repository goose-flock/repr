// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { ASK_COACH_ENABLED, RETENTION_CONFIRMED, CONSENT_KEY, CONSENT_PROVIDER, CONSENT_TEXT, CONSENT_VERSION, consentValid, readConsent, writeConsent } from '../consent'

function kv() {
  const m = new Map<string, unknown>()
  return {
    m,
    get: async <T>(k: string, fb: T) => (m.has(k) ? (m.get(k) as T) : fb),
    set: async (k: string, v: unknown) => void m.set(k, v),
  }
}

describe('consent', () => {
  it('Ask coach is hidden until the consent wording is confirmed', () => {
    expect(ASK_COACH_ENABLED).toBe(RETENTION_CONFIRMED)
  })

  it('nothing stored means no consent, and nothing is pre-selected', async () => {
    expect(consentValid(await readConsent(kv()))).toBe(false)
  })

  it('yes is valid, no is not, and both are stored with a version and a time', async () => {
    const s = kv()
    await writeConsent(s, 'yes', 1000)
    expect(s.m.get(CONSENT_KEY)).toEqual({ v: 2, choice: 'yes', at: 1000, adult: true })
    expect(consentValid(await readConsent(s))).toBe(true)
    await writeConsent(s, 'no', 2000)
    expect(consentValid(await readConsent(s))).toBe(false)
  })

  it('is version 2 and a yes without the adult confirmation is not valid', async () => {
    expect(CONSENT_VERSION).toBe(2)
    const s = kv()
    s.m.set(CONSENT_KEY, { v: 2, choice: 'yes', at: 5 })
    expect(consentValid(await readConsent(s))).toBe(false)
    s.m.set(CONSENT_KEY, { v: 2, choice: 'yes', at: 5, adult: true })
    expect(consentValid(await readConsent(s))).toBe(true)
  })

  it('a no is stored without the adult confirmation', async () => {
    const s = kv()
    await writeConsent(s, 'no', 9)
    expect(s.m.get(CONSENT_KEY)).toEqual({ v: 2, choice: 'no', at: 9, adult: false })
  })

  it('a version 1 consent is asked again', async () => {
    const s = kv()
    s.m.set(CONSENT_KEY, { v: 1, choice: 'yes', at: 5, adult: true })
    expect(consentValid(await readConsent(s))).toBe(false)
  })

  it('an older consent version is asked again', async () => {
    const s = kv()
    s.m.set(CONSENT_KEY, { v: CONSENT_VERSION - 1, choice: 'yes', at: 5 })
    expect(consentValid(await readConsent(s))).toBe(false)
  })

  it('garbage in the store is no consent', async () => {
    const s = kv()
    for (const bad of ['yes', 7, { choice: 'maybe', v: 1, at: 1 }, { choice: 'yes' }]) {
      s.m.set(CONSENT_KEY, bad)
      expect(consentValid(await readConsent(s))).toBe(false)
    }
  })

  it('the words say what is sent, to whom, and that name and email are not', () => {
    const body = CONSENT_TEXT.body(CONSENT_PROVIDER)
    expect(body).toContain("doesn't send your name or email")
    expect(body).toContain(CONSENT_PROVIDER.provider)
    expect(body).toContain(CONSENT_PROVIDER.retention)
    expect(body).toContain('Goosie is an AI.')
    expect(body).toContain('the memories you kept')
    expect(body).toContain('workouts and runs')
    expect(body).toContain("The model runs at Amazon Web Services in the EU, reached through Vercel. Amazon and Vercel don't use it to train models and run under zero-retention terms; Vercel records only usage details such as token counts and timing. Anthropic, the model's maker, never receives it.")
    expect(CONSENT_TEXT.title).toBe('Goosie reads what you allow')
    expect(CONSENT_TEXT.age).toBe('Goosie is for people 18 and older.')
    expect(CONSENT_TEXT.yes).toBe("I'm 18 or older, start Goosie")
  })
})
