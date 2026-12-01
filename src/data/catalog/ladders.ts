// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Ladder, LadderStep } from './types';

const s = (key: string, name: string, catalogId: string | null, note?: string): LadderStep => ({ key, name, catalogId, note });

/**
 * Variant ladders, easiest step first. Every step resolves to a catalog entry (exercises.v10+): server entries by
 * their id, the rest as built-in entries `step:<key>` (source "builtin", added by scripts/catalog/clean.ts).
 * An exercise belongs to one ladder only: seeding stores a single ladder_id per exercise.
 */
export const LADDERS: Ladder[] = [
  {
    id: 'push-to-handstand-push',
    name: 'Push-up to handstand push-up',
    steps: [
      s('wall-push-up', 'Wall push-up', 'step:wall-push-up', 'Standing, hands on a wall'),
      s('incline-push-up', 'Incline push-up', 'incline-push-up'),
      s('knee-push-up', 'Knee push-up', 'step:knee-push-up'),
      s('push-up', 'Push-up', 'pushups', 'Chest to floor, body straight'),
      s('decline-push-up', 'Decline push-up', 'decline-push-up', 'Feet elevated'),
      s('pike-push-up', 'Pike push-up', 'step:pike-push-up', 'Hips high, head toward the floor between hands'),
      s('elevated-pike-push-up', 'Elevated pike push-up', 'step:elevated-pike-push-up', 'Feet on a box'),
      s('wall-walk', 'Wall walk', 'step:wall-walk', 'Walk the feet up the wall from a push-up position'),
      s('wall-handstand-hold', 'Wall handstand hold', 'step:wall-handstand-hold', 'Chest to the wall, time the hold'),
      s('negative-hspu', 'Negative handstand push-up', 'step:negative-hspu', 'Lower slowly against the wall'),
      s('handstand-push-up', 'Handstand push-up', 'handstand-push-ups'),
    ],
  },
  {
    id: 'pull-to-muscle-up',
    name: 'Pull-up to muscle-up',
    steps: [
      s('scapular-pull-up', 'Scapular pull-up', 'scapular-pull-up'),
      s('inverted-row', 'Inverted row', 'inverted-row'),
      s('ring-row', 'Ring row', 'step:ring-row', 'Feet lower or higher to scale'),
      s('band-assisted-pull-up', 'Band-assisted pull-up', 'band-assisted-pull-up'),
      s('negative-pull-up', 'Negative pull-up', 'step:negative-pull-up', 'Jump up, lower over 5 seconds'),
      s('chin-up', 'Chin-up', 'chin-up'),
      s('pull-up', 'Pull-up', 'pullups'),
      s('chest-to-bar-pull-up', 'Chest-to-bar pull-up', 'step:chest-to-bar-pull-up'),
      s('ring-pull-up', 'Ring pull-up', 'step:ring-pull-up', 'Rings hang from straps, hands turn out at the top'),
      s('kipping-muscle-up', 'Kipping muscle-up', 'kipping-muscle-up'),
      s('muscle-up', 'Muscle-up', 'muscle-up'),
      s('ring-muscle-up', 'Ring muscle-up', 'step:ring-muscle-up'),
    ],
  },
  {
    id: 'dip',
    name: 'Dip family',
    steps: [
      s('bench-dip', 'Bench dip', 'bench-dips'),
      s('machine-dip', 'Machine dip', 'machine-dips'),
      s('negative-dip', 'Negative bar dip', 'step:negative-dip'),
      s('bar-dip', 'Parallel bar dip', 'dips-triceps-focus'),
      s('bar-dip-chest', 'Chest-focus bar dip', 'dips-chest-focus', 'Lean forward'),
      s('ring-support-hold', 'Ring support hold', 'step:ring-support-hold', 'Arms locked, rings turned out, time the hold'),
      s('ring-push-up', 'Ring push-up', 'step:ring-push-up'),
      s('negative-ring-dip', 'Negative ring dip', 'step:negative-ring-dip', 'Lower slowly, press back up with the legs'),
      s('ring-dip', 'Ring dip', 'ring-dips'),
      s('weighted-dip', 'Weighted dip', 'step:weighted-dip'),
    ],
  },
  {
    id: 'squat-to-pistol',
    name: 'Squat to pistol',
    steps: [
      s('sit-squat', 'Sit squat', 'sit-squats', 'Squat to a chair'),
      s('bodyweight-squat', 'Bodyweight squat', 'bodyweight-squat'),
      s('goblet-squat', 'Goblet squat', 'goblet-squat'),
      s('split-squat', 'Split squat', 'split-squats'),
      s('bulgarian-split-squat', 'Bulgarian split squat', 'step:bulgarian-split-squat', 'Rear foot elevated'),
      s('assisted-pistol', 'Assisted pistol squat', 'step:assisted-pistol', 'Hold a post or rings'),
      s('box-pistol', 'Box pistol squat', 'step:box-pistol', 'Sit back onto a box on one leg'),
      s('pistol-squat', 'Pistol squat', 'step:pistol-squat', 'Single-leg full-depth squat, bodyweight'),
    ],
  },
  {
    id: 'plank-hollow',
    name: 'Plank and hollow',
    steps: [
      s('dead-bug', 'Dead bug', 'dead-bug'),
      s('plank', 'Plank', 'plank'),
      s('side-plank', 'Side plank', 'side-bridge'),
      s('hollow-hold-tucked', 'Tucked hollow hold', 'step:hollow-hold-tucked'),
      s('hollow-hold', 'Hollow body hold', 'step:hollow-hold', 'Lower back pressed down, legs low'),
      s('hollow-rock', 'Hollow rock', 'step:hollow-rock'),
      s('hanging-knee-raise', 'Hanging knee raise', 'hanging-knee-raise'),
      s('hanging-leg-raise', 'Hanging leg raise', 'hanging-leg-raise'),
      s('toes-to-bar', 'Toes to bar', 'step:toes-to-bar', 'Feet all the way to the bar'),
    ],
  },
  {
    id: 'jump-rope',
    name: 'Jump rope',
    steps: [
      s('jump-rope-bounce', 'Basic bounce', 'rope-jumping', 'Two feet, small hops, time-based'),
      s('jump-rope-alternate-foot', 'Alternate-foot skip', 'step:jump-rope-alternate-foot'),
      s('jump-rope-high-knees', 'High-knee rope run', 'step:jump-rope-high-knees'),
      s('jump-rope-single-leg', 'Single-leg hop', 'step:jump-rope-single-leg'),
      s('double-under', 'Double under', 'step:double-under', 'Rope passes twice per jump, count reps'),
    ],
  },
];

const byId = new Map(LADDERS.map((l) => [l.id, l]));

export function getLadder(id: string): Ladder | undefined {
  return byId.get(id);
}

/** Ladders containing a catalog exercise id or a step key, with the step's position. */
export function findLadders(idOrKey: string): { ladder: Ladder; index: number }[] {
  const out: { ladder: Ladder; index: number }[] = [];
  for (const ladder of LADDERS) {
    const index = ladder.steps.findIndex((st) => st.key === idOrKey || st.catalogId === idOrKey);
    if (index >= 0) out.push({ ladder, index });
  }
  return out;
}

/** The next harder / easier step, or null at the ends. */
export function neighbours(ladderId: string, stepKey: string): { easier: LadderStep | null; harder: LadderStep | null } | null {
  const l = byId.get(ladderId);
  const i = l?.steps.findIndex((st) => st.key === stepKey) ?? -1;
  if (!l || i < 0) return null;
  return { easier: l.steps[i - 1] ?? null, harder: l.steps[i + 1] ?? null };
}
