// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// "What Goosie saw": every request body, exactly as sent and without the token
// (the token is a header, never in the body), appended before the request goes out. The last 20 are kept, on the phone
// only. The token counts of the reply are added to the entry once the stream says them.
import type { TokenUsage } from '../goosie/contracts'
import { readJson, type TextFile } from './files'

export const LOG_KEEP = 20
/** How far apart two clocks may be for `setUsage` to still find the entry (a caller that stamped its own time). */
const USAGE_MATCH_MS = 2_000

export interface LogEntry {
  at: number
  /** The JSON request body, as it went over the wire. */
  body: string
  usage?: TokenUsage
}

function validUsage(u: unknown): u is TokenUsage {
  return !!u && typeof u === 'object' && typeof (u as TokenUsage).inputTokens === 'number' && typeof (u as TokenUsage).outputTokens === 'number'
}

export async function readLog(file: TextFile): Promise<LogEntry[]> {
  const v = await readJson<unknown>(file, [])
  if (!Array.isArray(v)) return []
  return v
    .filter((e): e is LogEntry => !!e && typeof e.at === 'number' && typeof e.body === 'string')
    .map((e) => (e.usage !== undefined && !validUsage(e.usage) ? { at: e.at, body: e.body } : e))
}

export async function appendLog(file: TextFile, body: string, at: number): Promise<void> {
  const all = await readLog(file)
  all.push({ at, body })
  await file.write(JSON.stringify(all.slice(-LOG_KEEP)))
}

/**
 * Adds the token counts to the request logged at `at`. When no entry has exactly that time (the caller stamped its own
 * clock), the newest entry without counts within two seconds of it takes them. No such entry: nothing changes.
 */
export async function setUsage(file: TextFile, at: number, usage: TokenUsage): Promise<void> {
  const all = await readLog(file)
  let i = all.findIndex((e) => e.at === at)
  if (i === -1) {
    for (let j = all.length - 1; j >= 0; j--) {
      if (all[j].usage === undefined && Math.abs(all[j].at - at) <= USAGE_MATCH_MS) { i = j; break }
    }
  }
  if (i === -1) return
  all[i] = { ...all[i], usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens } }
  await file.write(JSON.stringify(all))
}

export async function clearLog(file: TextFile): Promise<void> {
  await file.remove()
}
