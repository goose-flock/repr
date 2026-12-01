// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Run plans for a block (docs/COACH.md 4.8): kinds from the split, durations from the assessment, 80/20 intensity,
// at most +10% a week, -30% in the deload week, run/walk for beginners. A single run never goes far past the longest
// continuous run the athlete reported, the hard part of a week stays near a fifth of its minutes, and an avoid limit
// on the knee or ankle swaps running for the bike, the rower or a brisk walk.
import type { Archetype, Assessment, BodyArea, Level, RunPlan } from '../types'
import type { RunSlotKind } from '../rules/split'

export const GROWTH = 1.1
export const DELOAD_RUN_FACTOR = 0.7
const STEP_SEC = 30                       // durations are whole half-minutes
export const MIN_RUN_SEC = 600

const floorStep = (sec: number) => Math.floor(sec / STEP_SEC) * STEP_SEC

export function runnerIsBeginner(assessment: Assessment, level: Level): boolean {
  return assessment.run ? assessment.run.continuousMin < 8 : level === 'beginner'
}

/** Weekly run seconds at the start of the block when nothing carries over. */
export function baseWeeklyRunSec(assessment: Assessment, nRuns: number, level: Level): number {
  if (nRuns <= 0) return 0
  const cont = assessment.run?.continuousMin ?? (level === 'beginner' ? 5 : level === 'intermediate' ? 15 : 25)
  const weekly = assessment.run?.weeklyMin ?? Math.max(cont * nRuns * 0.8, cont)
  return Math.round(Math.max(weekly, 10) * 60)
}

/** The body areas running loads. An `avoid` limit on one takes running out of the plan; `careful` takes the hard runs out. */
const RUN_AREAS: BodyArea[] = ['knee', 'ankle']
export type RunModality = NonNullable<RunPlan['modality']>

/** What replaces running when an area running loads is on the avoid list (undefined = run as usual). */
export function runSubstitute(assessment: Assessment): RunModality | undefined {
  if (!assessment.limits.some((l) => l.severity === 'avoid' && RUN_AREAS.includes(l.area))) return undefined
  const have = new Set<string>(assessment.equipment)
  if (have.has('full_gym') || have.has('bike')) return 'bike'
  if (have.has('rower')) return 'rower'
  return 'walk'
}
/** A `careful` limit on a run area: easy runs only. */
export function runsEasyOnly(assessment: Assessment): boolean {
  return assessment.limits.some((l) => RUN_AREAS.includes(l.area))
}
export function limitedArea(assessment: Assessment): BodyArea | undefined {
  return assessment.limits.find((l) => RUN_AREAS.includes(l.area))?.area
}

const CRUISE_REST_SEC = 90
const QUALITY_BASE_SEC = 600                    // warm-up and cool-down around the hard part
const LONG_WEIGHT = 1.4                         // the long run is the longest of the easy kinds

/** Hard part of a week: a fifth of its minutes once the base is 90+ min, less before that. */
const hardShareOf = (weeklyMin: number) => (weeklyMin < 45 ? 0.1 : weeklyMin < 90 ? 0.15 : 0.2)

/** Cruise intervals that fit in `sec` in total: warm-up and cool-down, then 2-4 reps at tempo with a short jog between. */
function cruiseFits(sec: number): { reps: number; workSec: number; restSec: number; totalSec: number } | undefined {
  const body = sec - QUALITY_BASE_SEC
  for (const reps of [2, 3, 4]) {
    const workSec = Math.min(480, floorStep((body - (reps - 1) * CRUISE_REST_SEC) / reps))
    if (workSec < 180) continue
    if (workSec <= 360 || reps === 4) return { reps, workSec, restSec: CRUISE_REST_SEC, totalSec: QUALITY_BASE_SEC + reps * workSec + (reps - 1) * CRUISE_REST_SEC }
  }
  return undefined
}

