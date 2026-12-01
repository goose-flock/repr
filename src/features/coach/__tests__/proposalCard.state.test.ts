// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import type { ChangeProposal } from '../../../coach/m2'
import {
  STALE_NOTICE, UNDO_MS, applyKind, applyLabel, cardLabel, cardReduce, cardStatus, hasPreview, initialCard, isProgramProposal, parseFigure,
  startsToday, usesRunr, weekRows, weekStrip, type CardEvent, type CardState,
} from '../proposalCard.state'

const proposal = (id: string): ChangeProposal => ({
  id, request: { kind: 'deload_week' }, summary: 'An easy week.', before: ['4 sets'], after: ['3 sets'], scope: 'week', basedOn: 'r1',
})

const run = (s: CardState, ...events: CardEvent[]): CardState => events.reduce(cardReduce, s)

describe('proposal card', () => {
  it('starts open, and applies once: a second tap while applying does nothing', () => {
    const s = initialCard(proposal('p1'))
    expect(s.phase).toBe('open')
    const applying = cardReduce(s, { type: 'apply' })
    expect(applying.phase).toBe('applying')
    expect(cardReduce(applying, { type: 'apply' })).toBe(applying)
  })

  it('apply, then Undo for five seconds, then it settles as Applied', () => {
    const s = run(initialCard(proposal('p1')), { type: 'apply' }, { type: 'applied' })
    expect(s.phase).toBe('applied')
    expect(UNDO_MS).toBe(5000)
    expect(cardStatus(s.phase)).toBe('Applied')
    expect(run(s, { type: 'expire' }).phase).toBe('settled')
    // Undo after it settled is gone.
    expect(run(s, { type: 'expire' }, { type: 'undo' }).phase).toBe('settled')
  })

  it('undo inside the window puts the plan back', () => {
    const s = run(initialCard(proposal('p1')), { type: 'apply' }, { type: 'applied' }, { type: 'undo' })
    expect(s.phase).toBe('undoing')
    expect(run(s, { type: 'undone' }).phase).toBe('undone')
    const failed = run(s, { type: 'undo_failed' })
    expect(failed.phase).toBe('settled')
    expect(failed.error).toMatch(/undone/)
  })

  it('a stale proposal is replaced by the fresh one, with the notice, and can be applied again', () => {
    const s = run(initialCard(proposal('old')), { type: 'apply' }, { type: 'stale', fresh: proposal('new') })
    expect(s.phase).toBe('open')
    expect(s.proposal.id).toBe('new')
    expect(s.stale).toBe(true)
    expect(STALE_NOTICE).toBe('Your plan moved on; here is the updated change.')
    const done = run(s, { type: 'apply' }, { type: 'applied' })
    expect(done.phase).toBe('applied')
    expect(done.stale).toBe(false)
    expect(done.proposal.id).toBe('new')
  })

  it('a refused apply goes back to open with the reason', () => {
    const s = run(initialCard(proposal('p1')), { type: 'apply' }, { type: 'failed', reason: 'That is more than the time you have.' })
    expect(s.phase).toBe('open')
    expect(s.error).toBe('That is more than the time you have.')
    // and the error clears on the next try
    expect(cardReduce(s, { type: 'apply' }).error).toBeUndefined()
  })

  it('Not now closes it, and only while it is open', () => {
    expect(run(initialCard(proposal('p1')), { type: 'decline' }).phase).toBe('declined')
    const applied = run(initialCard(proposal('p1')), { type: 'apply' }, { type: 'applied' })
    expect(cardReduce(applied, { type: 'decline' })).toBe(applied)
  })

  it('a card already decided in a thread is a quiet record', () => {
    expect(initialCard(proposal('p1'), 'applied').phase).toBe('settled')
    expect(initialCard(proposal('p1'), 'declined').phase).toBe('declined')
    expect(cardStatus('open')).toBeNull()
    expect(cardStatus('declined')).toBe('Not now')
    expect(cardStatus('undone')).toBe('Undone')
  })

  it('ignores events from the wrong phase', () => {
    const open = initialCard(proposal('p1'))
    expect(cardReduce(open, { type: 'applied' })).toBe(open)
    expect(cardReduce(open, { type: 'undo' })).toBe(open)
    expect(cardReduce(open, { type: 'expire' })).toBe(open)
  })
})

