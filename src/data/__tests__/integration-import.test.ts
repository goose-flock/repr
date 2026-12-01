// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { importAuto, parseHevyCsv, parseStrongCsv } from '../import'
import { importSessions, inferMeasurement, syntheticExternalId, toKg } from '../import/toRepo'
import type { Session } from '../import/types'
import { setup } from './helpers'

const fx = (n: string) => readFileSync(join(__dirname, '../../../fixtures', n), 'utf8')

describe('importSessions (import into repositories)', () => {
  it('writes Strong sessions, converts lb to kg, creates unknown exercises as imported', async () => {
    const { repos } = await setup()
    const parsed = parseStrongCsv(fx('strong.csv'), { defaultUnit: 'lb' })
    const sum = await importSessions(repos, parsed.sessions, parsed.warnings)
    expect(sum.failed).toEqual([])
    expect(sum.created).toBe(parsed.sessions.length)
    expect(sum.exercisesCreated.length).toBeGreaterThan(0)
    const ex = await repos.exercises.findByName(sum.exercisesCreated[0]!)
    expect(ex?.source).toBe('imported')

    const list = await repos.sessions.list()
    expect(list).toHaveLength(parsed.sessions.length)
    const src = parsed.sessions.flatMap((s) => s.exercises).find((e) => e.sets.some((x) => x.weight))!
    const first = src.sets.find((x) => x.weight)!
    const full = await Promise.all((await repos.sessions.list()).map((s) => repos.sessions.get(s.id)))
    const stored = full.flatMap((s) => s!.exercises).find((e) => e.exerciseName.toLowerCase() === src.name.toLowerCase())!
    const kgs = stored.sets.map((s) => s.weightKg ?? s.addedLoadKg)
    expect(kgs).toContain(toKg(first.weight!, first.weightUnit))
  })

  it('is idempotent: a second import creates nothing and does not duplicate exercises', async () => {
    const { repos } = await setup()
    const parsed = parseHevyCsv(fx('hevy.csv'))
    const a = await importSessions(repos, parsed.sessions)
    const b = await importSessions(repos, parsed.sessions)
    expect(a.created).toBe(parsed.sessions.length)
    expect(b.created).toBe(0)
    expect(b.skipped).toBe(parsed.sessions.length)
    expect(b.exercisesCreated).toEqual([])
    expect(await repos.sessions.list()).toHaveLength(parsed.sessions.length)
  })

  it('imports Repr 1 data with its own external ids', async () => {
    const { repos } = await setup()
    const parsed = importAuto(fx('repr-v1-localstorage.json'))
    expect(parsed.sessions.length).toBeGreaterThan(0)
    const sum = await importSessions(repos, parsed.sessions, parsed.warnings)
    expect(sum.failed).toEqual([])
    expect(sum.created + sum.skipped).toBeLessThanOrEqual(parsed.sessions.length)
    expect(sum.created).toBeGreaterThan(0)
  })

  it('matches catalog exercises by alias instead of creating duplicates', async () => {
    const { repos } = await setup()
    await repos.exercises.importCatalog([{ id: 'bp', name: 'Barbell Bench Press', source: 'built-in', aliases: ['Bench Press (Barbell)'] }])
    const s: Session = {
      source: 'strong', name: 'Push', startedAt: 1_700_000_000_000,
      exercises: [{ name: 'Bench Press (Barbell)', sets: [{ kind: 'normal', weight: 100, weightUnit: 'kg', reps: 5 }] }],
    }
    const sum = await importSessions(repos, [s])
    expect(sum.exercisesCreated).toEqual([])
    const [row] = await repos.sessions.list()
    const stored = await repos.sessions.get(row!.id)
    expect(stored!.exercises[0]!.exerciseId).toBe('bp')
  })

  it('maps kinds, bodyweight load, duration and a missing external id', async () => {
    const { repos } = await setup()
    await repos.exercises.save({ name: 'Pull Up', measurementType: 'bodyweight_reps' })
    const s: Session = {
      source: 'hevy', name: 'Mixed', startedAt: 1_700_000_000_000, endedAt: 1_700_000_000_000 + 1_800_000,
      exercises: [
        { name: 'Pull Up', sets: [{ kind: 'normal', weight: 10, weightUnit: 'lb', reps: 5 }, { kind: 'failure', reps: 8 }] },
        { name: 'Plank', sets: [{ kind: 'warmup', durationSeconds: 60 }] },
        { name: 'Empty', sets: [] },
      ],
    }
    const sum = await importSessions(repos, [s])
    expect(sum.created).toBe(1)
    const [row] = await repos.sessions.list()
    const stored = (await repos.sessions.get(row!.id))!
    expect(stored.durationSec).toBe(1800)
    expect(stored!.exercises).toHaveLength(2)
    const pull = stored!.exercises[0]!
    expect(pull.measurementType).toBe('bodyweight_reps')
    expect(pull.sets[0]!.addedLoadKg).toBeCloseTo(4.536, 3)
    expect(pull.sets[1]!.note).toBe('to failure')
    expect(stored!.exercises[1]!.sets[0]!.kind).toBe('warmup')
    expect(syntheticExternalId(s)).toBe(syntheticExternalId({ ...s }))
  })

  it('reports a session that cannot be written and still imports the others', async () => {
    const { repos } = await setup()
    const ok: Session = { source: 'strong', name: 'A', startedAt: 2, exercises: [{ name: 'Squat', sets: [{ kind: 'normal', weight: 50, reps: 5 }] }] }
    const empty: Session = { source: 'strong', name: 'B', startedAt: 1, exercises: [] }
    const sum = await importSessions(repos, [ok, empty])
    expect(sum.created).toBe(1)
    expect(sum.warnings.some((w) => w.includes('"B"'))).toBe(true)
  })

  it('infers measurement from the sets', () => {
    expect(inferMeasurement([{ kind: 'normal', distanceM: 1000, durationSeconds: 300 }])).toBe('distance_and_duration')
    expect(inferMeasurement([{ kind: 'normal', durationSeconds: 30 }])).toBe('duration_only')
    expect(inferMeasurement([{ kind: 'normal', reps: 10 }])).toBe('bodyweight_reps')
    expect(inferMeasurement([{ kind: 'normal', weight: 5, reps: 10 }])).toBe('weight_and_reps')
  })
})
