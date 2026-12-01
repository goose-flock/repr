// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { validateSessionFinished } from '@goose/flock-events'
import type { Session, SessionExercise, SessionSet } from '../../data/repo/session'
import { buildSessionFinished, fingerprintOf, localDay, type ExerciseFacts } from '../sessionFinished'

const T0 = Date.UTC(2026, 10, 9, 18, 0)
const O = { now: T0 + 4_000_000, tzOffsetMin: 0 }

const set = (o: Partial<SessionSet> = {}): SessionSet => ({
  id: `s${Math.random()}`, sessionExerciseId: 'x', position: 0, kind: 'work', assumed: false, completedAt: T0 + 60_000, ...o,
})
const ex = (exerciseId: string, sets: SessionSet[], measurementType: SessionExercise['measurementType'] = 'weight_and_reps'): SessionExercise => ({
  id: `x-${exerciseId}`, sessionId: 'ses_1', blockPosition: 0, blockType: 'straight', position: 0, exerciseId,
  exerciseName: exerciseId, measurementType, sets,
})
const session = (exercises: SessionExercise[], o: Partial<Session> = {}): Session => ({
  id: 'ses_1', name: 'Push day', startedAt: T0, completedAt: T0 + 3_600_000, durationSec: 3500, source: 'app', exercises, prs: [], ...o,
})
const facts = (o: Record<string, ExerciseFacts>) => new Map(Object.entries(o))
const STRENGTH = facts({ bench: { category: 'strength' }, squat: { category: 'strength' } })

function built(s: Session, f = STRENGTH) {
  const ev = buildSessionFinished(s, f, O)
  expect(ev).not.toBeNull()
  expect(validateSessionFinished(ev).ok).toBe(true)
  return ev!
}

describe('buildSessionFinished: what counts', () => {
  it('gives null for a session still in progress', () => {
    expect(buildSessionFinished(session([ex('bench', [set({ reps: 5 })])], { completedAt: undefined }), STRENGTH, O)).toBeNull()
  })
  it('gives null when no set was completed (warm-ups and unticked sets do not count)', () => {
    expect(buildSessionFinished(session([]), STRENGTH, O)).toBeNull()
    expect(buildSessionFinished(session([ex('bench', [set({ completedAt: undefined, reps: 5 }), set({ kind: 'warmup', reps: 5 })])]), STRENGTH, O)).toBeNull()
  })
})

describe('kind', () => {
  it('strength: every exercise with a completed set is strength', () => {
    expect(built(session([ex('bench', [set({ reps: 5, weightKg: 60 })]), ex('squat', [set({ reps: 5, weightKg: 80 })])])).kind).toBe('strength')
  })
  it('an exercise with no completed set does not change the kind', () => {
    const f = facts({ bench: { category: 'strength' }, bike: { category: 'cardio' } })
    expect(built(session([ex('bench', [set({ reps: 5, weightKg: 60 })]), ex('bike', [set({ completedAt: undefined })])]), f).kind).toBe('strength')
  })
  it('cardio with distance and duration and a distance is a run', () => {
    const f = facts({ run: { category: 'cardio', measurementType: 'distance_and_duration' } })
    expect(built(session([ex('run', [set({ distanceM: 5000, durationSec: 1800 })], 'distance_and_duration')]), f).kind).toBe('run')
  })
  it('cardio with no distance, or not distance-and-duration, is conditioning', () => {
    const f = facts({ run: { category: 'cardio', measurementType: 'distance_and_duration' }, rope: { category: 'cardio', measurementType: 'duration_only' } })
    expect(built(session([ex('run', [set({ durationSec: 1800 })], 'distance_and_duration')]), f).kind).toBe('conditioning')
    expect(built(session([ex('rope', [set({ durationSec: 600 })], 'duration_only')]), f).kind).toBe('conditioning')
    const mixedCardio = facts({ run: { category: 'cardio', measurementType: 'distance_and_duration' }, rope: { category: 'cardio', measurementType: 'duration_only' } })
    expect(built(session([ex('run', [set({ distanceM: 1000, durationSec: 300 })], 'distance_and_duration'), ex('rope', [set({ durationSec: 600 })], 'duration_only')]), mixedCardio).kind).toBe('conditioning')
  })
  it('flexibility is mobility', () => {
    const f = facts({ stretch: { category: 'flexibility' } })
    expect(built(session([ex('stretch', [set({ durationSec: 60 })], 'duration_only')]), f).kind).toBe('mobility')
  })
  it('anything mixed, and an unknown category, is mixed', () => {
    const f = facts({ bench: { category: 'strength' }, bike: { category: 'cardio' }, odd: { category: 'other' } })
    expect(built(session([ex('bench', [set({ reps: 5 })]), ex('bike', [set({ durationSec: 600 })], 'duration_only')]), f).kind).toBe('mixed')
    expect(built(session([ex('odd', [set({ reps: 5 })])]), f).kind).toBe('mixed')
    expect(built(session([ex('missing', [set({ reps: 5 })])]), f).kind).toBe('mixed')
  })
  it('a session imported from runr is a run', () => {
    const f = facts({ run: { category: 'cardio' } })
    expect(built(session([ex('run', [set({ distanceM: 5000, durationSec: 1800 })], 'distance_and_duration')], { source: 'runr', externalId: 'r1' }), f).kind).toBe('run')
  })
})

