// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The coach pool: the curated movements the engine programs from (docs/COACH.md section 2). The 872-exercise catalog is
// fine for search and demos and unfit for programming as-is (wrong measurement types, noisy muscle tags), so every move
// here is hand-tagged: pattern, required equipment, primary/secondary muscles, measurement, stressed joints, fatigue
// cost, skill and unilateral flags, and the smallest load step. `catalogId` links to the catalog entry for the demo
// video and instructions; ladder rungs the catalog does not have stay unlinked and show their ladder note instead.
// A pool id is a ladder step key where the move is a rung, so benchmarks and logs name moves by stable slugs.
// Isolation moves use pattern 'carry' and calf work 'jump': no day template asks for those, so they are only reachable
// through a muscle-group request (calves, arms, emphasis).
import type { BodyArea, Equipment, MuscleGroup, PoolMove } from './types'
import { COACH_LADDERS } from './ladders'

type Mk = Partial<Omit<PoolMove, 'ladder'>> & Pick<PoolMove, 'id' | 'pattern'>
const P: PoolMove[] = []
const add = (m: Mk & { name?: string; eq?: Equipment[]; pri?: MuscleGroup[]; sec?: MuscleGroup[]; st?: BodyArea[]; ladder?: string }) => {
  const { eq, pri, sec, st, ladder, ...rest } = m
  const rung = ladder ? COACH_LADDERS.find((l) => l.id === ladder)?.steps.find((x) => x.key === rest.id) : undefined
  P.push({
    name: rest.name ?? rung?.name ?? rest.id.replace(/^db-/, 'dumbbell-').replace(/^kb-/, 'kettlebell-').replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()),
    equipment: eq ?? [], primary: pri ?? [], secondary: sec ?? [], measure: 'reps', stresses: st ?? [], fatigue: 1,
    ...(ladder ? { ladder: { id: ladder, stepKey: rest.id } } : {}), ...rest,
  } as PoolMove)
}

