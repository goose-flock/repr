// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Adapting a planned session to how the user is today: readiness, soreness, minutes available.
// docs/COACH.md 4.5 (rows readiness / soreness / time) and 4.6 (time fitting). Pure.
import type { Adaptation, CheckIn, CoachState, Explanation, MuscleGroup, PlannedExercise, SessionPlan } from '../types';
import type { AdaptEnv, MoveInfo } from './env';
import { explain } from './explain';
import { estimateSessionMinutes } from './time';
import { infoOf } from './move';
import { envOf, type AdaptOpts } from './session';

export interface TodayResult {
  plan: SessionPlan;
  adaptations: Adaptation[];
  /** One sentence for the whole changed day (program_day.rationale). Absent when nothing changed. */
  explanation?: Explanation;
  /** Readiness 1: the engine should offer 20 min mobility + easy zone 2 instead of this plan (plan is untouched). */
  recovery?: boolean;
  /** Under 15 minutes the engine builds a 15-minute circuit of the day's patterns; the plan is cut as far as it goes. */
  needsCircuit?: boolean;
  /** False when even the essentials do not fit the minutes (only possible for very short budgets). */
  fits: boolean;
}

const clone = (items: PlannedExercise[]): PlannedExercise[] => items.map((e) => ({ ...e }));
const withEst = (plan: SessionPlan, items: PlannedExercise[]): SessionPlan => ({ ...plan, items, estMin: estimateSessionMinutes({ items }) });

/** What "reduce the session" means: one set less per item (min 1), reps in reserve +1, and no load above last time's. */
export function applySessionDeload(plan: SessionPlan, state?: Pick<CoachState, 'moves'>): SessionPlan {
  const items = plan.items.map((e): PlannedExercise => {
    if (e.role === 'warmup') return { ...e };
    const last = state?.moves?.[e.moveId]?.lastLoadKg;
    const loadKg = typeof e.loadKg === 'number' && last !== undefined && e.loadKg > last ? last : e.loadKg;
    return { ...e, sets: Math.max(1, e.sets - 1), rir: e.rir + 1, reduced: true, ...(loadKg !== undefined ? { loadKg } : {}) };
  });
  return withEst(plan, items);
}

// ---- time fitting ----------------------------------------------------------------------------------------------------

export interface FitResult { plan: SessionPlan; adaptations: Adaptation[]; fits: boolean; needsCircuit: boolean; summary?: Explanation }

const compatible = (a: MoveInfo, b: MoveInfo): boolean =>
  a.pattern !== b.pattern && !a.primary.some((g) => b.primary.includes(g)) && !a.stresses.some((s) => b.stresses.includes(s));

/**
 * Cut order (4.6): conditioning, the last accessory, accessory sets down to 2, pair accessories into supersets,
 * main sets down to 3. Skill work and the first main lift are never dropped. If that is still too long the
 * remaining accessories go, then extra mains, then the first main loses sets; `fits` says whether it worked.
 */
export function fitToTime(plan: SessionPlan, minutes: number, opts: AdaptOpts = {}): FitResult {
  const env = envOf(opts);
  const items = clone(plan.items);
  const original = plan.items.map((e) => ({ moveId: e.moveId, sets: e.sets, name: infoOf(env, e).name }));
  const alive = new Set(items.map((_, i) => i));
  const est = () => estimateSessionMinutes({ items: items.filter((_, i) => alive.has(i)) });
  const over = () => est() > minutes;
  const idxs = (role: PlannedExercise['role']) => items.map((e, i) => (alive.has(i) && e.role === role ? i : -1)).filter((i) => i >= 0);
  const drop = (i: number) => { alive.delete(i); };
  const mains = () => idxs('main');
  const firstMain = mains()[0];

  for (const i of idxs('conditioning').reverse()) { if (!over()) break; drop(i); }
  if (over()) { const acc = idxs('accessory'); if (acc.length) drop(acc[acc.length - 1]!); }
  const trimSets = (list: () => number[], floor: number, skip?: number) => {
    let changed = true;
    while (over() && changed) {
      changed = false;
      for (const i of list().reverse()) {
        if (!over()) break;
        if (items[i]!.sets > floor && i !== skip) { items[i]!.sets -= 1; changed = true; }
      }
    }
  };
  trimSets(() => idxs('accessory'), 2);
  if (over()) {
    const acc = idxs('accessory').filter((i) => !items[i]!.group);
    let n = 0;
    for (let k = 0; k + 1 < acc.length && over(); k += 2) {
      const a = items[acc[k]!]!, b = items[acc[k + 1]!]!;
      if (compatible(infoOf(env, a), infoOf(env, b))) { a.group = b.group = `ss${++n}`; }
    }
  }
  trimSets(mains, 3);
  // beyond the spec'd order, only so a very short budget still gets a session that fits
  for (const i of idxs('accessory').reverse()) { if (!over()) break; drop(i); }
  trimSets(() => mains().filter((i) => i !== firstMain), 2);
  for (const i of mains().reverse()) { if (!over()) break; if (i !== firstMain) drop(i); }
  trimSets(() => (firstMain !== undefined ? [firstMain] : []), 2);
  trimSets(() => idxs('skill'), 2);

  const kept = items.filter((_, i) => alive.has(i));
  const fits = !over();
  const out: SessionPlan = { ...plan, budgetMin: Math.min(plan.budgetMin, minutes), estMin: estimateSessionMinutes({ items: kept }), items: kept };
  const adaptations: Adaptation[] = [];
  original.forEach((o, i) => {
    if (!alive.has(i)) {
      adaptations.push({ scope: 'today', kind: 'drop', moveId: o.moveId,
        explanation: explain('time_short', { change: 'drop', minutes, name: o.name }) });
    } else if (items[i]!.sets !== o.sets) {
      adaptations.push({ scope: 'today', kind: 'sets', target: o.moveId, from: o.sets, to: items[i]!.sets,
        explanation: explain('time_short', { change: 'sets', minutes, name: o.name, from: o.sets, to: items[i]!.sets }) });
    }
  });
  const changed = adaptations.length > 0 || kept.some((e) => e.group && !plan.items.find((x) => x.moveId === e.moveId)?.group);
  const essentials = kept.filter((e) => e.role === 'skill' || e.role === 'main').slice(0, 2).map((e) => infoOf(env, e).name);
  const summary = changed
    ? explain('time_short', { change: 'summary', minutes, kept: essentials.length ? essentials.join(' and ') : 'the essentials', est: out.estMin })
    : undefined;
  return { plan: out, adaptations, fits, needsCircuit: minutes < 15, summary };
}