/** Seconds of the quality run for a week of `weeklySec`: the hard part is about a fifth of the week at most, 6 minutes at least. */
function qualitySecFor(weeklySec: number): number | undefined {
  const weeklyMin = weeklySec / 60
  const hardMin = Math.min(0.2 * weeklyMin, Math.max(6, hardShareOf(weeklyMin) * weeklyMin))
  if (hardMin < 6) return undefined
  const reps = hardMin >= 16 ? 4 : hardMin >= 11 ? 3 : 2
  const work = floorStep((hardMin * 60) / reps)
  return QUALITY_BASE_SEC + reps * work + (reps - 1) * CRUISE_REST_SEC
}

export interface BlockRunInput {
  kinds: RunSlotKind[]                    // slot kinds in slot order
  downgraded: boolean[]                   // slot index -> quality/long forced to easy by placement
  archetype: Archetype
  level: Level
  assessment: Assessment
  carryWeeklySec?: number                 // last loading week of the previous block
  carryLongestSec?: number                // longest single run of that week
}

/** Run plans for weeks 0..3, indexed [week][slot]. */
export function planBlockRuns(inp: BlockRunInput): RunPlan[][] {
  const { kinds, assessment, level } = inp
  const r = kinds.length
  if (r === 0) return [[], [], [], []]
  const substitute = runSubstitute(assessment)
  const easyOnly = substitute !== undefined || runsEasyOnly(assessment) || level === 'beginner'
  const walkRunner = substitute === undefined && runnerIsBeginner(assessment, level)
  // one run is capped near what the athlete can run in one go (+10%); the cap grows 10% a loading week like the volume
  const cont = assessment.run?.continuousMin ?? (level === 'beginner' ? 5 : level === 'intermediate' ? 15 : 25)
  const cap0 = substitute !== undefined ? Math.max(MIN_RUN_SEC, Math.min(3600, assessment.minutesPerSession * 60))
    : walkRunner ? Math.max(MIN_RUN_SEC, Math.min(1800, assessment.minutesPerSession * 60))
      : Math.max(MIN_RUN_SEC, floorStep(Math.max(cont * 60 * 1.1, inp.carryLongestSec ?? 0)))
  const capOf = (w: number) => (w >= 3 ? cap0 : floorStep(cap0 * GROWTH ** w))
  const weekly0 = inp.carryWeeklySec ?? baseWeeklyRunSec(assessment, r, level)
  const hasQuality = (s: number) => kinds[s] === 'quality' && !easyOnly && !inp.downgraded[s]
  const fixed: Map<number, number>[] = []
  const share: Map<number, number>[] = []
  for (let w = 0; w < 3; w++) {
    // what the runs can hold: the week is never planned past what its runs may be, and the hard share is of that
    const weekly = Math.min(weekly0 * GROWTH ** w, r * capOf(w))
    const fix = new Map<number, number>()
    const nQ = [...Array(r).keys()].filter(hasQuality).length
    // the hard part is judged against the week as it will be planned: the other runs may be capped below their share
    let qSec = nQ ? qualitySecFor(weekly) : undefined
    for (let k = 0; k < 4 && qSec !== undefined; k++) {
      const total = qSec * nQ + Math.min(weekly - qSec * nQ, (r - nQ) * capOf(w))
      const again = qualitySecFor(total)
      if (again === undefined || again >= qSec) { if (again === undefined) qSec = undefined; break }
      qSec = again
    }
    for (let s = 0; s < r; s++) if (hasQuality(s) && qSec !== undefined) fix.set(s, Math.min(floorStep(qSec), capOf(w)))
    fixed.push(fix)
    // the rest of the week over the other runs, the long one heavier, no run past the cap; what a cap cuts goes to the others
    const free = [...Array(r).keys()].filter((s) => !fix.has(s))
    const sh = new Map<number, number>(free.map((s) => [s, 0]))
    share.push(sh)
    let left = weekly - [...fix.values()].reduce((a, b) => a + b, 0)
    let open = free.slice()
    const longCap = kinds.includes('long') && !easyOnly ? longShareCapOf(r) * weekly : Infinity
    for (let guard = 0; guard < 6 && open.length && left > 0; guard++) {
      // a quality slot that turned into an easy run stays a little shorter than a plain easy one
      const wt = (s: number) => (kinds[s] === 'long' && !easyOnly ? LONG_WEIGHT : kinds[s] === 'quality' ? 0.85 : 1)
      const tot = open.reduce((a, s) => a + wt(s), 0)
      const next: number[] = []
      let used = 0
      for (const s of open) {
        const limit = Math.min(capOf(w), kinds[s] === 'long' ? longCap : Infinity)
        const want = (sh.get(s) ?? 0) + (left * wt(s)) / tot
        if (want >= limit) { used += limit - (sh.get(s) ?? 0); sh.set(s, limit) } else { used += want - (sh.get(s) ?? 0); sh.set(s, want); next.push(s) }
      }
      left -= used
      open = next
    }
  }
  const out: RunPlan[][] = [[], [], [], []]
  for (let w = 0; w < 3; w++) {
    for (let s = 0; s < r; s++) {
      const want = fixed[w]!.get(s) ?? floorStep(share[w]!.get(s) ?? 0)
      const base = Math.min(capOf(w), Math.max(MIN_RUN_SEC, want))
      // each run at most 10% above the same run a week earlier (and never shorter), by what was actually planned
      const prev = w === 0 ? undefined : out[w - 1]![s]!.durationSec
      const sec = prev === undefined ? base : Math.min(capOf(w), Math.max(prev, Math.min(base, floorStep(prev * GROWTH))))
      out[w]![s] = makeRun(kinds[s]!, !fixed[w]!.has(s), w, sec, walkRunner, substitute, inp)
    }
  }
  for (let s = 0; s < r; s++) out[3]![s] = makeRun(kinds[s]!, true, 3, floorStep(out[2]![s]!.durationSec * DELOAD_RUN_FACTOR), walkRunner, substitute, inp)
  return out
}

