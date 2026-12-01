// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Smart defaults for the first run: the setup draft a person's own history suggests, so accepting every
// default is six taps. One pure function over the repositories, tested on the in-memory database.
//
//   goal       runs and bodyweight work -> Hybrid; barbell work -> Strength; else General
//   equipment  the equipment of what was logged in the last 8 weeks; else Nothing
//   time       sessions a week and median minutes over the last 4 weeks; else 3 days, 45 minutes
//   level      best sets where a pool move maps (push-up, pull-up, squat, plank); else intermediate with history, beginner without
//
// Nothing here is saved. The user sees every answer and can change it.
import type { Equipment, Level, PoolMove } from '../../coach/types'
import { POOL } from '../../coach/pool'
import { levelFromHold, levelFromReps } from '../../coach/rules/goals'
import type { Exercise } from '../../data/repo/exercise'
import type { Repos, Session } from '../../data/repo'
import { DEFAULT_DRAFT, type Benchmarks, type SetupDraft } from './draft'
import { snapMinutes } from './labels'

const DAY = 86_400_000
const BODYWEIGHT = new Set<string>(['none', 'pullup_bar', 'rings', 'dip_bars', 'box', 'bench', 'bands', 'jump_rope'])
const RUN_NAME = /\b(run|running|jog|jogging)\b/i
const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced']

const catalogCount = new Map<string, number>()
for (const m of POOL) if (m.catalogId) catalogCount.set(m.catalogId, (catalogCount.get(m.catalogId) ?? 0) + 1)
const byCatalog = new Map(POOL.filter((m) => m.catalogId && catalogCount.get(m.catalogId) === 1).map((m) => [m.catalogId!, m]))
const byStep = new Map(POOL.filter((m) => m.ladder).map((m) => [m.ladder!.stepKey, m]))
const byId = new Map(POOL.map((m) => [m.id, m]))

/** The pool move a logged exercise stands for, the same way the coach maps its own sessions. */
function poolMoveOf(exerciseId: string, ex: Exercise | null): PoolMove | undefined {
  if (exerciseId.startsWith('step:')) return byStep.get(exerciseId.slice(5))
  const coachMove = typeof ex?.metadata?.coachMove === 'string' ? ex.metadata.coachMove : undefined
  return byCatalog.get(exerciseId) ?? byId.get(exerciseId) ?? (coachMove ? byId.get(coachMove) : undefined)
}

const CATALOG_EQUIPMENT: Record<string, Equipment> = {
  dumbbell: 'dumbbells', barbell: 'barbell', cable: 'cable', machine: 'machines', kettlebell: 'kettlebell',
}

interface Entry {
  at: number
  isRun: boolean
  bodyweight: boolean
  barbell: boolean
  equipment: Equipment[]
  move?: PoolMove
  /** Best work set: reps, or seconds for a hold; and minutes for a run. */
  bestReps: number
  bestHoldSec: number
  runMin: number
  runTotalMin: number
}

