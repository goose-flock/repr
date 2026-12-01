// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Weekly adaptation: set targets per muscle group, the reactive deload, excluded areas, weekly run time.
// docs/COACH.md 4.1 (MV and cap), 4.5 (next-week column), 4.7 (reactive deload), 4.8 (runs). Pure.
import type { Adaptation, CheckIn, CoachState, MuscleGroup, Program, RunResult } from '../types';
import { groupLandmarks, MUSCLE_GROUPS, underMv } from '../rules/goals';
import { explain } from './explain';
import { assessFatigue, fatigueEventsFrom, mergeSignals, triggerLabel } from './fatigue';
import { DAY_MS, replaceMove } from './move';
import { currentBlock, envOf, makeCtx, type AdaptOpts } from './session';

export interface WeekOpts extends AdaptOpts {
  /** Check-ins of the week that just ended (older ones are ignored). */
  checkIns?: CheckIn[];
  /** Runs reported back by runr; only the last 7 days count. */
  runs?: RunResult[];
}

const WEEK_MS = 7 * DAY_MS;
export const RUN_GROWTH = 0.10;

/** docs/COACH.md `adaptWeek`: runs at week end and returns changes for the coming week. */
export function adaptWeek(program: Program, state: CoachState, opts: WeekOpts = {}): Adaptation[] {
  const env = envOf(opts);
  const allCheckIns = opts.checkIns ?? [];
  const now = opts.now ?? Math.max(0, ...allCheckIns.map((c) => c.at), ...(opts.runs ?? []).map((r) => r.at), ...(state.fatigue?.signals ?? []).map((s) => s.at));
  const week = allCheckIns.filter((c) => now - c.at < WEEK_MS && c.at <= now);
  const out: Adaptation[] = [];

  // reactive deload: two fatigue signals in 7 days pull the deload forward to the coming week
  const signals = mergeSignals(state.fatigue?.signals ?? [], fatigueEventsFrom(week));
  const fatigue = assessFatigue(signals, now, state.fatigue?.reactiveDeloadAt);
  const deloading = fatigue.alreadyDeloading || fatigue.level >= 2;
  if (fatigue.level >= 2 && !fatigue.alreadyDeloading) {
    out.push({ scope: 'next_week', kind: 'deload', range: 'week',
      explanation: explain('deload_reactive', { signals: fatigue.triggers.map(triggerLabel).join(' and ') }) });
  }

  // weekly set targets per muscle group
  const block = currentBlock(program);
  const level = block?.levelAtStart ?? program.assessment.level;
  const emphasis = program.goal.emphasis ?? [];
  const sessionsEasy = week.filter((c) => c.scope === 'session' && c.feel === 'too_easy').length;
  const holdAll = week.filter((c) => c.scope === 'session' && c.feel === 'too_hard').length >= 2;
  const easyGroups = new Set<MuscleGroup>();
  for (const c of week) {
    if (c.scope === 'exercise' && c.feel === 'too_easy' && c.moveId) for (const g of env.move(c.moveId)?.primary ?? []) easyGroups.add(g);
  }
  if (!deloading) {
    for (const g of MUSCLE_GROUPS) {
      const ws = state.weeklySets?.[g];
      if (!ws) continue;
      const lm = groupLandmarks(program.goal.archetype, level, g, emphasis.includes(g));
      if (ws.target >= lm.cap) continue;
      const low = underMv(state.weeklyDoneHistory?.[g] ?? [], lm.mv);
      const easy = !holdAll && ws.done >= ws.target && (sessionsEasy >= 2 || easyGroups.has(g));
      if (low) {
        out.push({ scope: 'next_week', kind: 'sets', target: g, from: ws.target, to: ws.target + 1,
          explanation: explain('under_mv', { group: g, mv: lm.mv, weeks: 2, from: ws.target, to: ws.target + 1 }) });
      } else if (easy) {
        out.push({ scope: 'next_week', kind: 'sets', target: g, from: ws.target, to: ws.target + 1,
          explanation: explain('sets_up', { group: g, from: ws.target, to: ws.target + 1 }) });
      }
    }
  }

  // excluded areas: every slot that loads one is swapped (or dropped) until the exclusion ends
  const ctx = makeCtx(program, state, env, now);
  const swapped = new Set<string>();
  for (const ex of state.exclusions ?? []) {
    if (ex.until !== undefined && ex.until <= now) continue;
    for (const slot of block?.slots ?? []) {
      const info = env.move(slot.moveId);
      if (!info || !info.stresses.includes(ex.area) || swapped.has(slot.moveId)) continue;
      swapped.add(slot.moveId);
      out.push(replaceMove(ctx, slot.moveId, info.name, ex.area, true, 'next_week'));
    }
  }

  // weekly run time (field durationSec carries the week's TOTAL run seconds): +10% after a clean week, else hold
  const runs = (opts.runs ?? []).filter((r) => now - r.at < WEEK_MS && r.at <= now);
  const target = state.run?.weeklyMinTarget ?? 0;
  if (!deloading && target > 0 && runs.length) {
    const clean = runs.every((r) => r.feel !== 'too_hard' && r.feel !== 'pain');
    if (clean && state.run.lastWeekMin >= target * 0.9) {
      const to = Math.max(target + 1, Math.floor(target * (1 + RUN_GROWTH)));
      out.push({ scope: 'next_week', kind: 'run', field: 'durationSec', from: target * 60, to: to * 60,
        explanation: explain('run_up', { from: target, to }) });
    }
  }
  return out;
}
