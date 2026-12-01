// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { composerFrom, showsComposer } from '../composerBar'

describe('composer bar', () => {
  it('shows on Today and Plans only', () => {
    expect(showsComposer('index')).toBe(true)
    expect(showsComposer('plans')).toBe(true)
    expect(showsComposer('history')).toBe(false)
    expect(showsComposer('you')).toBe(false)
    expect(showsComposer('toString')).toBe(false)
  })

  it('opens the chat from today on Today and from program on Plans', () => {
    expect(composerFrom('index')).toBe('today')
    expect(composerFrom('plans')).toBe('program')
    expect(composerFrom('you')).toBeNull()
  })
})