describe('proposal card: applied from outside (the "Apply program" slab)', () => {
  it('an open card takes the apply and shows Undo; any other phase ignores it', () => {
    const open = initialCard(proposal('p1'))
    expect(cardReduce(open, { type: 'applied_elsewhere' }).phase).toBe('applied')
    const applied = cardReduce(open, { type: 'applied_elsewhere' })
    expect(run(applied, { type: 'expire' }).phase).toBe('settled')
    const declined = run(open, { type: 'decline' })
    expect(cardReduce(declined, { type: 'applied_elsewhere' })).toBe(declined)
  })
})

describe('Goosie card: what it shows', () => {
  const base = proposal('p1')

  it('a proposal with a label, title, rows or week is the new card; a bare one keeps the old look', () => {
    expect(hasPreview(base)).toBe(false)
    expect(hasPreview({ ...base, label: 'TODAY · PROPOSED' })).toBe(true)
    expect(hasPreview({ ...base, title: 'Upper, 48 min' })).toBe(true)
    expect(hasPreview({ ...base, rows: [{ name: 'Pull-up' }] })).toBe(true)
    expect(hasPreview({ ...base, week: [{ weekday: 0, title: 'Lower', kind: 'session' }] })).toBe(true)
    expect(hasPreview({ ...base, rows: [], week: [] })).toBe(false)
  })

  it('the label follows the life of the card', () => {
    expect(cardLabel('TODAY · PROPOSED', 'open')).toBe('TODAY · PROPOSED')
    expect(cardLabel('TODAY · PROPOSED', 'applying')).toBe('TODAY · PROPOSED')
    expect(cardLabel('TODAY · PROPOSED', 'applied')).toBe('TODAY · APPLIED')
    expect(cardLabel('TODAY · PROPOSED', 'undoing')).toBe('TODAY · APPLIED')
    expect(cardLabel('NEXT WEEK · PROPOSED', 'settled')).toBe('NEXT WEEK · APPLIED')
    expect(cardLabel('2 WEEKS · PROPOSED', 'declined')).toBe('2 WEEKS · NOT NOW')
    expect(cardLabel('WEEK · PROPOSED', 'undone')).toBe('WEEK · UNDONE')
  })

  it('the button says Apply, Apply anyway after a warning, OK for a check-in', () => {
    expect(applyKind(base)).toBe('apply')
    expect(applyKind({ ...base, warning: 'Above your usual jump; best is 92.5 kg × 5' })).toBe('anyway')
    expect(applyKind({ ...base, confirmOnly: true })).toBe('ok')
    // a check-in is never "anyway", even with a warning
    expect(applyKind({ ...base, confirmOnly: true, warning: 'x' })).toBe('ok')
    expect(applyLabel('apply', false)).toBe('Apply')
    expect(applyLabel('anyway', false)).toBe('Apply anyway')
    expect(applyLabel('ok', false)).toBe('OK')
    expect(applyLabel('anyway', true)).toBe('Applying')
  })

  it('only a program proposal is changed by talking', () => {
    expect(isProgramProposal({ ...base, scope: 'program' })).toBe(true)
    expect(isProgramProposal({ ...base, scope: 'week' })).toBe(false)
  })

  it('splits the engine figure into sets and reps and the load', () => {
    expect(parseFigure('4 × 5')).toEqual({ main: '4 × 5' })
    expect(parseFigure('+7.5 KG')).toEqual({ load: '+7.5 KG' })
    expect(parseFigure('26 kg')).toEqual({ load: '26 KG' })
    expect(parseFigure('4 × 5 · +7.5 KG')).toEqual({ main: '4 × 5', load: '+7.5 KG' })
    expect(parseFigure('3 × 10   30 KG')).toEqual({ main: '3 × 10', load: '30 KG' })
    expect(parseFigure('3 × 8 @ 57.5 lb')).toEqual({ main: '3 × 8', load: '57.5 LB' })
    expect(parseFigure('3 × 45 s')).toEqual({ main: '3 × 45 s' })
    expect(parseFigure('2 × 8-15 · FIND YOUR WEIGHT')).toEqual({ main: '2 × 8-15', load: 'FIND YOUR WEIGHT' })
    expect(parseFigure('')).toEqual({})
    expect(parseFigure(undefined)).toEqual({})
  })

  it('the week strip is seven days, Monday first: sessions in Repr, runs in Runr, the rest a dash', () => {
    const week = [
      { weekday: 0, title: 'Lower strength', kind: 'session' as const, minutes: 55 },
      { weekday: 1, title: 'Run', kind: 'run' as const, inRunr: true },
      { weekday: 3, title: 'Upper strength', kind: 'session' as const, minutes: 55 },
      { weekday: 4, title: 'Rest', kind: 'rest' as const },
      { weekday: 5, title: 'Run', kind: 'run' as const, minutes: 40 },
    ]
    expect(weekStrip(week).map((d) => d.letter).join('')).toBe('MTWTFSS')
    expect(weekStrip(week).map((d) => d.kind)).toEqual(['repr', 'runr', 'none', 'repr', 'none', 'runr', 'none'])
    expect(weekStrip([]).every((d) => d.kind === 'none')).toBe(true)
  })

  it('the week rows are the sessions and runs only, in order, with "IN RUNR" for a run that lives there', () => {
    const rows = weekRows([
      { weekday: 5, title: 'Run', kind: 'run', minutes: 40 },
      { weekday: 3, title: 'Upper strength', kind: 'session', minutes: 55 },
      { weekday: 1, title: 'Run', kind: 'run', inRunr: true, minutes: 40 },
      { weekday: 2, title: 'Rest', kind: 'rest' },
      { weekday: 0, title: 'Lower strength', kind: 'session', minutes: 55 },
    ])
    expect(rows).toEqual([
      { day: 'MON', title: 'Lower strength', kind: 'repr', right: '55 MIN' },
      { day: 'TUE', title: 'Run', kind: 'runr', right: 'IN RUNR' },
      { day: 'THU', title: 'Upper strength', kind: 'repr', right: '55 MIN' },
      { day: 'SAT', title: 'Run', kind: 'runr', right: '40 MIN' },
    ])
  })

  it('knows when the program reaches Runr', () => {
    expect(usesRunr({ ...base, week: [{ weekday: 1, title: 'Run', kind: 'run', inRunr: true }] })).toBe(true)
    expect(usesRunr({ ...base, week: [{ weekday: 1, title: 'Lower', kind: 'session' }] })).toBe(false)
    expect(usesRunr(base)).toBe(false)
  })

  it('"It\'s on Today" and the Start slab follow a change for today, not a week change or a check-in', () => {
    expect(startsToday({ ...base, scope: 'today', request: { kind: 'draft', focus: 'upper', minutes: 50 } })).toBe(true)
    expect(startsToday({ ...base, scope: 'today', request: { kind: 'swap', moveId: 'a', toMoveId: 'b', scope: 'today' } })).toBe(true)
    expect(startsToday({ ...base, scope: 'today', request: { kind: 'today', constraints: [] } })).toBe(true)
    expect(startsToday({ ...base, scope: 'week', request: { kind: 'move_day', from: 3, to: 1 } })).toBe(false)
    expect(startsToday({ ...base, scope: 'today', confirmOnly: true, request: { kind: 'checkin', sessionId: 's', cause: 'bad_day' } })).toBe(false)
    expect(startsToday({ ...base, scope: 'today', request: { kind: 'limit', area: 'shoulder', severity: 'careful' } })).toBe(false)
  })
})
