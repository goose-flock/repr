// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { KNOWN_CERTS, PUBLIC_DEBUG_CERT_SHA256, acceptKey, checkSender } from '../trust'
import { KV_ACCEPTED, KV_PENDING, MAX_PENDING, acceptHeld, declineHeld, heldEvents, receiveFromLink, receiveFromSender, shownSender } from '../inbox'
import { RUNR_PACKAGE } from '../runPlanned'
import { encodePayload } from '@goose/flock-events'
import { DAY, MON, runCompleted, world } from './world'

const CERT = 'ab'.repeat(32)
const OTHER = 'cd'.repeat(32)
const runr = { packageName: RUNR_PACKAGE, certSha256: CERT }
/** The kit's `checkSender` against Repr's own table of senders (the check itself is tested in the kit). */
const check = (s: Parameters<typeof checkSender>[0], accepted: readonly string[], known = KNOWN_CERTS) => checkSender(s, accepted, known)

describe('checkSender', () => {
  it('knows runr by package and certificate', () => {
    const known = { [RUNR_PACKAGE]: [CERT] }
    expect(check(runr, [], known)).toEqual({ ok: true, how: 'known' })
    expect(check({ ...runr, certSha256: CERT.toUpperCase() }, [], known)).toEqual({ ok: true, how: 'known' })
  })
  it('refuses every other package and a missing or malformed certificate', () => {
    expect(check({ packageName: 'com.evil.app', certSha256: CERT }, [])).toEqual({ ok: false, reason: 'unknown-sender' })
    expect(check({ packageName: null, certSha256: CERT }, [])).toEqual({ ok: false, reason: 'unknown-sender' })
    expect(check({ packageName: RUNR_PACKAGE, certSha256: null }, [])).toEqual({ ok: false, reason: 'no-certificate' })
    expect(check({ packageName: RUNR_PACKAGE, certSha256: 'abc' }, [])).toEqual({ ok: false, reason: 'no-certificate' })
  })
  it('asks once for a build with an unknown certificate, and remembers the exact certificate', () => {
    expect(check(runr, [])).toEqual({ ok: false, reason: 'needs-accept', packageName: RUNR_PACKAGE, certSha256: CERT })
    expect(check(runr, [acceptKey(RUNR_PACKAGE, CERT)])).toEqual({ ok: true, how: 'accepted' })
    expect(check({ ...runr, certSha256: OTHER }, [acceptKey(RUNR_PACKAGE, CERT)])).toMatchObject({ ok: false, reason: 'needs-accept' })
  })
})

describe('the public React Native debug certificate', () => {
  it('is the debug keystore certificate (SHA-256, lowercase hex)', () => {
    expect(PUBLIC_DEBUG_CERT_SHA256).toBe('fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c')
  })
  it('is never in KNOWN_CERTS, for any package, in any spelling', () => {
    for (const [pkg, certs] of Object.entries(KNOWN_CERTS)) {
      const spelled = certs.map((c) => c.toLowerCase().replace(/[:\s]/g, ''))
      expect(spelled, pkg).not.toContain(PUBLIC_DEBUG_CERT_SHA256)
    }
    expect(KNOWN_CERTS[RUNR_PACKAGE]).toEqual([])
  })
  it('checkSender does not trust it even when someone lists it', () => {
    const known = { [RUNR_PACKAGE]: [PUBLIC_DEBUG_CERT_SHA256] }
    const debug = { packageName: RUNR_PACKAGE, certSha256: PUBLIC_DEBUG_CERT_SHA256 }
    expect(check(debug, [], known)).toEqual({ ok: false, reason: 'needs-accept', packageName: RUNR_PACKAGE, certSha256: PUBLIC_DEBUG_CERT_SHA256 })
    expect(check({ ...debug, certSha256: PUBLIC_DEBUG_CERT_SHA256.toUpperCase() }, [], known)).toMatchObject({ ok: false, reason: 'needs-accept' })
    // the person may still accept that one build, once
    expect(check(debug, [acceptKey(RUNR_PACKAGE, PUBLIC_DEBUG_CERT_SHA256)], known)).toEqual({ ok: true, how: 'accepted' })
  })
})

