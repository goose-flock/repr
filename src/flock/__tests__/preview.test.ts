// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { encodePayload } from '@goose/flock-events'
import { previewRunLink, runPreviewLine } from '../preview'
import { MON, runCompleted } from './world'

const link = (event: unknown): string => {
  const enc = encodePayload(event)
  if (!enc.ok) throw new Error('too large')
  return enc.payload
}

describe('previewing a runr report link', () => {
  it('reads date, distance and moving time from a valid runr run', () => {
    const p = previewRunLink(link(runCompleted('run-1', MON)))
    expect(p).toEqual({ startedAt: MON, distanceM: 5000, movingSec: 1800 })
    expect(runPreviewLine(p!)).toMatch(/ · 5\.0 km · 30 min$/)
  })

  it('returns null for a missing or unreadable payload, and for an event that is not a runr run', () => {
    expect(previewRunLink(undefined)).toBeNull()
    expect(previewRunLink('not-a-payload')).toBeNull()
    expect(previewRunLink(link({ ...runCompleted('run-2', MON), source: 'recpy' }))).toBeNull()
  })
})
