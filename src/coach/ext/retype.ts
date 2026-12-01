// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// "Make Wednesday an upper day". A day of the program gets another focus for the
// rest of the block; when the new focus is a heavy leg day next to another one, the two days trade types so two lower days
// never sit back to back. The override stores the trade, so applying it later is a pure function of the record.
import type { Assessment, DayPlan, PoolMove, Program, WeekPlan } from '../types'
import type { RetypeFocus } from '../m2'
import type { WeekIdx } from '../generate/exercise'
import { explain, WEEKDAY_NAMES } from '../generate/text'
import { FOCUS_LABEL, FOCUS_PATTERNS, focusOfPlan, isHeavyFocus, rebuildSession } from './rebuild'
import type { OverrideEnv } from './overrides'

export interface RetypePlan { trade?: { weekday: number; focus: RetypeFocus }; sentence: string }

/** Is the retype possible in this week, and does a neighbour have to trade? */
export function planRetype(
  week: WeekPlan | undefined, weekday: number, focus: RetypeFocus, pool: ReadonlyMap<string, PoolMove>,
): { ok: true; plan: RetypePlan } | { ok: false; reason: string } {
  const day = week?.days.find((d) => d.weekday === weekday)
  const name = WEEKDAY_NAMES[weekday] ?? 'That day'
  if (!day?.session) return { ok: false, reason: `${name} is not a strength day, so there is nothing to change.` }
  const old = focusOfPlan(day.session, pool)
  if (old === focus) return { ok: false, reason: `${name} is already ${FOCUS_LABEL[focus].toLowerCase()}.` }
  let trade: RetypePlan['trade']
  if (isHeavyFocus(focus)) {
    const next = (week?.days ?? []).filter((d) => d.session && Math.abs(d.weekday - weekday) === 1 && d.lowerBodyLoad === 'heavy')
    if (next.length > 1) return { ok: false, reason: 'Heavy leg days need a day between them.' }
    if (next.length === 1) {
      const n = next[0]!
      if (isHeavyFocus(old)) return { ok: false, reason: 'Heavy leg days need a day between them.' }
      trade = { weekday: n.weekday, focus: old }
    }
  }
  const sentence = explain('retype_day', {
    day: name, focus: FOCUS_LABEL[focus].toLowerCase(),
    ...(trade ? { other: WEEKDAY_NAMES[trade.weekday]!, otherFocus: FOCUS_LABEL[trade.focus].toLowerCase() } : {}),
  }).text
  return { ok: true, plan: { ...(trade ? { trade } : {}), sentence } }
}

/** One day of a week, rebuilt as `focus`. */
export function retypedDay(
  p: Program, d: DayPlan, focus: RetypeFocus, wi: WeekIdx, abs: number, assessment: Assessment, env: OverrideEnv,
): DayPlan {
  if (!d.session) return d
  const session = rebuildSession({
    program: p, assessment, env, patterns: FOCUS_PATTERNS[focus], wi, id: `${p.id}-retype-w${abs}-d${d.weekday}`, tag: `retype:${focus}:${d.weekday}`,
    label: FOCUS_LABEL[focus],
  })
  return {
    ...d, type: 'strength', lowerBodyLoad: isHeavyFocus(focus) ? 'heavy' : 'none', session,
    explanation: explain('retype_day', { day: WEEKDAY_NAMES[d.weekday]!, focus: FOCUS_LABEL[focus].toLowerCase() }),
  }
}