function longShareCapOf(runs: number): number {
  return runs <= 1 ? 1 : Math.max(0.3, Math.min(0.6, 1 / runs + 0.05))
}

function makeRun(slot: RunSlotKind, downgraded: boolean, week: number, sec: number, walkRunner: boolean, substitute: RunModality | undefined, inp: BlockRunInput): RunPlan {
  const easy = inp.assessment.run?.easyPaceSecPerKm
  const pace = (fast: number, slow: number): [number, number] | undefined =>
    easy ? [Math.round(easy * fast), Math.round(easy * slow)] : undefined
  const deload = week === 3
  if (substitute) return { kind: 'easy', durationSec: sec, zone: 2, modality: substitute }
  if (walkRunner) {
    const cont = inp.assessment.run?.continuousMin ?? 2
    const runSec = Math.max(60, Math.min(300, Math.round(cont * 60)))
    const walkSec = Math.max(60, Math.round(runSec * 0.5))
    const reps = Math.max(2, Math.floor(sec / (runSec + walkSec)))
    return { kind: 'run_walk', durationSec: sec, zone: 2, paceSecPerKm: pace(1, 1.15), intervals: { reps, workSec: runSec, restSec: walkSec } }
  }
  const quality = slot === 'quality' && !downgraded && !deload
  const long = slot === 'long' && !deload && !runsEasyOnly(inp.assessment) && inp.level !== 'beginner'
  if (long) return { kind: 'long', durationSec: sec, zone: 2, paceSecPerKm: pace(1.02, 1.15) }
  if (quality) {
    const work = inp.level === 'advanced' ? 180 : 120
    const rest = Math.round(work * 0.75)
    const reps = Math.floor((sec - QUALITY_BASE_SEC) / (work + rest))
    if (week % 2 === 1 && reps >= 3) {
      return { kind: 'intervals', durationSec: sec, zone: 5, paceSecPerKm: pace(0.78, 0.85), intervals: { reps: Math.min(10, reps), workSec: work, restSec: rest } }
    }
    const c = cruiseFits(sec)
    if (c) return { kind: 'tempo', durationSec: c.totalSec, zone: 4, paceSecPerKm: pace(0.86, 0.93), intervals: { reps: c.reps, workSec: c.workSec, restSec: c.restSec } }
  }
  return { kind: 'easy', durationSec: sec, zone: 2, paceSecPerKm: pace(1, 1.12) }
}
