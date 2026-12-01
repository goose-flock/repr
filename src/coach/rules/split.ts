// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Session structures: strength/run split from days per week, day templates, and weekday layout that keeps
// quality and long runs away from heavy lower-body days. docs/COACH.md sections 4.2 and 4.8.
import type { Archetype, Level, Pattern, Role } from '../types';

export type RunKind = 'easy' | 'long' | 'tempo' | 'intervals' | 'recovery' | 'run_walk';
export type RunSlotKind = 'easy' | 'quality' | 'long';

export interface Split { strengthDays: number; runDays: number }

const HYBRID: Record<number, Split> = {
  2: { strengthDays: 1, runDays: 1 }, 3: { strengthDays: 2, runDays: 1 }, 4: { strengthDays: 2, runDays: 2 },
  5: { strengthDays: 3, runDays: 2 }, 6: { strengthDays: 4, runDays: 2 },
};
const ENDURANCE: Record<number, Split> = {
  2: { strengthDays: 1, runDays: 1 }, 3: { strengthDays: 1, runDays: 2 }, 4: { strengthDays: 1, runDays: 3 },
  5: { strengthDays: 2, runDays: 3 }, 6: { strengthDays: 2, runDays: 4 },
};

export function splitFor(archetype: Archetype, daysPerWeek: number): Split {
  const n = Math.min(6, Math.max(2, Math.round(daysPerWeek)));
  if (archetype === 'hybrid') return HYBRID[n]!;
  if (archetype === 'endurance') return ENDURANCE[n]!;
  if (archetype === 'general' && n >= 4) return { strengthDays: n - 1, runDays: 1 };
  return { strengthDays: n, runDays: 0 };
}

/** Run kinds for the week. Hybrid at 5+ days has two run days: the quality run and a long run (which carries the easy volume). */
export function runMix(archetype: Archetype, runDays: number, daysPerWeek: number): RunSlotKind[] {
  if (runDays <= 0) return [];
  if (archetype === 'hybrid') {
    if (runDays === 1) return ['easy'];
    if (runDays === 2) return daysPerWeek >= 5 ? ['quality', 'long'] : ['easy', 'quality'];
    return ['easy', 'quality', 'long', ...Array<RunSlotKind>(runDays - 3).fill('easy')];
  }
  if (archetype === 'endurance') {
    if (runDays === 1) return ['easy'];
    if (runDays === 2) return ['easy', 'long'];
    const kinds: RunSlotKind[] = [...Array<RunSlotKind>(runDays - 2).fill('easy'), 'quality', 'long'];
    return kinds.sort((x, y) => rank(x) - rank(y));
  }
  return Array<RunSlotKind>(runDays).fill('easy');
}
const rank = (k: RunSlotKind) => (k === 'easy' ? 0 : k === 'quality' ? 1 : 2);

// --- Day templates -----------------------------------------------------------------------------------------------

export interface TemplateEntry { pattern: Pattern; role: Role }
export interface DayTemplate { name: string; entries: TemplateEntry[]; lowerBodyLoad: 'none' | 'light' | 'heavy' }

const m = (pattern: Pattern): TemplateEntry => ({ pattern, role: 'main' });
const a = (pattern: Pattern): TemplateEntry => ({ pattern, role: 'accessory' });

function tpl(name: string, entries: TemplateEntry[]): DayTemplate {
  const lowerPats: Pattern[] = ['squat', 'hinge', 'lunge'];
  const lowerMain = entries.some((e) => e.role === 'main' && lowerPats.includes(e.pattern));
  const lowerAny = entries.some((e) => lowerPats.includes(e.pattern));
  return { name, entries, lowerBodyLoad: lowerMain ? 'heavy' : lowerAny ? 'light' : 'none' };
}

/** Order inside a template is the order of work: mains before accessories. Time fitting trims from the end. */
export const TEMPLATES: Record<string, DayTemplate> = {
  full_a: tpl('full_a', [m('squat'), m('h_push'), m('v_pull'), a('hinge'), a('h_pull'), a('v_push'), a('core')]),
  full_b: tpl('full_b', [m('hinge'), m('v_push'), m('h_pull'), a('lunge'), a('v_pull'), a('h_push'), a('core')]),
  upper_a: tpl('upper_a', [m('h_push'), m('v_pull'), a('v_push'), a('h_pull'), a('core')]),
  lower_a: tpl('lower_a', [m('squat'), a('hinge'), a('lunge'), a('core')]),
  upper_b: tpl('upper_b', [m('v_push'), m('h_pull'), a('h_push'), a('v_pull'), a('core')]),
  lower_b: tpl('lower_b', [m('hinge'), a('squat'), a('lunge'), a('core')]),
  push_a: tpl('push_a', [m('h_push'), m('v_push'), a('h_push'), a('v_push')]),
  pull_a: tpl('pull_a', [m('v_pull'), m('h_pull'), a('h_pull'), a('v_pull'), a('core')]),
  legs_a: tpl('legs_a', [m('squat'), m('hinge'), a('lunge'), a('core')]),
  push_b: tpl('push_b', [m('v_push'), m('h_push'), a('v_push'), a('h_push')]),
  pull_b: tpl('pull_b', [m('h_pull'), m('v_pull'), a('v_pull'), a('h_pull'), a('core')]),
  legs_b: tpl('legs_b', [m('hinge'), m('lunge'), a('squat'), a('core')]),
};

