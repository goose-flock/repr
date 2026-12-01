// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Sending `repr.session.finished` to Nibbl, quietly, through `@goose/flock-link`. Nibbl only looks at the last few days, so
 * Repr only sends sessions finished in that window. Each session is sent again only when its facts changed (an edit), which
 * the fingerprint in the event id tells: the local (unsynced) kv map `flock.nibbl.sent` holds `sessionId -> fingerprint` for the sessions in the
 * window and nothing older. When Nibbl is not installed nothing is sent, nothing is stored and nothing is shown.
 */
import type { ExerciseFacts } from './sessionFinished'
import { buildSessionFinished, fingerprintOf } from './sessionFinished'
import type { KvRepo, Repos } from '../data/repo'

export const KV_NIBBL_SENT = 'flock.nibbl.sent'
/** Nibbl ignores a session older than this. */
export const NIBBL_WINDOW_MS = 3 * 86_400_000

export interface NibblLink {
  installed(): Promise<boolean>
  send(eventJson: string): Promise<'delivered' | 'not_installed' | 'rejected'>
}

export interface NibblDeps {
  repos: Pick<Repos, 'sessions' | 'exercises'>
  link: NibblLink
  kv: Pick<KvRepo, 'get' | 'set'>
  /** The phone's offset from UTC in minutes, east positive. Defaults to the device's. */
  tzOffsetMin?: number
}

export interface NibblSyncResult { sent: number; waiting: number }

/** One run at a time: a start, a foreground and a finish may ask together, and two runs would send the same session twice. */
let queue: Promise<unknown> = Promise.resolve()

export function syncSessionsToNibbl(deps: NibblDeps, now: number): Promise<NibblSyncResult> {
  const run = queue.then(() => pass(deps, now), () => pass(deps, now))
  queue = run.catch(() => undefined)
  return run
}

async function pass(deps: NibblDeps, now: number): Promise<NibblSyncResult> {
  if (!(await deps.link.installed())) return { sent: 0, waiting: 0 }
  const tz = deps.tzOffsetMin ?? -new Date(now).getTimezoneOffset()
  const cutoff = now - NIBBL_WINDOW_MS

  // newest first from the repo; send oldest first so Nibbl hears them in order
  const recent = (await deps.repos.sessions.list({ limit: 50 })).filter((s) => s.completedAt != null && s.completedAt >= cutoff).reverse()
  const sentMap = await deps.kv.get<Record<string, string>>(KV_NIBBL_SENT, {})
  const sent: Record<string, string> = {}
  for (const s of recent) if (sentMap[s.id] !== undefined) sent[s.id] = sentMap[s.id]!

  const facts = new Map<string, ExerciseFacts>()
  let delivered = 0
  let waiting = 0
  let stopped = false
  for (const row of recent) {
    const session = await deps.repos.sessions.get(row.id)
    if (!session) continue
    for (const x of session.exercises) {
      if (facts.has(x.exerciseId)) continue
      const ex = await deps.repos.exercises.get(x.exerciseId)
      facts.set(x.exerciseId, { category: ex?.category ?? 'other', measurementType: ex?.measurementType ?? x.measurementType })
    }
    const ev = buildSessionFinished(session, facts, { now, tzOffsetMin: tz })
    if (!ev || sent[session.id] === fingerprintOf(ev)) continue
    if (stopped) { waiting++; continue }
    const r = await deps.link.send(JSON.stringify(ev))
    if (r !== 'delivered') { stopped = true; waiting++; continue }
    sent[session.id] = fingerprintOf(ev)
    delivered++
    await deps.kv.set(KV_NIBBL_SENT, sent)
  }
  // drop what fell out of the window, even when nothing was sent this time
  if (JSON.stringify(sent) !== JSON.stringify(sentMap)) await deps.kv.set(KV_NIBBL_SENT, sent)
  return { sent: delivered, waiting }
}
