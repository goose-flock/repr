// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { createAlarmCore, type AlarmBackend } from '../alarmCore'

/** A backend whose schedule call takes a while to answer, like the native one. */
function fake() {
  const live = new Set<string>()
  const delivered = new Set<string>()
  let n = 0
  const backend: AlarmBackend = {
    ready: async () => true,
    schedule: async () => {
      const id = `n${++n}`
      await new Promise((r) => setTimeout(r, 5))
      live.add(id)
      return id
    },
    cancel: async (id) => void live.delete(id),
    dismiss: async (id) => void delivered.delete(id),
  }
  return { backend, live, delivered }
}

describe('rest alarm', () => {
  it('two quick schedules leave exactly one pending (+30 s tapped twice)', async () => {
    const f = fake()
    const a = createAlarmCore(f.backend, () => 0)
    void a.schedule(1000, 'Rest over', 'x')
    void a.schedule(2000, 'Rest over', 'x')
    await a.schedule(3000, 'Rest over', 'x')
    expect(f.live.size).toBe(1)
  })

  it('a cancel right after a schedule catches it', async () => {
    const f = fake()
    const a = createAlarmCore(f.backend, () => 0)
    void a.schedule(1000, 'Rest over', 'x')
    await a.cancel()
    expect(f.live.size).toBe(0)
  })

  it('cancel also clears one that already fired', async () => {
    const f = fake()
    const a = createAlarmCore(f.backend, () => 0)
    await a.schedule(1000, 'Rest over', 'x')
    f.live.delete('n1')
    f.delivered.add('n1')
    await a.cancel()
    expect(f.delivered.size).toBe(0)
  })

  it('does not schedule in the past', async () => {
    const f = fake()
    const a = createAlarmCore(f.backend, () => 5000)
    await a.schedule(1000, 'Rest over', 'x')
    expect(f.live.size).toBe(0)
  })
})
