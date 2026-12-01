// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// One-sentence explanations for generated days and sessions (docs/COACH.md 4.10): at most 140 characters, plain words.
import type { Explanation, ReasonCode } from '../types'

export const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const MAX_EXPLANATION_CHARS = 140

const TEMPLATES: Partial<Record<ReasonCode, (p: Record<string, string | number>) => string>> = {
  day_focus: (p) => `${String(p.focus).charAt(0).toUpperCase()}${String(p.focus).slice(1)}, starting with ${p.lead} while you are fresh.`,
  run_placement: (p) => p.hard === 0
    ? p.dist === 1 ? `${p.kind} on ${p.day}: gentle enough to sit next to leg day.` : `${p.kind} on ${p.day}, spaced away from your heavy leg days.`
    : p.dist === 0
      ? `${p.kind} on ${p.day}: no heavy leg day this week, so it can go anywhere.`
      : `${p.kind} on ${p.day}, ${p.dist} days from heavy legs so both stay fresh.`,
  run_downgraded: (p) => `${p.day} is an easy run: no day this week sits far enough from heavy legs for a hard one.`,
  run_swapped: (p) => p.how === 'an easy run'
    ? `${p.day} is an easy run: only easy running while your ${p.area} is a limit.`
    : `${p.day} is ${p.how} instead of running, to keep the load off your ${p.area}.`,
  time_short: (p) => `Trimmed to fit your ${p.budget} minutes.`,
  readiness_low: (p) => p.readiness === 1
    ? `You rated readiness 1, so today is mobility and an easy session instead of lifting.`
    : `You're feeling beat up, so today is one set less per lift, no weight increases.`,
  soreness: (p) => `${p.groups} still sore, so today skips them and trains the rest.`,
  deload_planned: () => `Deload week: fewer sets and an easier effort, so the next block starts fresh.`,
  recovery: (p) => `${p.minutes} minutes of mobility instead of lifting, to help you recover.`,
  new_block: (p) => `Block ${p.block}: same main lifts, a few new accessories, and a little more volume.`,
  volume_growth: (p) => `Week ${p.week}: about one more set per muscle than last week.`,
  // A why for every day and the one-tap alternatives
  day_plan: (p) => `Week ${p.week} of 4: ${p.focus}${p.change ? `; ${p.change}` : ''}.`,
  deload_week: (p) => `Week ${p.week} of 4 is an easy week: fewer sets, easier effort, the same weights.`,
  rest_day: (p) => p.prev
    ? `Rest after ${p.prev}: muscles and joints rebuild between sessions${p.next ? `, so ${p.next} goes better` : ''}.`
    : `A planned rest day: you grow while you recover${p.next ? `, so ${p.next} goes better` : ''}.`,
  run_day: (p) => `${p.kind}, ${p.minutes} minutes${p.zone ? ` in zone ${p.zone}` : ''}: ${p.why}.`,
  generated: (p) => `Guided workout: ${p.focus}, the parts of your week that have had the least so far.`,
  without_swap: (p) => `No ${p.equipment} today: ${p.from} becomes ${p.to}.`,
  without_drop: (p) => `No ${p.equipment} today: ${p.from} is out, nothing else fits.`,
  spare_area: (p) => `Keeping load off your ${p.area} today.`,
  swap_today: (p) => `${p.to} instead of ${p.from} today.`,
  swap_block: (p) => `${p.to} instead of ${p.from} for the rest of the block.`,
  move_day: (p) => `${p.from}'s day moves to ${p.to}.`,
  skip_day: (p) => `${p.day} is skipped. The rest of the week stays as it is.`,
  limit_set: (p) => p.severity === 'avoid'
    ? `Nothing that loads your ${p.area}${p.weeks ? ` for ${p.weeks} week${p.weeks === 1 ? '' : 's'}` : ''}.`
    : `Going easy on your ${p.area}${p.weeks ? ` for ${p.weeks} week${p.weeks === 1 ? '' : 's'}` : ''}.`,
  limit_clear: (p) => `Your ${p.area} is back in the plan.`,
  week_deload: (p) => `Week ${p.week} of 4 becomes an easy week: fewer sets, easier effort, the same weights.`,
  replan: (p) => `A new ${p.weeks}-week block built from your history and your answers.`,
  schedule: (p) => `${p.days} days a week, about ${p.minutes} minutes each. Your history carries over.`,
  equipment_set: (p) => `Planning with ${p.equipment}. Moves that need anything else are out.`,
  // Composed sessions, retyped days, away weeks, check-in causes, careful exclusions
  draft: () => `Built from your picks. The coach sets sets, reps, loads and rest from your history.`,
  retype_day: (p) => `${p.day} becomes ${p.focus}${p.other ? `, and ${p.other} takes ${p.otherFocus}, so heavy leg days never sit back to back` : ''}.`,
  away: (p) => `Away until ${p.until}: sessions are built for ${p.equipment}.`,
  checkin_excused: (p) => `Next time ${p.name} stays ${p.load ? `at ${p.load}` : 'where it is'}${p.reps ? ` for ${p.reps}` : ''}. ${p.because} doesn't move the plan.`,
  careful_exclude: (p) => `No ${p.what} while the ${p.area} limit is on.`,
}

export function explain(code: ReasonCode, params: Record<string, string | number> = {}): Explanation {
  const f = TEMPLATES[code]
  let text = f ? f(params) : String(code)
  if (text.length > MAX_EXPLANATION_CHARS) text = text.slice(0, MAX_EXPLANATION_CHARS - 1).replace(/[\s,;:.-]+$/, '') + '.'
  return { code, params, text }
}

export function joinNames(names: string[]): string {
  const n = names.map((x) => x.toLowerCase())
  if (n.length <= 1) return n.join('')
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`
}
