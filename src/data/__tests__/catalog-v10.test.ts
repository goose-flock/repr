// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import v9 from '../../../assets/catalog/exercises.v9.json'
import { clean } from '../../../scripts/catalog/clean.ts'
import { bundledCatalog, BUNDLED_CATALOG_VERSION } from '../catalog/bundled'
import { seedBundledCatalog } from '../catalog/firstLaunch'
import { LADDERS } from '../catalog/ladders'
import { Catalog, parseCatalog } from '../catalog/loader'
import { mapMeasurement, seedExercises } from '../catalog/seed'
import { openMemoryDb } from '../testDb'
import { createRepos } from '../repo'

const v10 = parseCatalog(bundledCatalog())
const active = v10.exercises.filter((e) => e.status === 'active')
const byId = new Map(v10.exercises.map((e) => [e.id, e]))
const ex = (id: string) => byId.get(id)!

describe('v10 catalog is the deterministic output of clean.ts', () => {
  it('ships as the bundled snapshot', () => {
    expect(BUNDLED_CATALOG_VERSION).toBe(10)
    expect(v10.version).toBe(10)
  })
  it('matches clean(v9) exactly and cleaning is reproducible', () => {
    const { searchIndex: _drop, ...rest } = v9 as Record<string, unknown>
    const a = clean(structuredClone(rest)).payload
    const b = clean(structuredClone(rest)).payload
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    expect(JSON.parse(JSON.stringify(a))).toEqual(bundledCatalog())
  })
  it('drops no id; only deprecates', () => {
    for (const old of v9.exercises) expect(byId.has(old.id), old.id).toBe(true)
    const dep = v10.exercises.filter((e) => e.status === 'deprecated')
    expect(dep.length).toBeGreaterThan(0)
    for (const d of dep) expect(byId.has(d.metadata.mergedInto!), d.id).toBe(true)
  })
  it('keeps the entry shape clean', () => {
    for (const e of active) {
      expect(e.muscleTargets.length, e.id).toBeGreaterThan(0)
      expect(e.secondaryMuscleTargets.filter((m) => e.muscleTargets.includes(m)), e.id).toEqual([])
      expect(mapMeasurement(e.measurementType), e.id).toBe(e.measurementType)
      expect(e.metadata.isBodyweightTracked, e.id).toBe(e.measurementType === 'bodyweight_reps')
      expect(e.metadata.movementPattern, e.id).toBeTruthy()
      expect(e.aliases.map((a) => a.toLowerCase()), e.id).not.toContain(e.name.toLowerCase())
    }
  })
  it('flags every added entry as source "builtin" and nothing else', () => {
    const v9ids = new Set(v9.exercises.map((e) => e.id))
    for (const e of v10.exercises) expect(e.source, e.id).toBe(v9ids.has(e.id) ? 'built-in' : 'builtin')
  })
})

