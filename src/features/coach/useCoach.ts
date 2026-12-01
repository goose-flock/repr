// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The one coach instance for the app. Every screen gets the coach from here; nobody calls
 * createCoach or createCoachM2 in a screen.
 */
import { useMemo } from 'react'
import { useRepos } from '@/app/_db'
import type { Repos } from '../../data/repo'
import { createCoachM2, type CoachM2 } from '../../coach/m2'
import { DAY_MS, deviceUtcOffset } from '../../coach/engine'

/** Dev tool: shifts the coach clock so week turns can be checked in a day. Stored in kv `coach.devClockOffsetMs`. */
export const KV_DEV_CLOCK = 'coach.devClockOffsetMs'

const coaches = new WeakMap<Repos, CoachM2>()
const clocks = new WeakMap<Repos, { offset: number }>()

function clockOf(repos: Repos): { offset: number } {
  let c = clocks.get(repos)
  if (!c) {
    c = { offset: 0 }
    clocks.set(repos, c)
    const target = c
    // The offset is read once, and only in development builds: a release build ignores a saved offset.
    // A coach call that races the read runs on the real clock, which is what every user has.
    if (__DEV__) void repos.kv.get<number>(KV_DEV_CLOCK, 0).then((v) => { target.offset = Number.isFinite(v) ? v : 0 }, () => {})
  }
  return c
}

/** One coach per repository set, outside React, so the chat's tool loop and the screens share it. */
export function coachFor(repos: Repos): CoachM2 {
  let c = coaches.get(repos)
  if (!c) {
    const clock = clockOf(repos)
    c = createCoachM2(repos, { utcOffsetMin: deviceUtcOffset, now: () => Date.now() + clock.offset })
    coaches.set(repos, c)
  }
  return c
}

export function useCoach(): CoachM2 {
  const repos = useRepos()
  return useMemo(() => coachFor(repos), [repos])
}

/** The coach's "now" (real time plus the dev offset), for screens that must agree with it. */
export function coachNow(repos: Repos): number {
  return Date.now() + clockOf(repos).offset
}

export function devClockOffset(repos: Repos): number {
  return clockOf(repos).offset
}

/** Move the coach clock by whole days (a week = 7). 0 resets it. Dev only. */
export async function shiftDevClock(repos: Repos, days: number): Promise<number> {
  const c = clockOf(repos)
  c.offset = days === 0 ? 0 : c.offset + days * DAY_MS
  if (c.offset === 0) await repos.kv.remove(KV_DEV_CLOCK)
  else await repos.kv.set(KV_DEV_CLOCK, c.offset)
  return c.offset
}
