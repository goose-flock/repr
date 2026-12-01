// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// One templated sentence per change (docs/COACH.md 4.10). No model: the text is built from the same params that
// are stored on the Explanation, so every number in the sentence is a number in `params`.
import type { Explanation, ReasonCode } from '../types';

export const MAX_EXPLANATION_CHARS = 140;

type P = Record<string, string | number>;
/** Candidates from most to least specific; the first one within the limit wins. */
type Template = (p: P) => string[];

const kg = (v: string | number) => `${v} kg`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const rng = (a: string | number, b: string | number) => `${a}-${b}`;
const where = (p: P) => (p.area === 'body' ? '' : ` your ${p.area}`);

const T: Partial<Record<ReasonCode, Template>> = {
  top_of_range: (p) => [
    `You hit ${p.sets} x ${p.reps} on ${p.name} at ${kg(p.from)}, so next time it's ${kg(p.to)}.`,
    `You hit ${p.sets} x ${p.reps} on ${p.name}, so next time it's ${kg(p.to)}.`,
    `Top of the range hit, so ${p.name} goes to ${kg(p.to)}.`,
  ],
  load_up: (p) => [
    `You hit the target on ${p.name}, so next time it's ${kg(p.to)} instead of ${kg(p.from)}.`,
    `Target hit, so ${p.name} goes to ${kg(p.to)}.`,
  ],
  too_easy: (p) => p.unit === 'kg'
    ? [`You called ${p.name} too easy, so next time it's ${kg(p.to)} instead of ${kg(p.from)}.`, `Too easy, so ${p.name} goes to ${kg(p.to)}.`]
    : [`You called ${p.name} too easy, so the target moves from ${rng(p.fromMin, p.fromMax)} to ${rng(p.toMin, p.toMax)} reps.`,
       `Too easy, so ${p.name} now aims for ${rng(p.toMin, p.toMax)} reps.`],
  range_up: (p) => [
    `You hit the top of ${p.name} twice, so the target moves from ${rng(p.fromMin, p.fromMax)} to ${rng(p.toMin, p.toMax)} reps.`,
    `Top of the range twice, so ${p.name} now aims for ${rng(p.toMin, p.toMax)} reps.`,
  ],
  ladder_up: (p) => p.via === 'easy'
    ? [`You called ${p.name} too easy twice, so next time it's ${p.to}.`, `Too easy twice, so it's ${p.to} next.`]
    : [`You hit ${p.sets} x ${p.reps} on ${p.name} twice, so next time it's ${p.to}.`, `Top of the range twice, so it's ${p.to} next.`],
  hold_up: (p) => [
    `You held ${p.name} for ${p.from} s, so next time it's ${p.to} s.`,
    `Hold went well, so ${p.name} is ${p.to} s next.`,
  ],
  first_miss: (p) => p.load !== undefined
    ? [`You fell short of ${p.lo} reps on ${p.name} at ${kg(p.load)}, so next time repeats ${kg(p.load)}.`, `Short of ${p.lo} reps, so ${p.name} stays at ${kg(p.load)}.`]
    : [`You fell short of ${p.lo} on ${p.name}, so next time repeats the same target.`, `Short of the target, so ${p.name} repeats.`],
  missed_twice: (p) => p.unit === 'kg'
    ? [`Two sessions short of ${p.lo} reps at ${kg(p.from)}, so ${p.name} drops to ${kg(p.to)} to rebuild.`, `Two misses, so ${p.name} drops to ${kg(p.to)}.`]
    : p.unit === 's'
    ? [`Two sessions short of the hold on ${p.name}, so it drops from ${p.from} s to ${p.to} s to rebuild.`, `Two misses, so ${p.name} drops to ${p.to} s.`]
    : p.unit === 'rung'
    ? [`Two sessions short of ${p.lo} reps on ${p.name}, so it steps back to ${p.to} to rebuild.`, `Two misses, so it steps back to ${p.to}.`]
    : [`Two sessions short of ${p.lo} reps on ${p.name}, so the target drops to ${rng(p.toMin, p.toMax)} reps to rebuild.`, `Two misses, so ${p.name} aims for ${rng(p.toMin, p.toMax)} reps.`],
  calibrate: (p) => p.from !== undefined && p.reps !== undefined
    ? [
      Number(p.to) < Number(p.from)
        ? `You did ${kg(p.from)} for ${p.reps} on ${p.name}, so working sets start a little lower at ${kg(p.to)} to keep every rep clean.`
        : `You did ${kg(p.from)} for ${p.reps} on ${p.name}, so working sets start at ${kg(p.to)}.`,
      `Working sets for ${p.name} start at ${kg(p.to)}.`,
    ]
    : [
      `Your first sets on ${p.name} set the starting weight: ${kg(p.to)} for the working sets.`,
      `Starting weight for ${p.name} is ${kg(p.to)}.`,
    ],
  pain: (p) => [
    `${cap(String(p.name))} hurt${where(p)}, so next time it's ${p.to} instead.`,
    `${cap(String(p.name))} hurt, so it's ${p.to} next.`,
  ],
  pain_drop: (p) => [
    `${cap(String(p.name))} hurt${where(p)} and nothing safe fits, so it is out until it settles.`,
    `${cap(String(p.name))} hurt, so it is out until it settles.`,
  ],
  pain_repeat: (p) => [
    `Your ${p.area} hurt twice in ${p.days} days, so ${p.name} rests for ${p.weeks} weeks; see a professional if it persists.`,
    `${cap(String(p.area))} pain twice in ${p.days} days, so it rests ${p.weeks} weeks; see a professional if it persists.`,
  ],
  session_too_hard: (p) => [
    `You called the session too hard, so next time ${p.name} loses a set (${p.from} to ${p.to}).`,
    `Too hard, so ${p.name} goes from ${p.from} to ${p.to} sets.`,
  ],
  readiness_low: (p) => [
    `You're feeling beat up, so today is one set less per lift, no weight increases.`,
    `Readiness ${p.readiness}, so today is one set lighter.`,
  ],
  readiness_very_low: (p) => [
    `You rated readiness ${p.readiness}, so today is ${p.minutes} minutes of mobility and an easy zone ${p.zone} session.`,
    `Readiness ${p.readiness}, so today is mobility and easy zone ${p.zone}.`,
  ],
  deload_session: (p) => [
    `${cap(String(p.signal))}, so the next session is lighter: one set less per move and no weight jumps.`,
    `${cap(String(p.signal))}, so the next session is lighter.`,
  ],
  deload_reactive: (p) => [
    `Two fatigue signals this week (${p.signals}), so next week is a deload.`,
    `Two fatigue signals this week, so next week is a deload.`,
  ],
  soreness: (p) => [
    `Your ${p.group} felt sore, so ${p.name} goes from ${p.from} to ${p.to} sets today.`,
    `Sore ${p.group}, so ${p.name} is ${p.to} sets today.`,
  ],
  time_short: (p) => {
    switch (p.change) {
      case 'drop': return [`You have ${p.minutes} minutes, so ${p.name} is out today.`, `Short on time, so ${p.name} is out.`];
      case 'sets': return [`You have ${p.minutes} minutes, so ${p.name} goes from ${p.from} to ${p.to} sets.`, `Short on time, so ${p.name} is ${p.to} sets.`];
      default: return [
        `You have ${p.minutes} minutes, so today keeps ${p.kept} and trims the rest (about ${p.est} min).`,
        `You have ${p.minutes} minutes, so today keeps the essentials (about ${p.est} min).`,
      ];
    }
  },
  sets_up: (p) => [
    `Last week felt easy, so ${p.group} goes from ${p.from} to ${p.to} sets a week.`,
    `Felt easy, so ${p.group} is ${p.to} sets a week.`,
  ],
  under_mv: (p) => [
    `${cap(String(p.group))} stayed under ${p.mv} sets for ${p.weeks} weeks, so it goes from ${p.from} to ${p.to} sets a week.`,
    `${cap(String(p.group))} was too low for ${p.weeks} weeks, so it is ${p.to} sets a week.`,
  ],
  run_up: (p) => [
    `Last week's runs felt right, so this week's running goes from ${p.from} to ${p.to} minutes.`,
    `Runs felt right, so running is ${p.to} minutes this week.`,
  ],
  run_hold: (p) => [
    `Last week's running was ${p.reason}, so this week stays at ${p.to} minutes.`,
    `Running stays at ${p.to} minutes.`,
  ],
};

/** Build an Explanation. Throws on a code with no template here so a typo cannot ship a blank sentence. */
export function explain(code: ReasonCode, params: P): Explanation {
  const t = T[code];
  if (!t) throw new Error(`adapt/explain: no template for ${code}`);
  const options = t(params);
  const text = options.find((s) => s.length <= MAX_EXPLANATION_CHARS) ?? options[options.length - 1]!.slice(0, MAX_EXPLANATION_CHARS - 1) + '.';
  return { code, params, text };
}