describe('every ladder step exists in the catalog', () => {
  it('resolves to an active entry', () => {
    for (const l of LADDERS) for (const st of l.steps) {
      expect(st.catalogId, `${l.id}/${st.key}`).toBeTruthy()
      expect(ex(st.catalogId!)?.status, `${l.id}/${st.key}`).toBe('active')
    }
  })
  it('puts an exercise in one ladder only and keeps step keys unique', () => {
    const ids = LADDERS.flatMap((l) => l.steps.map((s) => s.catalogId))
    expect(new Set(ids).size).toBe(ids.length)
    const keys = LADDERS.flatMap((l) => l.steps.map((s) => s.key))
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('the hybrid athlete movements are tracked the right way', () => {
  const cat = new Catalog(v10)
  it('jump rope', () => {
    expect(ex('rope-jumping').measurementType).toBe('duration_only')
    expect(ex('step:double-under').measurementType).toBe('bodyweight_reps')
    expect(cat.search({ text: 'skipping rope' })[0]?.exercise.id).toBe('rope-jumping')
    expect(cat.search({ text: 'double unders' })[0]?.exercise.id).toBe('step:double-under')
  })
  it('handstand push-up and progressions', () => {
    expect(ex('handstand-push-ups').measurementType).toBe('bodyweight_reps')
    expect(ex('handstand-push-ups').muscleTargets).toContain('triceps')
    expect(ex('step:wall-handstand-hold').measurementType).toBe('duration_only')
    expect(cat.search({ text: 'hspu' })[0]?.exercise.id).toBe('handstand-push-ups')
    for (const id of ['step:pike-push-up', 'step:elevated-pike-push-up', 'step:wall-walk', 'step:negative-hspu']) expect(ex(id)).toBeTruthy()
  })
  it('rings', () => {
    expect(ex('ring-dips').equipment).toBe('rings or straps')
    for (const id of ['step:ring-row', 'step:ring-pull-up', 'step:ring-push-up', 'step:ring-support-hold', 'step:ring-muscle-up']) expect(ex(id).equipment).toMatch(/rings/)
    expect(cat.search({ text: 'ring pull up' })[0]?.exercise.id).toBe('step:ring-pull-up')
  })
  it('squats incl. pistol, and ab work', () => {
    expect(ex('step:pistol-squat').metadata.isUnilateral).toBe(true)
    expect(ex('step:pistol-squat').measurementType).toBe('bodyweight_reps')
    expect(ex('bodyweight-squat').measurementType).toBe('bodyweight_reps')
    expect(ex('plank').measurementType).toBe('duration_only')
    for (const id of ['l-sit', 'v-up', 'hanging-knee-raise', 'step:toes-to-bar', 'dragon-flag']) expect(ex(id).metadata.movementPattern).toBe('core')
  })
  it('running and carries', () => {
    expect(ex('running-laps').measurementType).toBe('distance_and_duration')
    expect(mapMeasurement(ex('running-outdoor').measurementType)).toBe('distance_and_duration')
    expect(ex('suitcase-carry').metadata.movementPattern).toBe('carry')
  })
  it('covers every movement pattern a coach needs', () => {
    const have = new Set(active.map((e) => e.metadata.movementPattern))
    for (const p of ['push-horizontal', 'push-vertical', 'pull-horizontal', 'pull-vertical', 'squat', 'lunge', 'hinge', 'carry', 'core', 'conditioning']) expect(have.has(p), p).toBe(true)
  })
})

describe('bodyweight movements are logged as bodyweight', () => {
  it('pull-ups, chin-ups, dips and hanging work', () => {
    for (const id of ['pullups', 'chin-up', 'scapular-pull-up', 'v-bar-pullup', 'wide-grip-rear-pull-up', 'hanging-leg-raise', 'hanging-pike', 'bench-dips']) {
      expect(ex(id).measurementType, id).toBe('bodyweight_reps')
    }
    for (const e of active) if (/(^|-)(pull-?ups?|chin-?ups?)(-|$)/.test(e.id) && e.equipmentType === 'none') expect(e.measurementType, e.id).toBe('bodyweight_reps')
  })
  it('movement pattern overrides', () => {
    expect(ex('thigh-abductor').metadata.movementPattern).toBe('isolation')
    expect(ex('kettlebell-pirate-ships').metadata.movementPattern).not.toBe('push-vertical')
  })
})

describe('upgrade from v9', () => {
  it('drops stale ladder membership and remaps references to retired duplicates', async () => {
    const repos = createRepos(await openMemoryDb())
    await seedExercises(repos.exercises, new Catalog(parseCatalog(v9)))
    await repos.exercises.createLadder('Old', ['kettlebell-pistol-squat', 'pullups'], 'squat-to-pistol')
    const dup = 'front-cone-hops-or-hurdle-hops'
    const into = ex(dup).metadata.mergedInto!
    await seedBundledCatalog(repos.exercises)
    const lad = await repos.exercises.ladderOf('step:pistol-squat')
    const idx = lad!.steps.map((s) => s.ladderStep)
    expect(new Set(idx).size).toBe(idx.length)
    expect(lad!.steps.map((s) => s.id)).not.toContain('kettlebell-pistol-squat')
    expect((await repos.exercises.get(into))).not.toBeNull()
    expect((await repos.exercises.findByName('Pullups'))?.id).toBe('pullups')
  })
  it('keeps a plan row that used a retired id resolvable via remap', async () => {
    const db = await openMemoryDb()
    const repos = createRepos(db)
    await seedExercises(repos.exercises, new Catalog(parseCatalog(v9)))
    const dup = 'front-cone-hops-or-hurdle-hops'
    const into = ex(dup).metadata.mergedInto!
    const now = Date.now()
    await db.run(`INSERT INTO session(id, name, started_at, source, updated_at, deleted) VALUES ('s1','t',?,'app',?,0)`, [now, now])
    await db.run(`INSERT INTO session_exercise(id, session_id, position, exercise_id, exercise_name, measurement_type, updated_at, deleted) VALUES ('sx1','s1',0,?,?,'weight_and_reps',?,0)`, [dup, 'x', now])
    await seedBundledCatalog(repos.exercises)
    const r = await db.get<{ exercise_id: string }>('SELECT exercise_id FROM session_exercise WHERE id=?', ['sx1'])
    expect(r?.exercise_id).toBe(into)
  })

  it('installs v10 over a v9 install, retires duplicates, keeps one row per ladder step', async () => {
    const repos = createRepos(await openMemoryDb())
    await seedExercises(repos.exercises, new Catalog(parseCatalog(v9)))
    expect(await repos.exercises.catalogVersion()).toBe(9)
    const dup = 'front-cone-hops-or-hurdle-hops'
    expect(await repos.exercises.get(dup)).not.toBeNull()
    const pre = await repos.exercises.get('step:pike-push-up')
    expect(pre?.source).toBe('built-in') // v9 era: created as ladder-only step

    const r = await seedBundledCatalog(repos.exercises)
    expect(r?.seeded).toBe(true)
    expect(r?.version).toBe(10)
    expect(await repos.exercises.catalogVersion()).toBe(10)
    expect(await repos.exercises.get(dup)).toBeNull()
    expect((await repos.exercises.get('step:pike-push-up'))?.muscleTargets).toContain('front-delts')
    const hspu = await repos.exercises.ladderOf('step:pike-push-up')
    expect(hspu?.ladderId).toBe('push-to-handstand-push')
    expect(hspu!.steps).toHaveLength(LADDERS.find((l) => l.id === 'push-to-handstand-push')!.steps.length)
    expect(new Set(hspu!.steps.map((s) => s.id)).size).toBe(hspu!.steps.length)
    expect((await repos.exercises.get('pullups'))?.name).toBe('Pull-Up')
    expect((await repos.exercises.list({ search: 'pullup' }))[0]?.id).toBe('pullups')
    expect(await seedBundledCatalog(repos.exercises)).toBeNull()
  })
})
