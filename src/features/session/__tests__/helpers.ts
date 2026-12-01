// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { setup } from '../../../data/__tests__/helpers'
import type { Session } from '../../../data/repo/session'
import { buildPlan, currentSlot, initialUi, step, type Command, type Effect, type Plan, type StepContext, type UiState } from '../machine'

export { setup }

export const settings = { defaultRestSec: 90, restTimerNotification: true }

export type World = Awaited<ReturnType<typeof setup>>

/** Run a command, then apply its repo effects, as the hook does. Returns the effects too. */
export async function drive(
  w: World,
  sessionId: string,
  ui: UiState,
  cmd: Command,
  o: { workout?: Parameters<typeof buildPlan>[1]['workout']; set?: Partial<typeof settings> } = {},
): Promise<{ ui: UiState; effects: Effect[]; session: Session; plan: Plan }> {
  const s0 = (await w.repos.sessions.get(sessionId))!
  const ctx: StepContext = {
    plan: buildPlan(s0, { workout: o.workout, defaultRestSec: 90, order: ui.order }),
    settings: { ...settings, ...o.set },
  }
  const r = step(ctx, ui, cmd)
  for (const e of r.effects) {
    if (e.type === 'completeSet') await w.repos.sessions.completeSet(e.setId, e.patch)
    if (e.type === 'uncompleteSet') await w.repos.sessions.uncompleteSet(e.setId)
    if (e.type === 'updateSet') await w.repos.sessions.updateSet(e.setId, e.patch)
  }
  const session = (await w.repos.sessions.get(sessionId))!
  const plan = buildPlan(session, { workout: o.workout, defaultRestSec: 90, order: r.ui.order })
  return { ui: r.ui, effects: r.effects, session, plan }
}

export { currentSlot, initialUi }