const FIVE_DAY = ['upper_a', 'lower_a', 'push_a', 'pull_a', 'legs_a'];
const SIX_DAY = ['push_a', 'pull_a', 'legs_a', 'push_b', 'pull_b', 'legs_b'];

/**
 * Template names for the strength days of a week, in order. 1-3 days = full body A/B alternating (and flipping each
 * week so 1 or 3 days still balance), 4 = upper/lower x2, 5 = upper/lower/push/pull/legs, 6 = push/pull/legs x2.
 */
export function strengthTemplates(strengthDays: number, weekIndex = 0): string[] {
  const flip = weekIndex % 2 === 1;
  const ab = (n: number) => Array.from({ length: n }, (_, i) => ((i % 2 === 0) !== flip ? 'full_a' : 'full_b'));
  if (strengthDays <= 0) return [];
  if (strengthDays <= 3) return ab(strengthDays);
  if (strengthDays === 4) return ['upper_a', 'lower_a', 'upper_b', 'lower_b'];
  if (strengthDays === 5) return [...FIVE_DAY];
  return [...SIX_DAY];
}

/** Add the entries a goal needs around a template: warm-up first, a skill slot after it, rope work for calisthenics. */
export function structureFor(
  templateName: string,
  opts: { archetype: Archetype; skillPattern?: Pattern; conditioning?: boolean },
): TemplateEntry[] {
  const base = TEMPLATES[templateName];
  if (!base) throw new Error(`unknown template ${templateName}`);
  const out: TemplateEntry[] = [{ pattern: 'mobility', role: 'warmup' }];
  if (opts.skillPattern && base.entries.some((e) => e.pattern === opts.skillPattern)) {
    out.push({ pattern: opts.skillPattern, role: 'skill' });
    // the skill pattern's main slot stays, so the skill is practised fresh and the pattern is still trained for strength
  }
  out.push(...base.entries);
  const wantConditioning = opts.conditioning ?? opts.archetype === 'calisthenics';
  if (wantConditioning) out.push({ pattern: 'conditioning', role: 'conditioning' });
  return out;
}

// --- Weekday layout and run placement ----------------------------------------------------------------------------

export interface LayoutDay {
  weekday: number;                        // 0 = Monday
  type: 'strength' | 'run' | 'rest';
  template?: string;
  run?: RunKind;
  runSlot?: RunSlotKind;
  lowerBodyLoad: 'none' | 'light' | 'heavy';
}
export interface Downgrade { weekday: number; from: RunKind; to: RunKind }
export interface Layout { days: LayoutDay[]; downgraded: Downgrade[] }

const mod7 = (n: number) => ((n % 7) + 7) % 7;

/** Pick `n` training weekdays: honour preferred days first, then spread evenly; beginners avoid 4+ in a row when possible. */
export function trainingWeekdays(n: number, preferred: number[] = [], level: Level = 'intermediate'): number[] {
  const pref = [...new Set(preferred.filter((d) => d >= 0 && d <= 6))].sort((x, y) => x - y);
  const all = [0, 1, 2, 3, 4, 5, 6];
  const combos: number[][] = [];
  const rec = (start: number, cur: number[]) => {
    if (cur.length === n) { combos.push([...cur]); return; }
    for (let i = start; i < 7; i++) { cur.push(all[i]!); rec(i + 1, cur); cur.pop(); }
  };
  rec(0, []);
  const pool = pref.length >= n
    ? combos.filter((c) => c.every((d) => pref.includes(d)))        // choose n of the preferred days
    : combos.filter((c) => pref.every((d) => c.includes(d)));       // keep all preferred days, fill the rest
  const use = pool.length > 0 ? pool : combos;
  let best: number[] = use[0]!;
  let bestScore = Infinity;
  for (const c of use) {
    const s = spreadScore(c, level);
    if (s < bestScore - 1e-9) { bestScore = s; best = c; }
  }
  return best;
}

function maxRun(days: number[]): number {
  const set = new Set(days);
  if (set.size === 7) return 7;
  let best = 0;
  for (let start = 0; start < 7; start++) {
    if (!set.has(start) || set.has(mod7(start - 1))) continue;       // only count from the start of a streak
    let len = 0;
    while (set.has(mod7(start + len))) len++;
    best = Math.max(best, len);
  }
  return best;
}

function spreadScore(days: number[], level: Level): number {
  const sorted = [...days].sort((x, y) => x - y);
  let sq = 0;
  for (let i = 0; i < sorted.length; i++) {
    const gap = mod7(sorted[(i + 1) % sorted.length]! - sorted[i]!) || 7;
    sq += gap * gap;
  }
  const streak = maxRun(days);
  const penalty = level === 'beginner' && streak > 3 ? 1000 * (streak - 3) : 0;
  return sq + penalty;
}

