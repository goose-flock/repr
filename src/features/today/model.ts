// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Today screen model: reads the repositories and returns plain data for the screen.
 * No react-native imports, so vitest runs it against the in-memory database.
 */
import type { Repos } from '../../data/repo'
import type { Block, BlockExercise, Workout } from '../../data/repo/workout'
import type { Program } from '../../data/repo/program'
import type { SessionSet } from '../../data/repo/session'
import {
  blockDetail, blockSets, blockTitle, clock, dayLabel, estimateMinutes, formatKm, lastTimeText, type ExLine, type Unit,
} from './format'

export interface Stat { value: string; label: string }
export interface BlockLine { index: number; title: string; detail: string }
export interface LaterLine { key: string; label: string; right: string }
export interface NextSession {
  kind: 'workout' | 'run'
  title: string
  programDayId: string
  workoutId?: string
  stats: Stat[]
  lines: BlockLine[]
}
export interface LastSession { id: string; name: string; workoutId?: string }
export interface TodayModel {
  program: { name: string; weekNumber: number; weekCount: number } | null
  next: NextSession | null
  later: LaterLine[]
  last: LastSession | null
  /** A session that was started and never finished: the slab continues it. */
  activeSession: { id: string; name: string } | null
  hasHistory: boolean
  /** Load time, epoch ms (the header date). */
  now: number
}

async function lastTime(repos: Repos, exerciseId: string, unit: Unit): Promise<string | undefined> {
  const sets: SessionSet[] = await repos.sessions.lastSessionSets(exerciseId)
  if (!sets.length) return undefined
  // top set by load, then reps
  const top = [...sets].sort((a, b) => (b.weightKg ?? b.addedLoadKg ?? 0) - (a.weightKg ?? a.addedLoadKg ?? 0) || (b.reps ?? 0) - (a.reps ?? 0))[0]
  return blockLastTime(top, unit)
}

function blockLastTime(s: SessionSet, unit: Unit): string {
  return lastTimeText({ kg: s.weightKg ?? s.addedLoadKg, reps: s.reps, durationSec: s.durationSec, distanceM: s.distanceM }, unit)
}

async function exLines(repos: Repos, b: Block, unit: Unit): Promise<ExLine[]> {
  const out: ExLine[] = []
  for (const e of b.exercises as BlockExercise[]) {
    const ex = await repos.exercises.get(e.exerciseId)
    out.push({ name: ex?.name ?? 'Exercise', e, last: await lastTime(repos, e.exerciseId, unit) })
  }
  return out
}

export async function describeWorkout(repos: Repos, w: Workout, unit: Unit): Promise<{ lines: BlockLine[]; sets: number; minutes: number }> {
  const lines: BlockLine[] = []
  let sets = 0
  for (const [i, b] of w.blocks.entries()) {
    const exs = await exLines(repos, b, unit)
    sets += blockSets(b)
    lines.push({ index: i + 1, title: blockTitle(exs, b), detail: blockDetail(b, exs, unit) })
  }
  return { lines, sets, minutes: w.estMinutes ?? estimateMinutes(w.blocks) }
}

function weekOf(p: Program, weekNumber: number) {
  return p.weeks.find((w) => w.weekNumber === weekNumber)
}

export async function loadToday(repos: Repos, unit: Unit = 'kg'): Promise<TodayModel> {
  const [active, recent, program] = await Promise.all([repos.sessions.active(), repos.sessions.list({ limit: 1 }), repos.programs.active()])
  const lastRow = recent[0]
  const model: TodayModel = {
    program: null, next: null, later: [], hasHistory: !!lastRow, now: Date.now(),
    last: lastRow ? { id: lastRow.id, name: lastRow.name } : null,
    activeSession: active ? { id: active.id, name: active.name } : null,
  }
  if (lastRow) {
    const full = await repos.sessions.get(lastRow.id)
    if (full && model.last) model.last.workoutId = full.workoutId
  }
  if (!program) return model

  const nd = await repos.programs.nextDay(program.id)
  model.program = { name: program.name, weekNumber: nd?.weekNumber ?? program.weeks.at(-1)?.weekNumber ?? 1, weekCount: program.weeks.length }
  if (!nd) return model

  const done = new Set(await repos.programs.doneDayIds(program.id))
  const week = weekOf(program, nd.weekNumber)
  const day = nd.day

  if (day.type === 'workout' && day.workoutId) {
    const w = await repos.workouts.get(day.workoutId)
    if (w) {
      const d = await describeWorkout(repos, w, unit)
      model.next = {
        kind: 'workout', title: w.name, programDayId: day.id, workoutId: w.id, lines: d.lines,
        stats: [
          { value: String(d.minutes), label: 'min' },
          { value: String(d.sets), label: 'sets' },
          { value: String(w.blocks.length), label: 'blocks' },
        ],
      }
    }
  } else if (day.type === 'run' && day.run) {
    const r = day.run
    const stats: Stat[] = []
    if (r.durationSec) stats.push({ value: String(Math.round(r.durationSec / 60)), label: 'min' })
    if (r.distanceM) stats.push({ value: formatKm(r.distanceM), label: 'km' })
    model.next = {
      kind: 'run', title: r.description ?? 'Run', programDayId: day.id, stats,
      lines: [{ index: 1, title: r.description ?? 'Run', detail: `${r.distanceM ? `${formatKm(r.distanceM)} km · ` : ''}${r.durationSec ? `${clock(r.durationSec)} · ` : ''}in Runr` }],
    }
  }

  // Later this week: the rest of this week's workout/run days that are not done.
  if (week) {
    for (const d of [...week.days].sort((a, b) => a.dayNumber - b.dayNumber)) {
      if (d.dayNumber <= day.dayNumber || done.has(d.id)) continue
      if (d.type === 'run' && d.run) {
        const km = d.run.distanceM ? ` ${formatKm(d.run.distanceM)} km` : ''
        model.later.push({ key: d.id, label: `${dayLabel(d.dayNumber)} · ${d.run.description ?? 'Run'}${d.run.description ? '' : km}`.trim(), right: 'in Runr' })
      } else if (d.type === 'workout' && d.workoutId) {
        const w = await repos.workouts.get(d.workoutId)
        if (w) model.later.push({ key: d.id, label: `${dayLabel(d.dayNumber)} · ${w.name}`, right: `${w.estMinutes ?? estimateMinutes(w.blocks)} min` })
      }
    }
  }
  return model
}

/** Start the planned session (template + program day), or a quick start when there is no plan. */
export async function startNext(repos: Repos, next: NextSession | null): Promise<string> {
  if (next?.kind === 'workout' && next.workoutId) {
    return (await repos.sessions.start({ name: next.title, workoutId: next.workoutId, programDayId: next.programDayId })).id
  }
  return quickStart(repos)
}

export async function quickStart(repos: Repos): Promise<string> {
  return (await repos.sessions.start({ name: 'Workout' })).id
}

/** Same session as last time: its template when it had one, else its exercises with the same set counts. */
export async function repeatLast(repos: Repos, last: LastSession): Promise<string> {
  if (last.workoutId && (await repos.workouts.get(last.workoutId))) {
    return (await repos.sessions.start({ name: last.name, workoutId: last.workoutId })).id
  }
  const prev = await repos.sessions.get(last.id)
  const s = await repos.sessions.start({ name: last.name })
  for (const ex of prev?.exercises ?? []) {
    const n = ex.sets.filter((x) => x.kind === 'work').length
    await repos.sessions.addExercise(s.id, ex.exerciseId, { sets: Math.max(1, n), blockPosition: ex.blockPosition, blockType: ex.blockType })
  }
  return s.id
}