// push ladder: push-ups then handstand work
for (const [id, eq, f, extra] of [
  ['wall-push-up', [], 1, {}], ['incline-push-up', ['bench'], 1, {}], ['knee-push-up', [], 1, {}], ['push-up', [], 2, {}],
  ['decline-push-up', ['box'], 2, {}], ['ring-push-up', ['rings'], 2, {}],
] as [string, Equipment[], 1 | 2 | 3, Partial<Omit<PoolMove, 'ladder'>>][]) {
  add({ id, pattern: 'h_push', eq, pri: ['chest', 'triceps'], sec: ['delts'], st: ['wrist', 'shoulder'], fatigue: f, ladder: 'push-to-handstand-push', ...extra })
}
add({ id: 'pike-push-up', pattern: 'v_push', pri: ['delts', 'triceps'], sec: ['chest'], st: ['wrist', 'shoulder'], fatigue: 2, ladder: 'push-to-handstand-push' })
add({ id: 'elevated-pike-push-up', pattern: 'v_push', eq: ['box'], pri: ['delts', 'triceps'], sec: ['chest'], st: ['wrist', 'shoulder'], fatigue: 2, ladder: 'push-to-handstand-push' })
add({ id: 'wall-handstand-hold', pattern: 'v_push', pri: ['delts'], sec: ['triceps', 'abs'], measure: 'hold', st: ['wrist', 'shoulder'], fatigue: 2, skill: true, ladder: 'push-to-handstand-push' })
add({ id: 'negative-hspu', pattern: 'v_push', pri: ['delts', 'triceps'], sec: ['chest'], st: ['wrist', 'shoulder'], fatigue: 3, skill: true, ladder: 'push-to-handstand-push' })
add({ id: 'handstand-push-up', pattern: 'v_push', pri: ['delts', 'triceps'], sec: ['chest'], st: ['wrist', 'shoulder'], fatigue: 3, skill: true, ladder: 'push-to-handstand-push' })
// dips
add({ id: 'bench-dip', pattern: 'h_push', eq: ['bench'], pri: ['triceps'], sec: ['chest', 'delts'], st: ['shoulder', 'elbow'], fatigue: 1, ladder: 'dip' })
add({ id: 'negative-dip', pattern: 'h_push', eq: ['dip_bars'], pri: ['chest', 'triceps'], sec: ['delts'], st: ['shoulder', 'elbow'], fatigue: 2, ladder: 'dip' })
add({ id: 'bar-dip', pattern: 'h_push', eq: ['dip_bars'], pri: ['chest', 'triceps'], sec: ['delts'], st: ['shoulder', 'elbow'], fatigue: 3, ladder: 'dip' })
add({ id: 'ring-dip', pattern: 'h_push', eq: ['rings'], pri: ['chest', 'triceps'], sec: ['delts'], st: ['shoulder', 'elbow'], fatigue: 3, skill: true, ladder: 'dip' })
// vertical pull ladder
for (const [id, eq, f, skill] of [
  ['scapular-pull-up', ['pullup_bar'], 1, false], ['band-assisted-pull-up', ['pullup_bar', 'bands'], 2, false],
  ['negative-pull-up', ['pullup_bar'], 2, false], ['chin-up', ['pullup_bar'], 3, false], ['pull-up', ['pullup_bar'], 3, false],
  ['ring-pull-up', ['rings'], 3, false], ['chest-to-bar-pull-up', ['pullup_bar'], 3, true], ['muscle-up', ['pullup_bar'], 3, true],
] as [string, Equipment[], 1 | 2 | 3, boolean][]) {
  add({ id, pattern: 'v_pull', eq, pri: ['back', 'biceps'], sec: ['delts'], st: ['shoulder', 'elbow'], fatigue: f, skill, ladder: 'pull-to-muscle-up' })
}
add({ id: 'machine-dip', pattern: 'h_push', eq: ['machines'], pri: ['chest', 'triceps'], sec: ['delts'], st: ['shoulder', 'elbow'], fatigue: 2, ladder: 'dip' })
add({ id: 'bar-dip-chest', pattern: 'h_push', eq: ['dip_bars'], pri: ['chest', 'triceps'], sec: ['delts'], st: ['shoulder', 'elbow'], fatigue: 3, ladder: 'dip' })
// rows
for (const [id, eq, f, skill] of [
  ['table-row', [], 1, false], ['inverted-row', ['pullup_bar'], 1, false], ['ring-row', ['rings'], 2, false], ['archer-ring-row', ['rings'], 2, false],
  ['tuck-front-lever-row', ['rings'], 3, true],
] as [string, Equipment[], 1 | 2 | 3, boolean][]) {
  add({ id, pattern: 'h_pull', eq, pri: ['back'], sec: ['biceps', 'delts'], st: ['shoulder', 'elbow'], fatigue: f, skill, ladder: 'row' })
}
// squat and lunge
P.find((m) => m.id === 'table-row')!.cue = 'Lie under a sturdy table, grip the edge, pull your chest up to it with your body straight.'
add({ id: 'sit-squat', pattern: 'squat', pri: ['quads', 'glutes'], sec: ['hamstrings'], st: ['knee'], ladder: 'squat-to-pistol' })
add({ id: 'bodyweight-squat', pattern: 'squat', pri: ['quads', 'glutes'], sec: ['hamstrings'], st: ['knee'], ladder: 'squat-to-pistol' })
add({ id: 'tempo-squat', pattern: 'squat', pri: ['quads', 'glutes'], sec: ['hamstrings'], st: ['knee'], fatigue: 1, ladder: 'squat-to-pistol', cue: 'Three seconds down, one second pause at the bottom, then stand up.' })
add({ id: 'skater-squat', pattern: 'squat', pri: ['quads', 'glutes'], sec: ['hamstrings'], st: ['knee', 'ankle'], fatigue: 2, unilateral: true, ladder: 'squat-to-pistol', cue: 'Stand on one leg, lower until the back knee brushes the floor, hold the front shin upright.' })
add({ id: 'goblet-squat', pattern: 'squat', eq: ['dumbbells'], measure: 'load_reps', increment: 2, pri: ['quads', 'glutes'], sec: ['hamstrings', 'abs'], st: ['knee'], fatigue: 2, ladder: 'squat-to-pistol' })
add({ id: 'assisted-pistol', pattern: 'squat', pri: ['quads', 'glutes'], sec: ['hamstrings'], st: ['knee', 'ankle'], fatigue: 2, unilateral: true, ladder: 'squat-to-pistol' })
add({ id: 'box-pistol', pattern: 'squat', eq: ['box'], pri: ['quads', 'glutes'], sec: ['hamstrings'], st: ['knee', 'ankle'], fatigue: 3, unilateral: true, ladder: 'squat-to-pistol' })
add({ id: 'pistol-squat', pattern: 'squat', pri: ['quads', 'glutes'], sec: ['hamstrings'], st: ['knee', 'ankle'], fatigue: 3, skill: true, unilateral: true, ladder: 'squat-to-pistol' })
add({ id: 'split-squat', pattern: 'lunge', pri: ['quads', 'glutes'], sec: ['hamstrings', 'calves'], st: ['knee'], unilateral: true, fatigue: 2, ladder: 'squat-to-pistol' })
add({ id: 'bulgarian-split-squat', pattern: 'lunge', eq: ['bench'], pri: ['quads', 'glutes'], sec: ['hamstrings'], st: ['knee'], unilateral: true, fatigue: 3, ladder: 'squat-to-pistol' })
add({ id: 'back-squat', pattern: 'squat', eq: ['barbell', 'rack'], measure: 'load_reps', increment: 2.5, pri: ['quads', 'glutes'], sec: ['hamstrings', 'abs'], st: ['knee', 'lower_back'], fatigue: 3 })
add({ id: 'front-squat', pattern: 'squat', eq: ['barbell', 'rack'], measure: 'load_reps', increment: 2.5, pri: ['quads', 'glutes'], sec: ['abs'], st: ['knee', 'wrist'], fatigue: 3, minLevel: 'intermediate' })
add({ id: 'leg-press', pattern: 'squat', eq: ['machines'], measure: 'load_reps', increment: 5, pri: ['quads', 'glutes'], sec: ['hamstrings'], st: ['knee'], fatigue: 2 })
add({ id: 'db-walking-lunge', pattern: 'lunge', eq: ['dumbbells'], measure: 'load_reps', increment: 2, pri: ['quads', 'glutes'], sec: ['hamstrings'], st: ['knee'], unilateral: true, fatigue: 2 })
// hinge. The Nordic is a few slow reps in one or two sets, never a rep-range move.
for (const [id, f, uni] of [['glute-bridge', 1, false], ['single-leg-glute-bridge', 1, true], ['single-leg-rdl', 2, true], ['slider-leg-curl', 2, false], ['nordic-negative', 3, false]] as [string, 1 | 2 | 3, boolean][]) {
  add({
    id, pattern: 'hinge', pri: ['hamstrings', 'glutes'], sec: ['back'], st: id === 'nordic-negative' || id === 'slider-leg-curl' ? ['knee'] : [], fatigue: f, unilateral: uni,
    skill: id === 'nordic-negative', ladder: 'hinge', ...(id === 'nordic-negative' ? { repCap: 3, maxSets: 2 } : id === 'slider-leg-curl' ? { repCap: 8, maxSets: 3 } : {}),
  })
}
add({ id: 'deadlift', pattern: 'hinge', eq: ['barbell'], measure: 'load_reps', increment: 2.5, pri: ['hamstrings', 'glutes'], sec: ['back', 'quads'], st: ['lower_back', 'hip'], fatigue: 3, minLevel: 'intermediate' })
add({ id: 'romanian-deadlift', pattern: 'hinge', eq: ['barbell'], measure: 'load_reps', increment: 2.5, pri: ['hamstrings', 'glutes'], sec: ['back'], st: ['lower_back', 'hip'], fatigue: 3 })
add({ id: 'db-rdl', name: 'Dumbbell Romanian deadlift', pattern: 'hinge', eq: ['dumbbells'], measure: 'load_reps', increment: 2, pri: ['hamstrings', 'glutes'], sec: ['back'], st: ['lower_back'], fatigue: 2 })
add({ id: 'hip-thrust', pattern: 'hinge', eq: ['barbell', 'bench'], measure: 'load_reps', increment: 2.5, pri: ['glutes'], sec: ['hamstrings'], st: ['hip'], fatigue: 2 })
add({ id: 'kb-swing', pattern: 'hinge', eq: ['kettlebell'], measure: 'load_reps', increment: 4, pri: ['glutes', 'hamstrings'], sec: ['back'], st: ['lower_back'], fatigue: 2 })
// loaded push and pull
add({ id: 'bench-press', pattern: 'h_push', eq: ['barbell', 'bench', 'rack'], measure: 'load_reps', increment: 2.5, pri: ['chest', 'triceps'], sec: ['delts'], st: ['shoulder'], fatigue: 3 })
add({ id: 'db-bench-press', pattern: 'h_push', eq: ['dumbbells', 'bench'], measure: 'load_reps', increment: 2, pri: ['chest', 'triceps'], sec: ['delts'], st: ['shoulder'], fatigue: 2 })
add({ id: 'db-floor-press', pattern: 'h_push', eq: ['dumbbells'], measure: 'load_reps', increment: 2, pri: ['chest', 'triceps'], sec: ['delts'], st: ['shoulder'], fatigue: 2 })
add({ id: 'overhead-press', pattern: 'v_push', eq: ['barbell'], measure: 'load_reps', increment: 2.5, pri: ['delts', 'triceps'], sec: ['chest', 'abs'], st: ['shoulder', 'lower_back'], fatigue: 3 })
add({ id: 'db-shoulder-press', pattern: 'v_push', eq: ['dumbbells'], measure: 'load_reps', increment: 2, pri: ['delts', 'triceps'], sec: ['chest'], st: ['shoulder'], fatigue: 2 })
add({ id: 'lat-pulldown', pattern: 'v_pull', eq: ['cable'], measure: 'load_reps', increment: 5, pri: ['back', 'biceps'], sec: ['delts'], st: ['shoulder'], fatigue: 2 })
add({ id: 'db-one-arm-row', pattern: 'h_pull', eq: ['dumbbells'], measure: 'load_reps', increment: 2, pri: ['back'], sec: ['biceps', 'delts'], st: ['lower_back'], unilateral: true, fatigue: 2 })
add({ id: 'barbell-row', pattern: 'h_pull', eq: ['barbell'], measure: 'load_reps', increment: 2.5, pri: ['back'], sec: ['biceps', 'delts'], st: ['lower_back'], fatigue: 3 })
add({ id: 'seated-cable-row', pattern: 'h_pull', eq: ['cable'], measure: 'load_reps', increment: 5, pri: ['back'], sec: ['biceps'], st: [], fatigue: 2 })
add({ id: 'band-row', pattern: 'h_pull', eq: ['bands'], pri: ['back'], sec: ['biceps'], st: [], fatigue: 1 })
add({ id: 'band-pull-apart', pattern: 'h_pull', eq: ['bands'], pri: ['back', 'delts'], sec: [], st: [], fatigue: 1 })
add({ id: 'band-push-up', pattern: 'h_push', eq: ['bands'], pri: ['chest', 'triceps'], sec: ['delts'], st: ['wrist'], fatigue: 2 })
// core
add({ id: 'dead-bug', pattern: 'core', pri: ['abs'], ladder: 'plank-hollow' })
add({ id: 'plank', pattern: 'core', pri: ['abs'], measure: 'hold', st: ['wrist'], ladder: 'plank-hollow' })
add({ id: 'side-plank', pattern: 'core', pri: ['abs'], measure: 'hold', st: ['shoulder'], unilateral: true, ladder: 'plank-hollow' })
add({ id: 'hollow-hold-tucked', pattern: 'core', pri: ['abs'], measure: 'hold', ladder: 'plank-hollow' })
add({ id: 'hollow-hold', pattern: 'core', pri: ['abs'], measure: 'hold', fatigue: 2, ladder: 'plank-hollow' })
add({ id: 'hollow-rock', pattern: 'core', pri: ['abs'], fatigue: 2, ladder: 'plank-hollow' })
add({ id: 'hanging-leg-raise', pattern: 'core', eq: ['pullup_bar'], pri: ['abs'], sec: ['back'], st: ['shoulder'], fatigue: 2, ladder: 'plank-hollow' })
add({ id: 'tuck-l-sit', pattern: 'core', pri: ['abs'], sec: ['triceps'], measure: 'hold', st: ['wrist'], fatigue: 2, ladder: 'l-sit' })
add({ id: 'l-sit', pattern: 'core', pri: ['abs'], sec: ['triceps'], measure: 'hold', st: ['wrist'], fatigue: 2, skill: true, ladder: 'l-sit' })
add({ id: 'cable-crunch', pattern: 'core', eq: ['cable'], measure: 'load_reps', increment: 5, pri: ['abs'] })
// conditioning, mobility, isolation
for (const id of ['rope-30-30', 'rope-continuous', 'double-unders']) add({ id, pattern: 'conditioning', eq: ['jump_rope'], pri: ['calves'], sec: ['quads'], measure: 'duration', st: ['ankle'], ladder: 'jump-rope' })
// mobility moves carry stress tags too, so an avoid limit drops them and a careful limit keeps them out of recovery sessions
const MOBILITY: { id: string; name: string; st: BodyArea[] }[] = [
  { id: 'cat-cow', name: 'Cat-cow', st: ['wrist'] },
  { id: 'hip-90-90', name: 'Hip 90/90', st: ['hip', 'knee'] },
  { id: 'thoracic-rotation', name: 'Thoracic rotation', st: [] },
  { id: 'worlds-greatest-stretch', name: "World's greatest stretch", st: ['hip', 'shoulder'] },
  { id: 'shoulder-dislocates', name: 'Shoulder dislocates', st: ['shoulder'] },
  { id: 'childs-pose', name: "Child's pose", st: ['knee'] },
  { id: 'deep-squat-hold', name: 'Deep squat hold', st: ['knee', 'ankle', 'hip'] },
  { id: 'downward-dog', name: 'Downward dog', st: ['wrist', 'shoulder'] },
  { id: 'thread-the-needle', name: 'Thread the needle', st: ['shoulder'] },
  { id: 'figure-four-stretch', name: 'Figure-four stretch', st: ['hip', 'knee'] },
  { id: 'ankle-rocks', name: 'Ankle rocks', st: ['ankle'] },
  { id: 'cobra-stretch', name: 'Cobra stretch', st: ['wrist', 'lower_back'] },
]
for (const m of MOBILITY) add({ id: m.id, name: m.name, pattern: 'mobility', measure: 'duration', st: m.st })
add({ id: 'calf-raise', pattern: 'jump', pri: ['calves'], st: ['ankle'] })
add({ id: 'db-calf-raise', pattern: 'jump', eq: ['dumbbells'], measure: 'load_reps', increment: 2, pri: ['calves'], st: ['ankle'] })
add({ id: 'db-curl', pattern: 'carry', eq: ['dumbbells'], measure: 'load_reps', increment: 1, pri: ['biceps'], st: ['elbow'] })
add({ id: 'band-curl', pattern: 'carry', eq: ['bands'], pri: ['biceps'], st: ['elbow'] })
add({ id: 'db-triceps-extension', pattern: 'carry', eq: ['dumbbells'], measure: 'load_reps', increment: 1, pri: ['triceps'], st: ['elbow'] })
add({ id: 'db-lateral-raise', pattern: 'carry', eq: ['dumbbells'], measure: 'load_reps', increment: 1, pri: ['delts'], st: ['shoulder'] })
add({ id: 'db-fly', pattern: 'carry', eq: ['dumbbells', 'bench'], measure: 'load_reps', increment: 1, pri: ['chest'], st: ['shoulder'] })
add({ id: 'leg-extension', pattern: 'carry', eq: ['machines'], measure: 'load_reps', increment: 5, pri: ['quads'], st: ['knee'] })
add({ id: 'leg-curl', pattern: 'carry', eq: ['machines'], measure: 'load_reps', increment: 5, pri: ['hamstrings'], st: ['knee'] })


