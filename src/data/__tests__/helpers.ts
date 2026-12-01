// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { openMemoryDb } from '../testDb'
import { createRepos } from '../repo'

export async function setup(start = 1_700_000_000_000) {
  const db = await openMemoryDb()
  let t = start
  const now = () => (t += 1000)
  const repos = createRepos(db, { now })
  const DAY = 86_400_000
  return { db, repos, now, DAY, t0: start }
}

/** Log a finished session of one exercise in one go. */
export async function logDone(
  r: Awaited<ReturnType<typeof setup>>,
  exerciseId: string,
  sets: Record<string, number>[],
  startedAt: number,
) {
  const s = await r.repos.sessions.start({ name: 'T', startedAt })
  const sx = await r.repos.sessions.addExercise(s.id, exerciseId, { sets: 0 })
  for (const v of sets) {
    const id = await r.repos.sessions.addSet(sx)
    await r.repos.sessions.completeSet(id, v)
  }
  return r.repos.sessions.finish(s.id, { completedAt: startedAt + 3_600_000 })
}
