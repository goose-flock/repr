// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The coach ladders: the data layer's variant ladders plus the ones the coach needs (docs/COACH.md section 2): ring
// variants spliced into the push and pull ladders, and new row, hinge, L-sit and jump-rope ladders. Nothing here edits
// src/data; the data layer can adopt these later without changing a key.
//
// Catalog v10 (src/data/catalog/ladders.ts) added rungs of its own: ring row and ring pull-up at the top of the pull
// ladder, ring push-up in the dip ladder, and a jump-rope ladder with the same id as the coach's. The coach keeps its own
// placement for those (one place per rung, so ladderIndex and stepName never see a key twice) and its own rope ladder.
// Rungs v10 added that the pool has no move for (wall walk, ring support hold, negative ring dip, ring muscle-up, hanging
// knee raise, toes to bar) are left out until the pool gets a hand-tagged move for each: every coach rung is a pool move
// (pool.test.ts), and the simulated athletes' ladder positions are calibrated to these exact rungs.
import { LADDERS } from '../data/catalog/ladders'
import type { Ladder } from '../data/catalog/types'

const step = (key: string, name: string) => ({ key, name, catalogId: null })

/** Ladders the coach defines itself; a data-layer ladder with the same id is replaced, not merged. */
const OWN_LADDER_IDS = new Set(['row', 'hinge', 'l-sit', 'jump-rope'])

function withInserted(ladders: Ladder[]): Ladder[] {
  const copy = ladders.filter((l) => !OWN_LADDER_IDS.has(l.id)).map((l) => ({ ...l, steps: [...l.steps] }))
  const drop = (id: string, key: string) => {
    const l = copy.find((x) => x.id === id)!
    l.steps = l.steps.filter((s) => s.key !== key)
  }
  // Rows have their own ladder, so the pull ladder starts at the scapular pull-up. The weighted dip needs a belt the
  // equipment list cannot express, so the dip ladder ends at the ring dip.
  drop('pull-to-muscle-up', 'inverted-row')
  drop('pull-to-muscle-up', 'ring-row')
  drop('dip', 'weighted-dip')
  // v10 places these too; the coach places them below (ring push-up on the push ladder, ring pull-up next to the pull-up).
  drop('dip', 'ring-push-up')
  drop('pull-to-muscle-up', 'ring-pull-up')
  for (const [id, key] of [
    ['push-to-handstand-push', 'wall-walk'], ['dip', 'ring-support-hold'], ['dip', 'negative-ring-dip'],
    ['pull-to-muscle-up', 'ring-muscle-up'], ['plank-hollow', 'hanging-knee-raise'], ['plank-hollow', 'toes-to-bar'],
  ] as const) drop(id, key)
  const ins = (id: string, after: string, key: string, name: string) => {
    const l = copy.find((x) => x.id === id)!
    l.steps.splice(l.steps.findIndex((s) => s.key === after) + 1, 0, step(key, name))
  }
  ins('push-to-handstand-push', 'decline-push-up', 'ring-push-up', 'Ring push-up')
  // The ring pull-up is the bar pull-up on rings, about as hard: it sits just below the bar pull-up, so the two are never a
  // climb that costs reps, and the athlete goes on to chest-to-bar from either.
  ins('pull-to-muscle-up', 'chin-up', 'ring-pull-up', 'Ring pull-up')
  // The kipping muscle-up is a ballistic, high-shoulder-load skill: it is never an automatic rung of a strength ladder.
  drop('pull-to-muscle-up', 'kipping-muscle-up')
  // Between the bodyweight squat and the assisted pistol: a slow squat, and a squat that leans on one leg.
  ins('squat-to-pistol', 'bodyweight-squat', 'tempo-squat', 'Tempo squat')
  ins('squat-to-pistol', 'tempo-squat', 'skater-squat', 'Skater squat')
  return copy
}

/** Every ladder the coach pool refers to, easiest rung first. */
export const COACH_LADDERS: Ladder[] = [
  ...withInserted(LADDERS),
  { id: 'row', name: 'Row', steps: [step('table-row', 'Table row'), step('inverted-row', 'Inverted row'), step('ring-row', 'Ring row'), step('archer-ring-row', 'Archer ring row'), step('tuck-front-lever-row', 'Tuck front lever row')] },
  { id: 'hinge', name: 'Hinge', steps: [step('glute-bridge', 'Glute bridge'), step('single-leg-glute-bridge', 'Single-leg glute bridge'), step('single-leg-rdl', 'Single-leg RDL'), step('slider-leg-curl', 'Slider leg curl'), step('nordic-negative', 'Nordic negative')] },
  { id: 'l-sit', name: 'L-sit', steps: [step('tuck-l-sit', 'Tuck L-sit'), step('l-sit', 'L-sit')] },
  { id: 'jump-rope', name: 'Jump rope', steps: [step('rope-30-30', 'Rope 30/30'), step('rope-continuous', 'Continuous rope'), step('double-unders', 'Double unders')] },
]

/** @deprecated alias kept for tests written before the ladders moved here. */
export const LADDERS_X = COACH_LADDERS
