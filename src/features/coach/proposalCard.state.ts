// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The life of one proposal card as a pure state machine, so the rules are tested without a screen:
// Apply once, a stale proposal swaps to the fresh one with a notice, Undo for five seconds, then it settles.
import type { ChangeProposal, ProposalRow, WeekPreviewDay } from '../../coach/m2'

export type CardPhase = 'open' | 'applying' | 'applied' | 'undoing' | 'settled' | 'undone' | 'declined'

export interface CardState {
  phase: CardPhase
  proposal: ChangeProposal
  /** Shown above the summary after a stale proposal was replaced. */
  stale: boolean
  /** The engine's reason when Apply or Undo did not go through. */
  error?: string
}

export type CardEvent =
  | { type: 'apply' }
  | { type: 'applied' }
  | { type: 'stale'; fresh: ChangeProposal }
  | { type: 'failed'; reason: string }
  | { type: 'undo' }
  | { type: 'undone' }
  | { type: 'undo_failed' }
  | { type: 'expire' }
  | { type: 'decline' }
  /** Something outside the card applied it (the "Apply program" slab) and the engine said ok. */
  | { type: 'applied_elsewhere' }

export const STALE_NOTICE = 'Your plan moved on; here is the updated change.'
export const UNDO_MS = 5000

export function initialCard(proposal: ChangeProposal, decided?: 'applied' | 'declined'): CardState {
  return { phase: decided === 'applied' ? 'settled' : decided === 'declined' ? 'declined' : 'open', proposal, stale: false }
}

export function cardReduce(s: CardState, e: CardEvent): CardState {
  switch (e.type) {
    case 'apply':
      return s.phase === 'open' ? { ...s, phase: 'applying', error: undefined } : s
    case 'applied':
      return s.phase === 'applying' ? { ...s, phase: 'applied', stale: false, error: undefined } : s
    case 'stale':
      return s.phase === 'applying' ? { phase: 'open', proposal: e.fresh, stale: true } : s
    case 'failed':
      return s.phase === 'applying' ? { ...s, phase: 'open', error: e.reason } : s
    case 'undo':
      return s.phase === 'applied' ? { ...s, phase: 'undoing' } : s
    case 'undone':
      return s.phase === 'undoing' ? { ...s, phase: 'undone' } : s
    case 'undo_failed':
      return s.phase === 'undoing' ? { ...s, phase: 'settled', error: 'That could not be undone.' } : s
    case 'expire':
      return s.phase === 'applied' ? { ...s, phase: 'settled' } : s
    case 'decline':
      return s.phase === 'open' ? { ...s, phase: 'declined' } : s
    case 'applied_elsewhere':
      return s.phase === 'open' ? { ...s, phase: 'applied', error: undefined } : s
  }
}

/** The small caps word after the label: nothing while it is open. */
export function cardStatus(phase: CardPhase): string | null {
  switch (phase) {
    case 'applied': case 'settled': return 'Applied'
    case 'undone': return 'Undone'
    case 'declined': return 'Not now'
    default: return null
  }
}

// ---- the Goosie card: label row, title, week strip, rows, engine sentence, buttons --------------------

/** A proposal that carries a preview (label, title, rows or a week) is drawn as the new card; any other keeps the plain look. */
export function hasPreview(p: ChangeProposal): boolean {
  return !!(p.label || p.title || p.rows?.length || p.week?.length)
}

/** "TODAY · PROPOSED" becomes "TODAY · APPLIED", "TODAY · NOT NOW" and so on as the card moves on. */
export function cardLabel(label: string, phase: CardPhase): string {
  const base = label.replace(/\s*·\s*PROPOSED$/i, '')
  const word = phase === 'undoing' ? 'Applied' : cardStatus(phase)
  return word ? `${base} · ${word.toUpperCase()}` : label
}

export type ApplyKind = 'apply' | 'anyway' | 'ok'

/** The one button that applies: "Apply", "Apply anyway" when the engine warns about a typed number, "OK" for a check-in. */
export function applyKind(p: ChangeProposal): ApplyKind {
  if (p.confirmOnly) return 'ok'
  if (p.warning) return 'anyway'
  return 'apply'
}

export function applyLabel(kind: ApplyKind, applying: boolean): string {
  if (applying) return kind === 'ok' ? 'Saving' : 'Applying'
  return kind === 'anyway' ? 'Apply anyway' : kind === 'ok' ? 'OK' : 'Apply'
}

/** A program proposal is changed by talking: its left button is "Change something", not "Not now". */
export function isProgramProposal(p: ChangeProposal): boolean {
  return p.scope === 'program'
}

export interface FigureView {
  /** "4 × 5" */
  main?: string
  /** "+7.5 KG", or "FIND YOUR WEIGHT" for a first session on a loaded move */
  load?: string
}

const LOAD_TAIL = /(\+?\d[\d.,]*\s*(?:kg|lbs?)|find your weight)\s*$/i

/** Splits an engine figure ("4 × 5", "+7.5 KG", "4 × 5 · +7.5 KG") into the sets and reps part and the load part. */
export function parseFigure(figure: string | undefined): FigureView {
  if (!figure) return {}
  const f = figure.trim()
  const m = LOAD_TAIL.exec(f)
  if (!m) return { main: f }
  const main = f.slice(0, m.index).replace(/[\s·|,@]+$/, '')
  return { ...(main ? { main } : {}), load: m[1].replace(/\s+/g, ' ').toUpperCase() }
}

export type RowEgg = 'pr' | 'plain'

export function rowEgg(r: ProposalRow): RowEgg {
  return r.pr ? 'pr' : 'plain'
}

const WEEKDAY_LETTER = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const WEEKDAY_SHORT = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']

export interface StripDay {
  letter: string
  /** none = a dash; repr = a session (the app's accent); runr = a run (Air). */
  kind: 'none' | 'repr' | 'runr'
}

/** Seven days, Monday first. A day the preview does not name, or names as rest, is a dash. */
export function weekStrip(week: WeekPreviewDay[]): StripDay[] {
  return WEEKDAY_LETTER.map((letter, i) => {
    const d = week.find((x) => x.weekday === i)
    return { letter, kind: !d || d.kind === 'rest' ? 'none' : d.kind === 'run' ? 'runr' : 'repr' }
  })
}

export interface DayRow {
  day: string
  title: string
  kind: 'repr' | 'runr'
  /** "55 MIN" or "IN RUNR" */
  right: string
}

/** The week's rows: sessions and runs in weekday order, rest days left out. A run that lives in Runr says so. */
export function weekRows(week: WeekPreviewDay[]): DayRow[] {
  return week
    .filter((d) => d.kind !== 'rest' && d.weekday >= 0 && d.weekday <= 6)
    .sort((a, b) => a.weekday - b.weekday)
    .map((d) => ({
      day: WEEKDAY_SHORT[d.weekday],
      title: d.title,
      kind: d.kind === 'run' ? 'runr' : 'repr',
      right: d.kind === 'run' && d.inRunr ? 'IN RUNR' : d.minutes !== undefined ? `${d.minutes} MIN` : '',
    }))
}

/** Whether any day of the preview is done in Runr: the program slab then says it applies to both apps. */
export function usesRunr(p: ChangeProposal): boolean {
  return !!p.week?.some((d) => d.kind === 'run' && d.inRunr)
}

/** After Apply on a proposal for today (a drafted session, a swap, a shortened day): the chat offers to start it. */
export function startsToday(p: ChangeProposal): boolean {
  if (p.confirmOnly || p.scope !== 'today') return false
  return p.request.kind === 'draft' || p.request.kind === 'today' || p.request.kind === 'swap'
}
