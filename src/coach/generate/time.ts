// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Session time: the estimate (docs/COACH.md 4.6) and fitting a session into a minute budget.
import type { BodyArea, MuscleGroup, Pattern, PlannedExercise } from '../types'

export const WARMUP_FLAT_SEC = 300       // the 5-minute warm-up of 4.6; warm-up rehearsal sets are part of it, not extra
export const CHANGE_SEC = 45             // setting up for a new exercise
export const REP_SEC = 3.5

/** Seconds of work in one set of an item (4.6): mean reps x 3.5 s, or the hold or duration. A one-sided move counts both sides. */
export function setWorkSec(it: PlannedExercise): number {
  const base = it.holdSec != null ? it.holdSec : it.reps ? ((it.reps[0] + it.reps[1]) / 2) * REP_SEC : 30
  return Math.ceil(base) * (it.unilateral ? 2 : 1)
}

/** Total seconds: warm-up + for every exercise 45 s and, per set, work + rest. Supersets alternate and share one rest per round. */
export function estimateSeconds(items: readonly PlannedExercise[]): number {
  let total = WARMUP_FLAT_SEC
  const work = items.filter((i) => i.role !== 'warmup')
  let k = 0
  while (k < work.length) {
    const it = work[k]!
    const members = [it]
    if (it.group) while (work[k + members.length]?.group === it.group) members.push(work[k + members.length]!)
    const sets = Math.max(...members.map((m) => m.sets))
    const sec = members.reduce((a, m) => a + setWorkSec(m), 0)
    const rest = Math.max(...members.map((m) => m.restSec))
    total += CHANGE_SEC * members.length + sets * (sec + rest)
    k += members.length
  }
  return total
}

export function estimateMinutes(plan: { items: readonly PlannedExercise[] }): number {
  return Math.ceil(estimateSeconds(plan.items) / 60)
}

// ---- fitting ----

export interface FitEntry {
  item: PlannedExercise
  pattern: Pattern
  primary: MuscleGroup[]
  stresses: BodyArea[]
  ref?: unknown                          // caller bookkeeping, passed back to canDrop / onDrop
}
export interface FitOptions {
  budgetMin: number
  canDrop?: (e: FitEntry) => boolean     // false = protected (balance, minimum volume); relaxed as a last resort
  onDrop?: (e: FitEntry) => void
}
export interface FitResult { entries: FitEntry[]; dropped: FitEntry[]; setsCut: number; paired: number }

const OPPOSES: Partial<Record<Pattern, Pattern[]>> = {
  h_push: ['h_pull', 'v_pull'], v_push: ['v_pull', 'h_pull'], h_pull: ['h_push', 'v_push'], v_pull: ['v_push', 'h_push'],
  squat: ['hinge', 'core'], hinge: ['squat', 'lunge', 'core'], lunge: ['hinge', 'core'], core: ['squat', 'hinge', 'h_push', 'v_push', 'h_pull', 'v_pull', 'lunge'],
}

/**
 * Cut order (4.6): conditioning, accessory sets down to 2, pair accessories into supersets, last accessories (down to half
 * of them), remaining accessories, main sets down to 3, then harder cuts (sets 1, rest, warm-up rehearsal) so that the
 * estimate never exceeds the budget. Skill work and the first main lift are never dropped.
 */