/** A quality or long run must not be the day before, the day of, or the day after a heavy lower-body day. */
export function runPlacementOk(weekday: number, heavyLowerDays: number[]): boolean {
  const heavy = new Set(heavyLowerDays.map(mod7));
  return ![mod7(weekday - 1), mod7(weekday), mod7(weekday + 1)].some((d) => heavy.has(d));
}

function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs.slice()];
  const out: T[][] = [];
  const seen = new Set<string>();
  xs.forEach((x, i) => {
    const key = JSON.stringify(x);
    if (seen.has(key)) return;
    seen.add(key);
    for (const rest of permutations([...xs.slice(0, i), ...xs.slice(i + 1)])) out.push([x, ...rest]);
  });
  return out;
}

function combinations<T>(xs: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (xs.length < k) return [];
  const [h, ...t] = xs;
  return [...combinations(t, k - 1).map((c) => [h!, ...c]), ...combinations(t, k)];
}

function resolveRun(slot: RunSlotKind, qualityKind: 'tempo' | 'intervals'): RunKind {
  return slot === 'quality' ? qualityKind : slot;
}

/**
 * Lay out a week. Chooses which training days are runs and which run goes where so that no quality or long run touches
 * a heavy lower-body day; if no arrangement works, the offending quality/long runs become easy runs (reported in
 * `downgraded`). Hard runs also avoid each other's neighbouring days when there is a choice. Deterministic.
 */
export function layoutWeek(input: {
  archetype: Archetype; level: Level; daysPerWeek: number; preferredDays?: number[];
  weekIndex?: number; qualityKind?: 'tempo' | 'intervals';
}): Layout {
  const { archetype, level, daysPerWeek, weekIndex = 0, qualityKind = 'tempo' } = input;
  const split = splitFor(archetype, daysPerWeek);
  const trainDays = trainingWeekdays(split.strengthDays + split.runDays, input.preferredDays, level);
  const templates = strengthTemplates(split.strengthDays, weekIndex);
  const mix = runMix(archetype, split.runDays, daysPerWeek);

  type Option = { runDays: number[]; kinds: RunSlotKind[]; violations: number; hardAdjacent: number; lateLong: number };
  let best: Option | undefined;
  for (const runDays of combinations(trainDays, split.runDays)) {
    const strengthDays = trainDays.filter((d) => !runDays.includes(d));
    const heavy = strengthDays.filter((_, i) => TEMPLATES[templates[i]!]!.lowerBodyLoad === 'heavy');
    for (const kinds of permutations(mix)) {
      let violations = 0;
      kinds.forEach((k, i) => { if (k !== 'easy' && !runPlacementOk(runDays[i]!, heavy)) violations++; });
      let hardAdjacent = 0;
      const hardDays = runDays.filter((_, i) => kinds[i] !== 'easy');
      for (const d of hardDays) if (hardDays.includes(mod7(d + 1))) hardAdjacent++;
      const longIdx = kinds.indexOf('long');
      const lateLong = longIdx >= 0 ? 7 - runDays[longIdx]! : 0;          // prefer the long run late in the week
      const o: Option = { runDays, kinds, violations, hardAdjacent, lateLong };
      if (!best || cmp(o, best) < 0) best = o;
    }
  }
  const chosen: Option = best ?? { runDays: [], kinds: [], violations: 0, hardAdjacent: 0, lateLong: 0 };

  const days: LayoutDay[] = Array.from({ length: 7 }, (_, weekday) => ({ weekday, type: 'rest' as const, lowerBodyLoad: 'none' as const }));
  const downgraded: Downgrade[] = [];
  let si = 0;
  for (const d of trainDays) {
    const ri = chosen.runDays.indexOf(d);
    if (ri >= 0) {
      const slot = chosen.kinds[ri]!;
      let run = resolveRun(slot, qualityKind);
      const heavy = trainDays.filter((x) => !chosen.runDays.includes(x))
        .filter((_, i) => TEMPLATES[templates[i]!]!.lowerBodyLoad === 'heavy');
      if (slot !== 'easy' && !runPlacementOk(d, heavy)) { downgraded.push({ weekday: d, from: run, to: 'easy' }); run = 'easy'; }
      days[d] = { weekday: d, type: 'run', run, runSlot: slot, lowerBodyLoad: 'none' };
    } else {
      const t = TEMPLATES[templates[si++]!]!;
      days[d] = { weekday: d, type: 'strength', template: t.name, lowerBodyLoad: t.lowerBodyLoad };
    }
  }
  return { days, downgraded };
}

function cmp(x: { violations: number; hardAdjacent: number; lateLong: number }, y: typeof x): number {
  return x.violations - y.violations || x.hardAdjacent - y.hardAdjacent || x.lateLong - y.lateLong;
}
