// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { dayTitle, sessionTitle } from '../describe'
import { POOL } from '../../pool'
import type { DayPlan, SessionPlan } from '../../types'

describe('one name for a day', () => {
  it('uses the lead lift in the program view and on Today, whatever the stored label says', () => {
    const lead = POOL.find((m) => m.pattern === 'v_push')!
    const session: SessionPlan = {
      id: 's', source: 'program', budgetMin: 45, estMin: 45, label: 'Full body B',
      items: [{ moveId: lead.id, role: 'main', sets: 3, rir: 2 } as SessionPlan['items'][number]],
    }
    const day: DayPlan = { weekday: 4, type: 'strength', lowerBodyLoad: 'none', session }
    expect(dayTitle(day)).toBe(`${lead.name} day`)
    expect(dayTitle(day)).toBe(sessionTitle(session))
    expect(dayTitle(day)).not.toContain('Full body')
  })
})