describe('the flock-link path', () => {
  const planned = { ref: 'coach:2026-11-10', kind: 'easy' as const, zone: 2 as const, durationSec: 1800 }
  const json = (id: string) => JSON.stringify(runCompleted(id, MON + DAY + 3_600_000, { planned }))

  it('holds the first event from an unknown runr build until the person accepts, then imports it and trusts the build', async () => {
    const w = await world()
    const deps = { repos: w.repos, coach: w.coach }
    const r = await receiveFromSender(json('run-1'), runr, deps, 1000)
    expect(r.kind).toBe('needs-accept')
    expect(await w.repos.sessions.list({ limit: 5 })).toHaveLength(0)
    expect(await heldEvents(w.repos.kv)).toMatchObject([{ packageName: RUNR_PACKAGE, certSha256: CERT }])

    const done = await acceptHeld(deps)
    expect(done).toMatchObject([{ kind: 'imported', created: true, coach: true }])
    expect(await heldEvents(w.repos.kv)).toEqual([])
    expect(await w.repos.kv.get(KV_ACCEPTED, [])).toEqual([acceptKey(RUNR_PACKAGE, CERT)])

    // the next report from the same build goes straight in
    expect(await receiveFromSender(json('run-2'), runr, deps, 2000)).toMatchObject({ kind: 'imported', created: true })
    expect(await w.repos.sessions.list({ limit: 5 })).toHaveLength(2)
  })

  it('declining drops the held event and asks again next time', async () => {
    const w = await world()
    const deps = { repos: w.repos, coach: w.coach }
    await receiveFromSender(json('run-1'), runr, deps, 1000)
    await declineHeld(w.repos.kv)
    expect(await acceptHeld(deps)).toEqual([])
    expect(await heldEvents(w.repos.kv)).toEqual([])
    expect(await w.repos.kv.get(KV_PENDING, null)).toBeNull()
    expect((await receiveFromSender(json('run-1'), runr, deps, 3000)).kind).toBe('needs-accept')
  })

  it('keeps every run that arrives before the person answers, and one Accept takes them all in, oldest first', async () => {
    const w = await world()
    const deps = { repos: w.repos, coach: w.coach }
    await receiveFromSender(json('run-1'), runr, deps, 1000)
    const second = await receiveFromSender(json('run-2'), runr, deps, 2000)
    const third = await receiveFromSender(json('run-3'), runr, deps, 3000)
    expect(third).toMatchObject({ kind: 'needs-accept' })
    expect(second.kind === 'needs-accept' && second.held.map((h) => h.at)).toEqual([1000, 2000])
    expect((await heldEvents(w.repos.kv)).map((h) => h.at)).toEqual([1000, 2000, 3000])
    expect(await w.repos.sessions.list({ limit: 5 })).toHaveLength(0)

    const done = await acceptHeld(deps)
    expect(done.map((r) => r.kind)).toEqual(['imported', 'imported', 'imported'])
    expect(await w.repos.sessions.list({ limit: 5 })).toHaveLength(3)
    expect(await w.repos.kv.get(KV_ACCEPTED, [])).toEqual([acceptKey(RUNR_PACKAGE, CERT)])
    expect(await heldEvents(w.repos.kv)).toEqual([])
  })

  it('holds the same event once, and at most MAX_PENDING (the newest)', async () => {
    const w = await world()
    const deps = { repos: w.repos, coach: w.coach }
    await receiveFromSender(json('run-1'), runr, deps, 1)
    await receiveFromSender(json('run-1'), runr, deps, 2)
    expect(await heldEvents(w.repos.kv)).toHaveLength(1)
    for (let i = 2; i <= MAX_PENDING + 5; i++) await receiveFromSender(json(`run-${i}`), runr, deps, i * 10)
    const held = await heldEvents(w.repos.kv)
    expect(held).toHaveLength(MAX_PENDING)
    expect(held[0]!.eventJson).toBe(json('run-6'))
    expect(held[MAX_PENDING - 1]!.eventJson).toBe(json(`run-${MAX_PENDING + 5}`))
  })

  it('"Not now" drops all of them', async () => {
    const w = await world()
    const deps = { repos: w.repos, coach: w.coach }
    await receiveFromSender(json('run-1'), runr, deps, 1)
    await receiveFromSender(json('run-2'), runr, deps, 2)
    await declineHeld(w.repos.kv)
    expect(await heldEvents(w.repos.kv)).toEqual([])
    expect(await w.repos.sessions.list({ limit: 5 })).toHaveLength(0)
  })

  it('reads the single value an older build stored, and ignores junk', async () => {
    const w = await world()
    const old = { eventJson: json('run-1'), packageName: RUNR_PACKAGE, certSha256: CERT, at: 5 }
    await w.repos.kv.set(KV_PENDING, old)
    expect(await heldEvents(w.repos.kv)).toEqual([old])
    await w.repos.kv.set(KV_PENDING, [old, { nope: true }, 7, null])
    expect(await heldEvents(w.repos.kv)).toEqual([old])
    await w.repos.kv.set(KV_PENDING, 'garbage')
    expect(await heldEvents(w.repos.kv)).toEqual([])
    await w.repos.kv.set(KV_PENDING, [old])
    expect(await acceptHeld({ repos: w.repos, coach: w.coach })).toMatchObject([{ kind: 'imported', created: true }])
  })

  it('Accept stores only the certificate of the sender the question showed, and keeps the other sender held (N2)', async () => {
    const w = await world()
    const deps = { repos: w.repos, coach: w.coach }
    const other = { packageName: RUNR_PACKAGE, certSha256: OTHER }
    await receiveFromSender(json('run-1'), runr, deps, 1000)
    await receiveFromSender(json('run-2'), other, deps, 2000)
    const held = await heldEvents(w.repos.kv)
    expect(shownSender(held)).toEqual({ packageName: RUNR_PACKAGE, certSha256: OTHER })
    const done = await acceptHeld(deps, shownSender(held))
    expect(done).toMatchObject([{ kind: 'imported' }])
    expect(await w.repos.kv.get(KV_ACCEPTED, [])).toEqual([acceptKey(RUNR_PACKAGE, OTHER)])
    // the first sender was never accepted: its run is still held and asks again
    expect((await heldEvents(w.repos.kv)).map((h) => h.certSha256)).toEqual([CERT])
    expect(await w.repos.sessions.list({ limit: 5 })).toHaveLength(1)
  })

  it('"Not now" drops only the shown sender\'s runs', async () => {
    const w = await world()
    const deps = { repos: w.repos, coach: w.coach }
    await receiveFromSender(json('run-1'), runr, deps, 1000)
    await receiveFromSender(json('run-2'), { packageName: RUNR_PACKAGE, certSha256: OTHER }, deps, 2000)
    await declineHeld(w.repos.kv, { packageName: RUNR_PACKAGE, certSha256: OTHER })
    expect((await heldEvents(w.repos.kv)).map((h) => h.certSha256)).toEqual([CERT])
    await declineHeld(w.repos.kv, null) // no question was showing: nothing is dropped
    expect(await heldEvents(w.repos.kv)).toHaveLength(1)
  })

  it('an Accept that overlaps a drain loses no run: the event that arrives meanwhile stays held (S7)', async () => {
    const w = await world()
    const deps = { repos: w.repos, coach: w.coach }
    await receiveFromSender(json('run-1'), runr, deps, 1000)
    const accepting = acceptHeld(deps)
    const arriving = receiveFromSender(json('run-2'), runr, deps, 2000)
    await Promise.all([accepting, arriving])
    // run-2 either came in as a trusted run (the Accept won) or is still held: it is never gone
    const imported = await w.repos.sessions.list({ limit: 5 })
    const held = await heldEvents(w.repos.kv)
    expect(imported.length + held.length).toBe(2)
    expect(await w.repos.kv.get(KV_ACCEPTED, [])).toEqual([acceptKey(RUNR_PACKAGE, CERT)])
  })

  it('never remembers or imports a held entry from a package Repr does not know', async () => {
    const w = await world()
    const deps = { repos: w.repos, coach: w.coach }
    await w.repos.kv.set(KV_PENDING, [{ eventJson: json('run-1'), packageName: 'com.evil.app', certSha256: CERT, at: 1 }])
    expect(await acceptHeld(deps)).toEqual([])
    expect(await w.repos.kv.get(KV_ACCEPTED, [])).toEqual([])
    expect(await w.repos.sessions.list({ limit: 5 })).toHaveLength(0)
  })

  it('a debug-signed runr is never trusted without the person: the debug certificate always asks', async () => {
    const w = await world()
    const deps = { repos: w.repos, coach: w.coach }
    const debug = { packageName: RUNR_PACKAGE, certSha256: PUBLIC_DEBUG_CERT_SHA256 }
    expect((await receiveFromSender(json('run-1'), debug, deps, 1)).kind).toBe('needs-accept')
    expect(await w.repos.sessions.list({ limit: 5 })).toHaveLength(0)
  })

  it('refuses another app, an unnamed sender and a sender with no readable certificate, and imports nothing', async () => {
    const w = await world()
    const deps = { repos: w.repos, coach: w.coach }
    expect(await receiveFromSender(json('run-1'), { packageName: 'com.evil.app', certSha256: CERT }, deps, 1)).toEqual({ kind: 'refused', reason: 'unknown-sender' })
    expect(await receiveFromSender(json('run-1'), { packageName: null, certSha256: null }, deps, 1)).toEqual({ kind: 'refused', reason: 'unknown-sender' })
    expect(await receiveFromSender(json('run-1'), { packageName: RUNR_PACKAGE, certSha256: null }, deps, 1)).toEqual({ kind: 'refused', reason: 'no-certificate' })
    expect(await heldEvents(w.repos.kv)).toEqual([])
    expect(await w.repos.sessions.list({ limit: 5 })).toHaveLength(0)
  })

  it('a trusted sender with a broken extra is invalid, not a crash', async () => {
    const w = await world()
    await w.repos.kv.set(KV_ACCEPTED, [acceptKey(RUNR_PACKAGE, CERT)])
    expect(await receiveFromSender('{not json', runr, { repos: w.repos, coach: w.coach }, 1)).toMatchObject({ kind: 'invalid' })
  })
})

describe('the deep link repr://runr/report?e=', () => {
  it('decodes, validates and imports; anything unreadable is invalid', async () => {
    const w = await world()
    const deps = { repos: w.repos, coach: w.coach }
    const enc = encodePayload(runCompleted('run-1', MON))
    if (!enc.ok) throw new Error('too large')
    expect(await receiveFromLink(enc.payload, deps)).toMatchObject({ kind: 'imported', created: true })
    expect(await receiveFromLink('!!!', deps)).toMatchObject({ kind: 'invalid' })
    expect(await receiveFromLink(undefined, deps)).toMatchObject({ kind: 'invalid' })
  })
})
