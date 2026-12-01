// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The app's single chat transport and files. Module level, so the chat screen and You see the same thread and log.
import { agentsFetch } from '@/auth/instance'
import { logFile, threadFile } from '@/honk/nativeFiles'
import { createAgentsTransport } from '@/honk/transport'

export const transport = createAgentsTransport({ fetch: agentsFetch })
export const files = { thread: threadFile(), log: logFile() }

/** Ids for rows on the screen. They are not secrets. */
export function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}
