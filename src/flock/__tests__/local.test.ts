// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { collectChanges } from '../../data/sync/repoStore'
import { setup } from '../../data/__tests__/helpers'

describe('what runr trust and the sent plan are kept on this phone only', () => {
  it('flock.* settings are never sent; other settings still are', async () => {
    const { db, repos } = await setup()
    await repos.kv.set('flock.accepted', ['eu.gooseapps.flock.runr:' + 'ab'.repeat(32)])
    await repos.kv.set('flock.pending', [{ eventJson: '{}', packageName: 'p', certSha256: 'c', at: 1 }])
    expect((await collectChanges(db, 0)).changes).toHaveLength(0)

    await repos.kv.set('coach.runs', [])
    const { changes } = await collectChanges(db, 0)
    expect(changes).toHaveLength(1)
    expect(JSON.stringify(changes[0]!.data)).toContain('coach.runs')
    expect(JSON.stringify(changes[0]!.data)).not.toContain('flock.')
  })
})