// ---- today ----------------------------------------------------------------------------------------------------------

/**
 * Apply a `before` check-in (readiness, soreness, minutes) to the session planned for today. Order: readiness,
 * soreness, then time, so a short, tired day still ends within the minutes.
 */
export function adaptToday(
  plan: SessionPlan, before: CheckIn | undefined, state: Pick<CoachState, 'moves'>, opts: AdaptOpts = {},
): TodayResult {
  const env: AdaptEnv = envOf(opts);
  if (!before) return { plan, adaptations: [], fits: true };
  let cur = plan;
  const adaptations: Adaptation[] = [];
  const lead: Explanation[] = [];

  if (before.readiness === 1) {
    const e = explain('readiness_very_low', { readiness: 1, minutes: 20, zone: 2 });
    return { plan, adaptations: [{ scope: 'today', kind: 'deload', range: 'session', explanation: e }], explanation: e, recovery: true, fits: true };
  }
  if (before.readiness === 2) {
    cur = applySessionDeload(cur, state);
    const e = explain('readiness_low', { readiness: 2 });
    adaptations.push({ scope: 'today', kind: 'deload', range: 'session', explanation: e });
    lead.push(e);
  }

  const sore = new Set<MuscleGroup>(before.soreness);
  if (sore.size) {
    const items = clone(cur.items);
    const soreAdapt: Adaptation[] = [];
    items.forEach((e, i) => {
      if (e.role === 'warmup' || e.sets < 2) return;
      const info = infoOf(env, e);
      const group = info.primary.find((g) => sore.has(g));
      if (!group) return;
      const to = Math.max(1, e.sets - Math.max(1, Math.round(e.sets / 3)));
      soreAdapt.push({ scope: 'today', kind: 'sets', target: e.moveId, from: e.sets, to,
        explanation: explain('soreness', { group, name: info.name, from: e.sets, to }) });
      items[i] = { ...e, sets: to };
    });
    if (soreAdapt.length) {
      cur = withEst(cur, items);
      adaptations.push(...soreAdapt);
      lead.push(soreAdapt[0]!.explanation);
    }
  }

  let fits = true, needsCircuit = false;
  let summary: Explanation | undefined;
  const minutes = before.timeAvailableMin;
  if (minutes !== undefined && estimateSessionMinutes(cur) > minutes) {
    const r = fitToTime(cur, minutes, opts);
    cur = r.plan; fits = r.fits; needsCircuit = r.needsCircuit;
    // time-fit changes replace sets changes on the same move rather than stacking two sentences for it
    const timeMoves = new Set(r.adaptations.map((a) => (a.kind === 'drop' ? a.moveId : a.kind === 'sets' ? a.target : '')));
    const keep = adaptations.filter((a) => !(a.kind === 'sets' && timeMoves.has(a.target)));
    adaptations.length = 0;
    adaptations.push(...keep, ...r.adaptations);
    summary = r.summary;
  }
  if (!adaptations.length) return { plan: cur, adaptations, fits, needsCircuit };
  return { plan: cur, adaptations, explanation: summary ?? lead[0] ?? adaptations[0]!.explanation, fits, needsCircuit };
}
