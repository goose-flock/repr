// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The rest alarm's bookkeeping, apart from the notification library so it can be tested without a phone.
 *
 * Every call runs in turn. Scheduling is two awaits (cancel the old one, then ask the system for the
 * new one, whose id arrives last), so without a queue a cancel or a second schedule landing in that
 * window finds no id and misses the pending notification, which then fires at the old time.
 */
export interface Alarm {
  /** Replace any pending alarm with one at `at` (epoch ms). */
  schedule(at: number, title: string, body: string): Promise<void>
  cancel(): Promise<void>
  /** Create the channel and ask for the notification permission now (Android 13+ asks once), so the prompt never lands mid-rest. */
  warmUp(): Promise<boolean>
}

export interface AlarmBackend {
  /** Channel and permission; true when notifications may be shown. */
  ready(): Promise<boolean>
  /** Schedule one notification and return its id. */
  schedule(at: number, title: string, body: string): Promise<string>
  /** Cancel a pending notification. */
  cancel(id: string): Promise<void>
  /** Take an already delivered notification out of the shade. */
  dismiss(id: string): Promise<void>
}

export function createAlarmCore(backend: AlarmBackend, now: () => number = Date.now): Alarm {
  let id: string | null = null
  let chain: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
    const p = chain.then(f, f)
    chain = p.catch(() => {})
    return p
  }

  const drop = async () => {
    const old = id
    id = null
    if (!old) return
    // pending ones are cancelled; one that already fired is still in the shade, so clear that too
    await backend.cancel(old).catch(() => {})
    await backend.dismiss(old).catch(() => {})
  }

  return {
    cancel: () => inTurn(drop),
    warmUp: () => backend.ready().catch(() => false),
    schedule: (at, title, body) =>
      inTurn(async () => {
        await drop()
        if (at <= now()) return
        if (!(await backend.ready().catch(() => false))) return
        try {
          id = await backend.schedule(at, title, body)
        } catch {
          id = null
        }
      }),
  }
}