export function fitToBudget(input: FitEntry[], opts: FitOptions): FitResult {
  const entries = input.map((e) => ({ ...e, item: { ...e.item } }))
  const dropped: FitEntry[] = []
  let setsCut = 0
  let paired = 0
  const limit = opts.budgetMin * 60
  const over = () => estimateSeconds(entries.map((e) => e.item)) > limit

  const firstMain = entries.find((e) => e.item.role === 'skill' || e.item.role === 'main')
  const drop = (e: FitEntry) => {
    // a lift's warm-up sets sit right in front of it and go with it
    let at = entries.indexOf(e)
    if (e.item.role !== 'warmup') while (at > 0 && entries[at - 1]!.item.role === 'warmup' && entries[at - 1] !== firstMain) { entries.splice(at - 1, 1); at -= 1 }
    entries.splice(at, 1)
    if (e.item.role === 'warmup') return
    dropped.push(e)
    opts.onDrop?.(e)
  }
  const dropLast = (role: PlannedExercise['role'], respect: boolean, keepAtLeast: number): boolean => {
    const pool = entries.filter((e) => e.item.role === role && e !== firstMain)
    if (pool.length <= keepAtLeast) return false
    for (let i = pool.length - 1; i >= 0; i--) {
      const e = pool[i]!
      if (respect && opts.canDrop && !opts.canDrop(e)) continue
      drop(e)
      return true
    }
    return false
  }
  const accessories = () => entries.filter((e) => e.item.role === 'accessory')
  const cutSets = (pred: (e: FitEntry) => boolean, floor: number): boolean => {
    const c = entries.filter((e) => pred(e) && e.item.sets > floor).sort((a, b) => b.item.sets - a.item.sets)
    const e = c[0]
    if (!e) return false
    e.item.sets -= 1
    setsCut += 1
    return true
  }

  // 1. conditioning
  while (over() && dropLast('conditioning', true, 0)) { /* keep dropping */ }
  // 2. accessory sets down to 2
  while (over() && cutSets((e) => e.item.role === 'accessory', 2)) { /* keep cutting */ }
  // 3. antagonist supersets share rest: what a coach does first in a short session, before any exercise goes
  while (over() && pairOne(entries)) paired += 1
  // 4. last accessories, down to half of them
  const half = Math.ceil(accessories().length / 2)
  while (over() && dropLast('accessory', true, half)) { /* keep dropping */ }
  // 5. remaining accessories
  while (over() && dropLast('accessory', true, 0)) { /* keep dropping */ }
  // 6. main sets down to 3
  while (over() && cutSets((e) => e.item.role === 'main' || e.item.role === 'skill', 3)) { /* keep cutting */ }
  // 7. harder cuts
  while (over() && cutSets((e) => e.item.role === 'accessory', 1)) { /* keep cutting */ }
  while (over() && cutSets((e) => e.item.role === 'main' || e.item.role === 'skill', 2)) { /* keep cutting */ }
  if (over()) for (const e of entries) e.item.restSec = Math.max(30, Math.round(e.item.restSec * 0.6))
  while (over() && dropLast('accessory', false, 0)) { /* protection relaxed */ }
  while (over() && dropLast('conditioning', false, 0)) { /* protection relaxed */ }
  while (over() && cutSets((e) => e.item.role === 'main' || e.item.role === 'skill', 1)) { /* keep cutting */ }
  if (over()) for (const e of entries) e.item.restSec = 30
  while (over() && entries.some((e) => e.item.role === 'warmup')) drop(entries.find((e) => e.item.role === 'warmup')!)
  // absolute fallback: keep the first lift, then others by order
  while (over()) {
    const extra = entries.filter((e) => e !== firstMain).pop()
    if (!extra) break
    drop(extra)
  }
  return { entries, dropped, setsCut, paired }
}

/** Pair the first compatible, adjacent-able accessories into a superset. Returns false when no pair is left. */
function pairOne(entries: FitEntry[]): boolean {
  const acc = entries.filter((e) => e.item.role === 'accessory' && !e.item.group)
  for (let i = 0; i < acc.length; i++) {
    for (let j = i + 1; j < acc.length; j++) {
      const a = acc[i]!
      const b = acc[j]!
      const ok = (OPPOSES[a.pattern] ?? []).includes(b.pattern) && !a.stresses.some((s) => b.stresses.includes(s)) &&
        !a.item.unilateral && !b.item.unilateral && Math.abs(a.item.sets - b.item.sets) <= 1
      if (!ok) continue
      const sets = Math.min(a.item.sets, b.item.sets)
      a.item.sets = sets
      b.item.sets = sets
      const id = `ss${entries.filter((e) => e.item.group).length / 2 + 1}`
      a.item.group = id
      b.item.group = id
      entries.splice(entries.indexOf(b), 1)
      entries.splice(entries.indexOf(a) + 1, 0, b)
      return true
    }
  }
  return false
}