function describe(exerciseId: string, ex: Exercise | null, sets: Session['exercises'][number]['sets'], at: number): Entry {
  const move = poolMoveOf(exerciseId, ex)
  const name = ex?.name ?? ''
  const isRun = !move && RUN_NAME.test(name) && (ex?.category === 'cardio' || ex?.measurementType === 'distance_and_duration')
  const done = sets.filter((s) => s.kind === 'work' && s.completedAt !== undefined)
  const equipment: Equipment[] = move
    ? move.equipment.filter((e) => e !== 'none')
    : [
        ...(CATALOG_EQUIPMENT[ex?.equipmentType ?? ''] ? [CATALOG_EQUIPMENT[ex!.equipmentType]!] : []),
        ...(/treadmill/i.test(name) ? (['treadmill'] as Equipment[]) : []),
        ...(/\browing machine|\brower\b/i.test(name) ? (['rower'] as Equipment[]) : []),
        ...(/\b(bike|cycling)\b/i.test(name) ? (['bike'] as Equipment[]) : []),
      ]
  const bodyweight = move ? move.equipment.every((e) => BODYWEIGHT.has(e)) : ex?.equipmentType === 'none' && ex.category === 'strength'
  const runSec = isRun ? done.reduce((m, s) => Math.max(m, s.durationSec ?? 0), 0) : 0
  return {
    at, isRun, bodyweight: bodyweight && !isRun, barbell: equipment.includes('barbell'), equipment, ...(move ? { move } : {}),
    bestReps: done.reduce((m, s) => Math.max(m, s.reps ?? 0), 0),
    bestHoldSec: done.reduce((m, s) => Math.max(m, s.durationSec ?? 0), 0),
    runMin: runSec / 60,
    runTotalMin: isRun ? done.reduce((t, s) => t + (s.durationSec ?? 0), 0) / 60 : 0,
  }
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

export async function suggestSetup(repos: Pick<Repos, 'sessions' | 'exercises'>, now: number = Date.now()): Promise<SetupDraft> {
  const sessions = (await repos.sessions.recent({ limit: 300 })).filter((s) => s.startedAt >= now - 84 * DAY && s.startedAt <= now + DAY)
  if (!sessions.length) return { ...DEFAULT_DRAFT }

  const known = new Map<string, Exercise | null>()
  const entries: Entry[] = []
  for (const s of sessions) {
    for (const e of s.exercises) {
      if (!known.has(e.exerciseId)) known.set(e.exerciseId, await repos.exercises.get(e.exerciseId))
      entries.push(describe(e.exerciseId, known.get(e.exerciseId) ?? null, e.sets, s.startedAt))
    }
  }

  // ---- goal and equipment: the last 8 weeks ---------------------------------------------------------------------------
  const last8 = entries.filter((e) => e.at >= now - 56 * DAY)
  const strength = last8.filter((e) => !e.isRun)
  const share = (n: number): number => (strength.length ? n / strength.length : 0)
  const hasRuns = last8.some((e) => e.isRun)
  const archetype: SetupDraft['archetype'] =
    hasRuns && share(strength.filter((e) => e.bodyweight).length) >= 0.25 ? 'hybrid'
    : share(strength.filter((e) => e.barbell).length) >= 0.25 ? 'strength'
    : 'general'
  const equipment: Equipment[] = [...new Set(last8.flatMap((e) => e.equipment))]

  // ---- time: the last 4 weeks -----------------------------------------------------------------------------------------
  const last4 = sessions.filter((s) => s.startedAt >= now - 28 * DAY)
  let daysPerWeek = DEFAULT_DRAFT.daysPerWeek
  if (last4.length >= 4) daysPerWeek = Math.min(6, Math.max(2, Math.round(last4.length / 4))) as SetupDraft['daysPerWeek']
  const minutes = last4
    .map((s) => (s.durationSec ?? (s.completedAt ? (s.completedAt - s.startedAt) / 1000 : 0)) / 60)
    .filter((m) => m >= 10 && m <= 240)
  const sessionMin = minutes.length ? snapMinutes(median(minutes)) : DEFAULT_DRAFT.minutes

  // ---- level and benchmarks: best sets in the last 12 weeks -----------------------------------------------------------
  const benchmarks: Benchmarks = {}
  const levels: Level[] = []
  for (const e of entries) {
    const key = e.move?.id
    if (!key) continue
    if (e.bestReps > 0) {
      if (key === 'push-up') benchmarks.pushUps = Math.max(benchmarks.pushUps ?? 0, e.bestReps)
      if (key === 'pull-up') benchmarks.pullUps = Math.max(benchmarks.pullUps ?? 0, e.bestReps)
      if (key === 'bodyweight-squat') benchmarks.squatReps = Math.max(benchmarks.squatReps ?? 0, e.bestReps)
    }
    if (key === 'plank' && e.bestHoldSec > 0) benchmarks.plankSec = Math.max(benchmarks.plankSec ?? 0, e.bestHoldSec)
  }
  if (benchmarks.pushUps) levels.push(levelFromReps('push-up', benchmarks.pushUps))
  if (benchmarks.pullUps) levels.push(levelFromReps('pull-up', benchmarks.pullUps))
  if (benchmarks.squatReps) levels.push(levelFromReps('bodyweight-squat', benchmarks.squatReps))
  if (benchmarks.plankSec) levels.push(levelFromHold('plank', benchmarks.plankSec))
  const level: Level = levels.length ? levels.reduce((a, b) => (LEVELS.indexOf(b) > LEVELS.indexOf(a) ? b : a)) : 'intermediate'

  // ---- running: the longest run, and minutes a week -------------------------------------------------------------------
  const run: SetupDraft['run'] = {}
  if (hasRuns) {
    const longest = Math.round(Math.max(0, ...last8.filter((e) => e.isRun).map((e) => e.runMin)))
    const weekly = Math.round(last8.filter((e) => e.isRun && e.at >= now - 28 * DAY).reduce((t, e) => t + e.runTotalMin, 0) / 4)
    if (longest >= 5) run.continuousMin = longest
    if (weekly >= 5) run.weeklyMin = weekly
  }

  return { ...DEFAULT_DRAFT, archetype, equipment, daysPerWeek, minutes: sessionMin, level, benchmarks, run, from: 'history' }
}
