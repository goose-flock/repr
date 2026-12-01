// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Plain formatting for the You screen's "What Goosie saw".

/** "Mon 20 Nov, 14:02". */
export function whenLabel(at: number): string {
  const d = new Date(at)
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return `${day}, ${time}`
}

export function sizeLabel(chars: number): string {
  return chars < 1024 ? `${chars} B` : `${(chars / 1024).toFixed(1)} KB`
}

/** "9,412 in · 312 out", or "no token count" for a request that failed before usage arrived. */
export function tokensLabel(u: { inputTokens: number; outputTokens: number } | undefined): string {
  if (!u) return 'no token count'
  return `${u.inputTokens.toLocaleString('en-GB')} in · ${u.outputTokens.toLocaleString('en-GB')} out`
}

/** One row of "What Goosie saw": "Sat 21 Nov, 09:14 · 9,412 in · 312 out". */
export function sawRowLabel(e: { at: number; usage?: { inputTokens: number; outputTokens: number } }): string {
  return `${whenLabel(e.at)} · ${tokensLabel(e.usage)}`
}

/** The header line: "Last 20: 188,240 in · 6,110 out". Requests without a count add nothing. */
export function tokenTotals(entries: readonly { usage?: { inputTokens: number; outputTokens: number } }[]): string {
  let i = 0
  let o = 0
  for (const e of entries) {
    i += e.usage?.inputTokens ?? 0
    o += e.usage?.outputTokens ?? 0
  }
  return `Last ${entries.length}: ${tokensLabel({ inputTokens: i, outputTokens: o })}`
}
