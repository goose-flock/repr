// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Weekday layout (docs/COACH.md 4.2, 4.8): which training day is which, with quality and long runs kept off heavy
// lower-body days. Builds on the primitives in rules/split.ts; tries other day sets before downgrading a run.
import type { Archetype, Level } from '../types'
import {
  TEMPLATES, runMix, runPlacementOk, splitFor, strengthTemplates, trainingWeekdays, type RunSlotKind,
} from '../rules/split'

const mod7 = (n: number) => ((n % 7) + 7) % 7

/** Template names for the strength days of one week. Three days are full A, upper, full B so at most two days are heavy. */
export function weekTemplates(strengthDays: number, weekIndex = 0): string[] {
  if (strengthDays === 3) return ['full_a', 'upper_a', 'full_b']
  if (strengthDays === 2) return ['full_a', 'full_b']
  return strengthTemplates(strengthDays, weekIndex)
}

export interface ScheduledDay {
  weekday: number
  type: 'strength' | 'run' | 'rest'
  template?: string
  runSlot?: RunSlotKind
  slotIndex?: number                      // index into the block's run slots
  downgraded?: boolean
  lower: 'none' | 'light' | 'heavy'
}
export interface Schedule {
  days: ScheduledDay[]
  templates: string[]                     // strength templates in weekday order
  runKinds: RunSlotKind[]                 // run slot kinds in slot order
  heavy: number[]                         // weekdays with a heavy lower-body day
}

const combinations = <T,>(xs: T[], k: number): T[][] => {
  if (k === 0) return [[]]
  if (xs.length < k) return []
  const [h, ...t] = xs
  return [...combinations(t, k - 1).map((c) => [h!, ...c]), ...combinations(t, k)]
}
const permutations = <T,>(xs: T[]): T[][] => {
  if (xs.length <= 1) return [xs.slice()]
  const out: T[][] = []
  const seen = new Set<string>()
  xs.forEach((x, i) => {
    const key = JSON.stringify(x)
    if (seen.has(key)) return
    seen.add(key)
    for (const rest of permutations([...xs.slice(0, i), ...xs.slice(i + 1)])) out.push([x, ...rest])
  })
  return out
}

function streak(days: number[]): number {
  const set = new Set(days)
  if (set.size === 7) return 7
  let best = 0
  for (let s = 0; s < 7; s++) {
    if (!set.has(s) || set.has(mod7(s - 1))) continue
    let len = 0
    while (set.has(mod7(s + len))) len++
    best = Math.max(best, len)
  }
  return best
}

interface Option { trainDays: number[]; runDays: number[]; kinds: RunSlotKind[]; violations: number; hardAdjacent: number; heavyAdjacent: number; longEarly: number; spread: number }

function spread(days: number[]): number {
  const s = [...days].sort((x, y) => x - y)
  let sq = 0
  for (let i = 0; i < s.length; i++) {
    const gap = mod7(s[(i + 1) % s.length]! - s[i]!) || 7
    sq += gap * gap
  }
  return sq
}

/** All weekday sets of size n that honour the preferred days, best spread first. */
function daySets(n: number, preferred: number[] | undefined, level: Level): number[][] {
  const pref = [...new Set((preferred ?? []).filter((d) => d >= 0 && d <= 6))].sort((a, b) => a - b)
  const best = trainingWeekdays(n, pref, level)
  const all = combinations([0, 1, 2, 3, 4, 5, 6], n)
  const fits = all.filter((c) => (pref.length >= n ? c.every((d) => pref.includes(d)) : pref.every((d) => c.includes(d))))
  const pool = fits.length ? fits : all
  const maxStreak = level === 'beginner' ? 3 : 7
  const ok = pool.filter((c) => streak(c) <= maxStreak)
  const use = ok.length ? ok : pool
  return [best, ...use.sort((a, b) => spread(a) - spread(b))].filter((c, i, arr) => arr.findIndex((x) => x.join() === c.join()) === i)
}

