// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { memoryFile } from '../files'
import { appendLog, readLog, setUsage } from '../log'

describe('request log with tokens', () => {
  it('adds the counts to the request logged at that time and leaves the rest alone', async () => {
    const f = memoryFile()
    await appendLog(f, '{"n":1}', 1000)
    await appendLog(f, '{"n":2}', 2000)
    await setUsage(f, 2000, { inputTokens: 9412, outputTokens: 312 })
    const all = await readLog(f)
    expect(all[0]).toEqual({ at: 1000, body: '{"n":1}' })
    expect(all[1]).toEqual({ at: 2000, body: '{"n":2}', usage: { inputTokens: 9412, outputTokens: 312 } })
  })

  it('a caller that stamped its own clock a moment off still finds the entry', async () => {
    const f = memoryFile()
    await appendLog(f, '{"n":1}', 1000)
    await appendLog(f, '{"n":2}', 5000)
    await setUsage(f, 5003, { inputTokens: 5, outputTokens: 1 })
    expect((await readLog(f))[1].usage).toEqual({ inputTokens: 5, outputTokens: 1 })
    // an entry that already has counts is not taken twice
    await setUsage(f, 5004, { inputTokens: 9, outputTokens: 9 })
    expect((await readLog(f))[1].usage).toEqual({ inputTokens: 5, outputTokens: 1 })
  })

  it('no entry near that time: nothing changes, nothing breaks', async () => {
    const f = memoryFile()
    await appendLog(f, '{"n":1}', 1000)
    await setUsage(f, 999_999, { inputTokens: 1, outputTokens: 1 })
    expect(await readLog(f)).toEqual([{ at: 1000, body: '{"n":1}' }])
    await setUsage(memoryFile(), 1, { inputTokens: 1, outputTokens: 1 })
  })

  it('an entry written without counts reads without them, and a damaged count is ignored', async () => {
    const f = memoryFile(JSON.stringify([{ at: 1, body: 'a' }, { at: 2, body: 'b', usage: { inputTokens: 'x' } }, { at: 3, body: 'c', usage: { inputTokens: 1, outputTokens: 2 } }]))
    const all = await readLog(f)
    expect(all[0].usage).toBeUndefined()
    expect(all[1].usage).toBeUndefined()
    expect(all[2].usage).toEqual({ inputTokens: 1, outputTokens: 2 })
  })

  it('counts survive the next append', async () => {
    const f = memoryFile()
    await appendLog(f, 'a', 1)
    await setUsage(f, 1, { inputTokens: 3, outputTokens: 4 })
    await appendLog(f, 'b', 2)
    expect((await readLog(f))[0].usage).toEqual({ inputTokens: 3, outputTokens: 4 })
  })
})
