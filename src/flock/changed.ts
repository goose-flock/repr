// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** A run came in from runr: screens that show runs (Today) reload. Plain pub/sub, no React, so any module may call it. */
const listeners = new Set<() => void>()

export function onRunImported(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

export function notifyRunImported(): void {
  for (const cb of [...listeners]) {
    try { cb() } catch { /* one screen failing must not stop the others */ }
  }
}
