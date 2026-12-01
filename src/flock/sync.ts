// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Sending `repr.run.planned` to runr. Two ways, both from the coach's run hand-off:
 *   startInRunr   the person tapped "Start in runr": build the plan as it stands now and open runr with it
 *   syncRunPlan   whenever the next run day or that week's run days change, and at start: send it quietly when the
 *                 flock-link transport exists; with no transport nothing is sent behind the person's back
 */
import type { KvRepo } from '../data/repo'
import type { CoachM2 } from '../coach/m2'
import type { RunrLink } from './link.types'
import { buildRunPlanned, planFingerprint } from './runPlanned'

export const KV_PLAN_SENT = 'flock.planSent'

interface Deps { coach: Pick<CoachM2, 'runHandoff'>; link: RunrLink; kv: Pick<KvRepo, 'get' | 'set'> }

export type SyncResult = 'sent' | 'unchanged' | 'no-plan' | 'no-transport' | 'not-installed' | 'rejected'

export async function syncRunPlan(deps: Deps, now: number): Promise<SyncResult> {
  if (!deps.link.send) return 'no-transport'
  if (!(await deps.link.installed())) return 'not-installed'
  const h = await deps.coach.runHandoff({ now })
  const ev = h ? buildRunPlanned(h, now) : null
  if (!ev) return 'no-plan'
  const print = planFingerprint(ev)
  if ((await deps.kv.get<string>(KV_PLAN_SENT, '')) === print) return 'unchanged'
  const r = await deps.link.send(ev)
  if (r === 'delivered') { await deps.kv.set(KV_PLAN_SENT, print); return 'sent' }
  return r === 'not_installed' ? 'not-installed' : 'rejected'
}

/** True when runr opened with the plan. A day with no run left (or a plan that fails the contract) opens nothing. */
export async function startInRunr(deps: Pick<Deps, 'coach' | 'link'>, now: number): Promise<boolean> {
  const h = await deps.coach.runHandoff({ now })
  const ev = h ? buildRunPlanned(h, now) : null
  return ev ? deps.link.open(ev) : false
}