/** Pool id -> catalog exercise id (demo video, instructions). Rungs the catalog lacks are left out on purpose. */
const CATALOG_LINKS: Record<string, string> = {
  'incline-push-up': 'incline-push-up', 'push-up': 'pushups', 'decline-push-up': 'decline-push-up',
  'handstand-push-up': 'handstand-push-ups', 'bench-dip': 'bench-dips', 'bar-dip': 'dips-triceps-focus', 'ring-dip': 'ring-dips',
  'scapular-pull-up': 'scapular-pull-up', 'band-assisted-pull-up': 'band-assisted-pull-up', 'chin-up': 'chin-up',
  'pull-up': 'pullups', 'muscle-up': 'muscle-up', 'inverted-row': 'inverted-row',
  'sit-squat': 'sit-squats', 'bodyweight-squat': 'bodyweight-squat', 'goblet-squat': 'goblet-squat', 'split-squat': 'split-squats',
  'back-squat': 'barbell-squat', 'front-squat': 'front-squats-with-two-kettlebells',
  'leg-press': 'leg-press', 'db-walking-lunge': 'dumbbell-lunges', 'single-leg-glute-bridge': 'single-leg-glute-bridge',
  'deadlift': 'barbell-deadlift', 'romanian-deadlift': 'romanian-deadlift', 'db-rdl': 'stiff-legged-dumbbell-deadlift',
  'hip-thrust': 'barbell-hip-thrust', 'kb-swing': 'one-arm-kettlebell-swings', 'bench-press': 'barbell-bench-press',
  'db-bench-press': 'dumbbell-bench-press', 'db-floor-press': 'dumbbell-floor-press', 'overhead-press': 'standing-military-press',
  'db-shoulder-press': 'dumbbell-shoulder-press', 'lat-pulldown': 'wide-grip-lat-pulldown', 'db-one-arm-row': 'one-arm-dumbbell-row',
  'barbell-row': 'bent-over-barbell-row', 'seated-cable-row': 'seated-cable-rows', 'band-pull-apart': 'band-pull-apart',
  'dead-bug': 'dead-bug', 'plank': 'plank', 'side-plank': 'side-bridge', 'hanging-leg-raise': 'hanging-leg-raise',
  'cable-crunch': 'cable-crunch', 'rope-30-30': 'rope-jumping', 'rope-continuous': 'rope-jumping', 'double-unders': 'rope-jumping',
  'cat-cow': 'cat-stretch', 'worlds-greatest-stretch': 'world-s-greatest-stretch', 'db-calf-raise': 'standing-dumbbell-calf-raise',
  'db-curl': 'dumbbell-bicep-curl', 'db-triceps-extension': 'dumbbell-one-arm-triceps-extension', 'db-lateral-raise': 'side-lateral-raise',
  'db-fly': 'dumbbell-flyes', 'leg-extension': 'leg-extensions', 'leg-curl': 'lying-leg-curls',
  // catalog v10: a bodyweight L-sit and the Nordic. The bodyweight pistol is the v10 built-in `step:pistol-squat`, which
  // the coach reaches through its ladder step, so it is no longer linked to the kettlebell pistol (kg x reps).
  'l-sit': 'l-sit', 'nordic-negative': 'nordic-hamstring-curl',
}

export const POOL: readonly PoolMove[] = P.map((m) => (CATALOG_LINKS[m.id] ? { ...m, catalogId: CATALOG_LINKS[m.id] } : m))

export const POOL_BY_ID: ReadonlyMap<string, PoolMove> = new Map(POOL.map((m) => [m.id, m]))
