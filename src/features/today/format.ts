// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Pure text for the Today screen. No react-native, no repositories. */
import type { Block, BlockExercise } from '../../data/repo/workout'

export type Unit = 'kg' | 'lb'
export interface ExLine { name: string; e: BlockExercise; last?: string }

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 2026-11-05 -> "Thu 5 Nov". */
export function formatDate(ms: number): string {
  const d = new Date(ms)
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

export function dayLabel(dayNumber: number): string {
  return `Day ${dayNumber}`
}

/** Header label above the hero: "Next · week 3 of 4 · hybrid base". */
export function nextLabel(program: { name: string; weekNumber: number; weekCount: number } | null): string {
  if (!program) return 'Next'
  return `Next · week ${program.weekNumber} of ${program.weekCount} · ${program.name}`
}

export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function formatKm(m: number): string {
  return String(Number((m / 1000).toFixed(1)))
}

/** Stored kg -> display number in the chosen unit, no trailing zeros. */
export function loadText(kg: number, unit: Unit): string {
  const v = unit === 'lb' ? kg * 2.2046226 : kg
  return `${Number(v.toFixed(1))} ${unit}`
}

export function repsText(e: { repsMin?: number; repsMax?: number }): string | undefined {
  if (e.repsMin == null && e.repsMax == null) return undefined
  const lo = e.repsMin ?? e.repsMax!
  const hi = e.repsMax ?? lo
  return lo === hi ? String(lo) : `${lo}–${hi}`
}

/** "last time 100 kg × 5" from the top set of the previous session. */
export function lastTimeText(s: { kg?: number; reps?: number; durationSec?: number; distanceM?: number }, unit: Unit): string {
  const parts: string[] = []
  if (s.distanceM) parts.push(`${formatKm(s.distanceM)} km`)
  if (s.durationSec && !s.reps) parts.push(clock(s.durationSec))
  if (s.kg) parts.push(loadText(s.kg, unit))
  if (s.reps) parts.push(parts.length ? `× ${s.reps}` : `${s.reps} reps`)
  return parts.length ? `last time ${parts.join(' ')}` : 'last time done'
}

/** Sets in a block, as the plan counts them. */
export function blockSets(b: Block): number {
  switch (b.type) {
    case 'straight':
      return b.exercises.reduce((n, e) => n + (e.sets ?? 0), 0)
    case 'superset':
    case 'circuit':
      return b.exercises.reduce((n, e) => n + (b.rounds ?? e.sets ?? 0), 0)
    case 'interval':
      return b.rounds ?? b.exercises[0]?.sets ?? 0
    default:
      return 0
  }
}

/** Rough minutes when the template has no estimate: 2.5 min per set, 5 per timed block. */
export function estimateMinutes(blocks: Block[]): number {
  let m = 0
  for (const b of blocks) {
    const sets = blockSets(b)
    if (sets) m += sets * 2.5
    else m += (b.targetDurationSec ?? b.exercises[0]?.durationSec ?? 300) / 60
  }
  return Math.max(1, Math.round(m))
}

export function blockTitle(exs: ExLine[], b: Block): string {
  if (b.name) return b.name
  return exs.map((x) => x.name).join(' + ') || 'Block'
}

const KIND: Record<string, string> = { straight: '', superset: 'Superset', circuit: 'Circuit', interval: 'Intervals', continuous: 'Continuous', run: 'Run' }

/** Second line of a block row: "Superset · 3 × 8 / 3 × 6 · bodyweight · last time …". */
export function blockDetail(b: Block, exs: ExLine[], unit: Unit): string {
  const parts: string[] = []
  if (KIND[b.type]) parts.push(KIND[b.type])
  const first = exs[0]?.e
  if (b.type === 'interval' && first) {
    const rounds = b.rounds ?? first.sets ?? 1
    const work = first.workSec ?? first.durationSec
    parts.push(`${rounds} × ${work ? clock(work) : '?'} on${first.restAfterSec ? ` / ${clock(first.restAfterSec)} off` : ''}`)
  } else if (b.type === 'run' || b.type === 'continuous') {
    const dist = b.targetDistanceM ?? first?.distanceM
    const dur = b.targetDurationSec ?? first?.durationSec
    if (dist) parts.push(`${formatKm(dist)} km`)
    if (dur) parts.push(clock(dur))
    if (b.type === 'run') parts.push('in Runr')
  } else {
    const rounds = b.type === 'superset' || b.type === 'circuit' ? b.rounds : undefined
    parts.push(
      exs.map(({ e }) => {
        const n = rounds ?? e.sets ?? 1
        const r = repsText(e) ?? (e.durationSec ? clock(e.durationSec) : undefined)
        return r ? `${n} × ${r}` : `${n} sets`
      }).join(' / '),
    )
    const loads = exs.map(({ e }) => e.loadKg).filter((x): x is number => x != null && x > 0)
    if (loads.length) parts.push([...new Set(loads.map((l) => loadText(l, unit)))].join(' / '))
    else if (!exs.some((x) => x.last)) parts.push('bodyweight')
    const last = exs.find((x) => x.last)?.last
    if (last) parts.push(last)
  }
  return parts.join(' · ')
}
