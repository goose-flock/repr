// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The coach's sentences are flock orange. The model quotes engine sentences from tool results;
// this finds them in its reply so the screen can colour them.

/** Every sentence-like string in the JSON results of this turn's tools. */
export function engineSentences(results: string[]): string[] {
  const out = new Set<string>()
  const visit = (v: unknown) => {
    if (typeof v === 'string') {
      const s = v.trim()
      if (s.length >= 16 && s.includes(' ')) out.add(s)
    } else if (Array.isArray(v)) v.forEach(visit)
    else if (v && typeof v === 'object') Object.values(v).forEach(visit)
  }
  for (const r of results) {
    try {
      visit(JSON.parse(r))
    } catch {
      // not JSON: nothing to quote
    }
  }
  return [...out]
}

export interface Segment {
  text: string
  quoted: boolean
}

/** Split `text` into plain and quoted runs. A sentence matches with or without its final full stop. */
export function segments(text: string, sentences: string[]): Segment[] {
  if (!sentences.length) return [{ text, quoted: false }]
  const spans: [number, number][] = []
  for (const raw of sentences) {
    for (const s of new Set([raw, raw.replace(/[.!]$/, '')])) {
      if (s.length < 12) continue
      let from = 0
      for (;;) {
        const i = text.indexOf(s, from)
        if (i === -1) break
        spans.push([i, i + s.length])
        from = i + s.length
      }
    }
  }
  if (!spans.length) return [{ text, quoted: false }]
  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  const merged: [number, number][] = []
  for (const sp of spans) {
    const last = merged[merged.length - 1]
    if (last && sp[0] <= last[1]) last[1] = Math.max(last[1], sp[1])
    else merged.push([...sp])
  }
  const out: Segment[] = []
  let pos = 0
  for (const [a, b] of merged) {
    if (a > pos) out.push({ text: text.slice(pos, a), quoted: false })
    out.push({ text: text.slice(a, b), quoted: true })
    pos = b
  }
  if (pos < text.length) out.push({ text: text.slice(pos), quoted: false })
  return out
}
