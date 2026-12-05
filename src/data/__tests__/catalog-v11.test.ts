// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { rewrite } from '../../../scripts/catalog/clean.ts'
import { bundledCatalog, BUNDLED_CATALOG_VERSION } from '../catalog/bundled'
import { seedBundledCatalog } from '../catalog/firstLaunch'
import { LADDERS } from '../catalog/ladders'
import { Catalog, parseCatalog } from '../catalog/loader'
import { mapMeasurement, seedExercises } from '../catalog/seed'
import { openMemoryDb } from '../testDb'
import { createRepos } from '../repo'

const v11 = parseCatalog(bundledCatalog())
const active = v11.exercises.filter((e) => e.status === 'active')
const byId = new Map(v11.exercises.map((e) => [e.id, e]))
const ex = (id: string) => byId.get(id)!

describe('v11 catalog: our own texts, no copied instructions', () => {
  it('ships as the bundled snapshot', () => {
    expect(BUNDLED_CATALOG_VERSION).toBe(11)
    expect(v11.version).toBe(11)
  })
  it('has no instructions field anywhere and no copied text', () => {
    expect(JSON.stringify(bundledCatalog())).not.toContain('"instructions"')
  })
  it('gives 873 active entries 3 to 5 steps and 3 cues, the rest nothing', () => {
    const withText = active.filter((e) => e.steps)
    expect(withText.length).toBe(873)
    for (const e of withText) {
      expect(e.steps!.length, e.id).toBeGreaterThanOrEqual(3)
      expect(e.steps!.length, e.id).toBeLessThanOrEqual(5)
      expect(e.cues?.length, e.id).toBe(3)
    }
    expect(active.length - withText.length).toBe(47)
    for (const e of active.filter((x) => !x.steps)) expect(e.cues, e.id).toBeUndefined()
  })
  it('is reproducible from v10 by clean.ts', () => {
    const texts = JSON.parse(readFileSync('scripts/catalog/data/exercise-texts.json', 'utf8')).exercises
    const fixes = JSON.parse(readFileSync('scripts/catalog/data/muscle-fixes.json', 'utf8')).fixes
    // rebuild a v10-shaped input from v11 (with a stand-in text), the output must equal v11 again
    const v10ish = { version: 10, exercises: v11.exercises.map((e) => ({ ...e, steps: undefined, cues: undefined, instructions: 'x' })) }
    // the stand-in already carries the v11 muscles, so apply the real fixes and compare whole entries (steps, cues, muscles)
    const out = rewrite(JSON.parse(JSON.stringify(v10ish)), texts, fixes).payload
    expect(out.version).toBe(11)
    for (const o of out.exercises) {
      const want = ex(o.id)
      expect(o.steps, o.id).toEqual(want.steps)
      expect(o.cues, o.id).toEqual(want.cues)
      expect(o.muscleTargets, o.id).toEqual(want.muscleTargets)
      expect(o.secondaryMuscleTargets, o.id).toEqual(want.secondaryMuscleTargets)
      expect(o.instructions, o.id).toBeUndefined()
    }
    expect(out.exercises.map((e: any) => e.id)).toEqual([...v11.exercises.map((e) => e.id)].sort())
    expect(fixes).toHaveLength(134)
    expect(ex('squats-with-bands').muscleTargets).not.toContain('triceps')
    expect(ex('hanging-leg-raise').muscleTargets).not.toContain('lats')
    for (const f of fixes) expect(ex(f.id).muscleTargets, f.id).toEqual(f.primary)
  })
  it('keeps every id and the entry shape clean', () => {
    expect(v11.exercises).toHaveLength(923)
    const dep = v11.exercises.filter((e) => e.status === 'deprecated')
    expect(dep.length).toBe(3)
    for (const d of dep) expect(byId.has(d.metadata.mergedInto!), d.id).toBe(true)
    for (const e of active) {
      expect(e.muscleTargets.length, e.id).toBeGreaterThan(0)
      expect(e.secondaryMuscleTargets.filter((m) => e.muscleTargets.includes(m)), e.id).toEqual([])
      expect(mapMeasurement(e.measurementType), e.id).toBe(e.measurementType)
      expect(e.metadata.isBodyweightTracked, e.id).toBe(e.measurementType === 'bodyweight_reps')
      expect(e.metadata.movementPattern, e.id).toBeTruthy()
      expect(e.aliases.map((a) => a.toLowerCase()), e.id).not.toContain(e.name.toLowerCase())
    }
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
  const cat = new Catalog(v11)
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

describe('upgrade from v10', () => {
  /** A v10-shaped catalog: the v11 one with the old copied text back in and a lower version. */
  const oldCatalog = () => parseCatalog({
    ...(bundledCatalog() as object), version: 10,
    exercises: v11.exercises.map((e) => ({ ...e, steps: undefined, cues: undefined, status: 'active' })),
  })
  /** What a v10 install holds: the old text sits in the instructions column. */
  const withOldText = async (repos: ReturnType<typeof createRepos>) => {
    for (const e of await repos.exercises.list({ source: 'built-in' })) await repos.exercises.save({ id: e.id, name: e.name, instructions: 'OLD COPIED TEXT' })
  }

  it('clears the old text on an install that has v10, and stores steps and cues', async () => {
    const repos = createRepos(await openMemoryDb())
    await seedExercises(repos.exercises, new Catalog(oldCatalog()))
    await withOldText(repos)
    expect(await repos.exercises.catalogVersion()).toBe(10)
    expect((await repos.exercises.get('pullups'))?.instructions).toBe('OLD COPIED TEXT')
    const r = await seedBundledCatalog(repos.exercises)
    expect(r?.seeded).toBe(true)
    expect(r?.version).toBe(11)
    expect(await repos.exercises.catalogVersion()).toBe(11)
    const all = await repos.exercises.list({ source: 'built-in' })
    expect(all.filter((e) => e.instructions === 'OLD COPIED TEXT')).toEqual([])
    const pu = await repos.exercises.get('pullups')
    expect(pu?.instructions).toBeUndefined()
    expect((pu?.metadata.steps as string[]).length).toBeGreaterThanOrEqual(3)
    expect((pu?.metadata.cues as string[]).length).toBe(3)
    const unsure = active.find((e) => !e.steps)!
    expect((await repos.exercises.get(unsure.id))?.metadata.steps).toBeUndefined()
    expect(await seedBundledCatalog(repos.exercises)).toBeNull()
  })
  it('clears old text in soft-deleted built-in rows and keeps custom exercises', async () => {
    const db = await openMemoryDb()
    const repos = createRepos(db)
    await seedExercises(repos.exercises, new Catalog(oldCatalog()))
    await withOldText(repos)
    // a deprecated built-in that an earlier update soft-deleted; the seed skips it, so it keeps its old text
    await repos.exercises.save({ id: 'old-retired-move', name: 'Old retired move', source: 'built-in', instructions: 'OLD COPIED TEXT' })
    await repos.exercises.remove('old-retired-move')
    const custom = await repos.exercises.createCustom({ name: 'My own move', instructions: 'my notes' })
    const text = async (id: string) => (await db.get<{ instructions: string | null; deleted: number }>('SELECT instructions, deleted FROM exercise WHERE id=?', [id]))!
    expect(await text('old-retired-move')).toEqual({ instructions: 'OLD COPIED TEXT', deleted: 1 })
    await seedBundledCatalog(repos.exercises)
    expect(await text('old-retired-move')).toEqual({ instructions: null, deleted: 1 })
    expect((await text(custom.id)).instructions).toBe('my notes')
    expect((await db.all('SELECT id FROM exercise WHERE source=\'built-in\' AND instructions=\'OLD COPIED TEXT\'')).length).toBe(0)
  })
  it('applies the muscle fixes on an existing install', async () => {
    const repos = createRepos(await openMemoryDb())
    await seedExercises(repos.exercises, new Catalog(oldCatalog()))
    await repos.exercises.save({ id: 'glute-kickback', name: 'x', muscleTargets: ['chest'] })
    await seedBundledCatalog(repos.exercises)
    expect((await repos.exercises.get('glute-kickback'))?.muscleTargets).toEqual(['glutes'])
  })
  it('keeps a plan row that used a retired id resolvable via remap', async () => {
    const db = await openMemoryDb()
    const repos = createRepos(db)
    await seedExercises(repos.exercises, new Catalog(oldCatalog()))
    const dup = 'front-cone-hops-or-hurdle-hops'
    const into = ex(dup).metadata.mergedInto!
    const now = Date.now()
    await db.run(`INSERT INTO session(id, name, started_at, source, updated_at, deleted) VALUES ('s1','t',?,'app',?,0)`, [now, now])
    await db.run(`INSERT INTO session_exercise(id, session_id, position, exercise_id, exercise_name, measurement_type, updated_at, deleted) VALUES ('sx1','s1',0,?,?,'weight_and_reps',?,0)`, [dup, 'x', now])
    await seedExercises(repos.exercises, new Catalog(oldCatalog()), { force: true })
    await seedBundledCatalog(repos.exercises)
    expect((await db.get<{ exercise_id: string }>('SELECT exercise_id FROM session_exercise WHERE id=?', ['sx1']))?.exercise_id).toBe(into)
  })
})