export function scheduleWeek(input: {
  archetype: Archetype; level: Level; daysPerWeek: number; preferredDays?: number[]
}): Schedule {
  const { archetype, level, daysPerWeek } = input
  const split = splitFor(archetype, daysPerWeek)
  const n = split.strengthDays + split.runDays
  const templates = weekTemplates(split.strengthDays)
  const mix = runMix(archetype, split.runDays, daysPerWeek)
  const lowerOf = (t: string) => TEMPLATES[t]!.lowerBodyLoad

  let best: Option | undefined
  const fixedDays = !!input.preferredDays && input.preferredDays.length >= n
  const candidates = daySets(n, input.preferredDays, level)
  for (const trainDays of candidates) {
    for (const runDays of combinations(trainDays, split.runDays)) {
      const strengthDays = trainDays.filter((d) => !runDays.includes(d))
      const heavy = strengthDays.filter((_, i) => lowerOf(templates[i]!) === 'heavy')
      let heavyAdjacent = 0
      for (const d of heavy) if (heavy.includes(mod7(d + 1)) && heavy.length < 7) heavyAdjacent++
      for (const kinds of permutations(mix)) {
        let violations = 0
        kinds.forEach((k, i) => { if (k !== 'easy' && !runPlacementOk(runDays[i]!, heavy)) violations++ })
        const hardDays = runDays.filter((_, i) => kinds[i] !== 'easy')
        let hardAdjacent = 0
        for (const d of hardDays) if (hardDays.includes(mod7(d + 1))) hardAdjacent++
        const li = kinds.indexOf('long')
        const o: Option = {
          trainDays, runDays, kinds, violations, hardAdjacent, heavyAdjacent,
          longEarly: li >= 0 ? 7 - runDays[li]! : 0, spread: spread(trainDays),
        }
        if (!best || better(o, best)) best = o
      }
    }
    if (best && best.violations === 0 && best.heavyAdjacent === 0 && (fixedDays || best.hardAdjacent === 0)) break   // first (best-spread) set that works
  }
  const chosen = best ?? { trainDays: candidates[0]!, runDays: [], kinds: [], violations: 0, hardAdjacent: 0, heavyAdjacent: 0, longEarly: 0, spread: 0 }
  const days: ScheduledDay[] = Array.from({ length: 7 }, (_, weekday) => ({ weekday, type: 'rest' as const, lower: 'none' as const }))
  let si = 0
  const heavy: number[] = []
  const strengthDays = chosen.trainDays.filter((d) => !chosen.runDays.includes(d))
  strengthDays.forEach((d, i) => { if (lowerOf(templates[i]!) === 'heavy') heavy.push(d) })
  for (const d of chosen.trainDays) {
    const ri = chosen.runDays.indexOf(d)
    if (ri >= 0) {
      const slot = chosen.kinds[ri]!
      const bad = slot !== 'easy' && !runPlacementOk(d, heavy)
      days[d] = { weekday: d, type: 'run', runSlot: bad ? 'easy' : slot, slotIndex: ri, downgraded: bad, lower: 'none' }
    } else {
      const t = templates[si++]!
      days[d] = { weekday: d, type: 'strength', template: t, lower: lowerOf(t) }
    }
  }
  // run slots follow the chosen (permuted) order by weekday
  const runKinds = chosen.runDays.map((_, i) => chosen.kinds[i]!)
  return { days, templates, runKinds, heavy }
}

function better(a: Option, b: Option): boolean {
  const ka = [a.violations, a.hardAdjacent, a.heavyAdjacent, a.longEarly, a.spread]
  const kb = [b.violations, b.hardAdjacent, b.heavyAdjacent, b.longEarly, b.spread]
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i]! < kb[i]!
  return false
}

/** Days between a weekday and the nearest heavy lower-body day (cyclic); 0 when there is no heavy day. */
export function gapToHeavy(weekday: number, heavy: number[]): number {
  if (!heavy.length) return 0
  return Math.min(...heavy.map((h) => Math.min(mod7(weekday - h), mod7(h - weekday))))
}