describe('numbers', () => {
  it('volume is reps x (weight + added load) over completed work sets, and is left out when 0', () => {
    const ev = built(session([ex('bench', [
      set({ reps: 5, weightKg: 60 }), set({ reps: 5, weightKg: 60, addedLoadKg: 10 }), set({ reps: 10 }),
      set({ reps: 5, weightKg: 200, kind: 'warmup' }), set({ reps: 5, weightKg: 200, completedAt: undefined }),
    ])]))
    expect(ev.volumeKg).toBe(5 * 60 + 5 * 70 + 0)
    expect(ev.setsCompleted).toBe(3)
    expect(built(session([ex('bench', [set({ reps: 10 })])])).volumeKg).toBeUndefined()
  })
  it('distance is summed and left out when 0', () => {
    const f = facts({ run: { category: 'cardio' } })
    const ev = built(session([ex('run', [set({ distanceM: 2500.4 }), set({ distanceM: 2500 })], 'distance_and_duration')]), f)
    expect(ev.distanceM).toBe(5000)
    expect(built(session([ex('bench', [set({ reps: 5, weightKg: 5 })])])).distanceM).toBeUndefined()
  })
  it('avgRpe is the mean of the set RPEs to one decimal, and left out when there are none', () => {
    expect(built(session([ex('bench', [set({ reps: 5, rpe: 7 }), set({ reps: 5, rpe: 8 }), set({ reps: 5, rpe: 8 }), set({ reps: 5 })])])).avgRpe).toBe(7.7)
    expect(built(session([ex('bench', [set({ reps: 5 })])])).avgRpe).toBeUndefined()
  })
  it('duration comes from durationSec, else from the timestamps; at least 1 minute, under 24 hours', () => {
    const one = [ex('bench', [set({ reps: 5 })])]
    expect(built(session(one, { durationSec: 3600 })).durationMin).toBe(60)
    expect(built(session(one, { durationSec: undefined, completedAt: T0 + 45 * 60_000 })).durationMin).toBe(45)
    expect(built(session(one, { durationSec: 10 })).durationMin).toBe(1)
    expect(built(session(one, { durationSec: 99 * 3600 })).durationMin).toBeLessThan(24 * 60)
  })
  it('date is the local day of the start; feel and title come along (title capped at 120)', () => {
    const one = [ex('bench', [set({ reps: 5 })])]
    // 23:30 UTC on the 9th is already the 10th at +120 minutes
    const late = Date.UTC(2026, 10, 9, 23, 30)
    expect(localDay(late, 0)).toBe('2026-11-09')
    expect(localDay(late, 120)).toBe('2026-11-10')
    expect(built(session(one, { startedAt: late, completedAt: late + 3_600_000 })).date).toBe('2026-11-09')
    const ev = buildSessionFinished(session(one, { startedAt: late, completedAt: late + 3_600_000, feel: 'right', name: 'x'.repeat(200) }), STRENGTH, { now: late, tzOffsetMin: 120 })
    expect(ev).toMatchObject({ date: '2026-11-10', feel: 'right' })
    expect(ev!.title).toHaveLength(120)
  })
})

describe('origin', () => {
  const one = [ex('bench', [set({ reps: 5 })])]
  it('is set for a session imported from another app', () => {
    expect(built(session(one, { source: 'runr', externalId: 'run-9' })).origin).toEqual({ source: 'runr', externalId: 'run-9' })
  })
  it('is left out for a session made in the app, and for an import with no external id', () => {
    expect(built(session(one)).origin).toBeUndefined()
    expect(built(session(one, { source: 'strong' })).origin).toBeUndefined()
  })
})

describe('id and fingerprint', () => {
  const base = () => session([ex('bench', [set({ reps: 5, weightKg: 60 })])])
  it('the same facts give the same id, even when built later', () => {
    const a = built(base())
    const b = buildSessionFinished(base(), STRENGTH, { now: O.now + 999_999, tzOffsetMin: 0 })!
    expect(b.id).toBe(a.id)
    expect(a.id).toBe(`repr:session:ses_1:${fingerprintOf(a)}`)
  })
  it('an edit gives a new id with the same sessionId', () => {
    const a = built(base())
    const edited = built(session([ex('bench', [set({ reps: 5, weightKg: 62.5 })])]))
    expect(edited.sessionId).toBe(a.sessionId)
    expect(edited.id).not.toBe(a.id)
    expect(fingerprintOf(edited)).not.toBe(fingerprintOf(a))
    expect(built(session([ex('bench', [set({ reps: 5, weightKg: 60 })])], { feel: 'too_hard' })).id).not.toBe(a.id)
  })
  it('every event passes validateSessionFinished', () => {
    for (const s of [base(), session([ex('bench', [set({ reps: 5 })])], { source: 'runr', externalId: 'r' })]) {
      expect(validateSessionFinished(built(s))).toMatchObject({ ok: true })
    }
  })
})
