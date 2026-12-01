// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Swap options: 2 to 4 replacements for a move, from the engine's own pool and rules. The same
// ranking replaces a move when today has "no rings". Pure: the caller hands in the pool, ladders, assessment and level.
import type { Ladder } from '../../data/catalog/types'
import type { Assessment, BodyArea, Equipment, Level, Pattern, PoolMove } from '../types'
import { buildFamilies, isCareful, makeEnv, pickRung, type Family } from '../generate/select'
import { areaWord, equipmentWords, patternWord } from './describe'

export interface SwapEnv {
  pool: readonly PoolMove[]
  ladders: readonly Ladder[]
  assessment: Assessment
  /** Per-pattern level the user is at now; falls back to the assessment's. */
  level?: (p: Pattern) => Level
}

export type SwapBecause = 'equipment' | 'pain' | 'preference' | 'too_hard' | 'too_easy'

export interface SwapQuery {
  moveId: string
  because?: SwapBecause
  /** Equipment that is off the table for this swap (the "no rings" chips). */
  without?: readonly Equipment[]
  /** The body area that hurts, for `because: 'pain'`. */
  area?: BodyArea
  /** Moves that must not be offered (already in the session). */
  exclude?: ReadonlySet<string>
  limit?: number
}

export interface RankedSwap { move: PoolMove; reason: string; score: number }

const overlap = (a: readonly string[], b: readonly string[]): number => (a.length ? a.filter((x) => b.includes(x)).length / a.length : 0)

export function rankSwaps(env: SwapEnv, q: SwapQuery): RankedSwap[] {
  const cur = env.pool.find((m) => m.id === q.moveId)
  if (!cur) return []
  const without = new Set<string>(q.without ?? [])
  const equipment = env.assessment.equipment.filter((e) => !without.has(e))
  const assessment: Assessment = { ...env.assessment, equipment }
  const level = env.level ?? (() => env.assessment.level)
  const gen = makeEnv(assessment, env.ladders, { extraAvoid: q.area && q.because === 'pain' ? [q.area] : [] })
  const lvl = level(cur.pattern)
  const fams = buildFamilies(env.pool, gen, (m) => m.pattern === cur.pattern)
  const blocked = (m: PoolMove) => m.id === cur.id || q.exclude?.has(m.id) || m.equipment.some((e) => without.has(e))

  const cands = new Map<string, { move: PoolMove; family: Family }>()
  for (const f of fams) {
    if (cur.ladder && f.ladderId === cur.ladder.id) {
      // same ladder: the rungs next to the current one
      const at = f.moves.findIndex((m) => m.id === cur.id)
      if (at >= 0) {
        for (const d of [-2, -1, 1, 2]) {
          const m = f.moves[at + d]
          if (m && !blocked(m) && (!m.skill || cur.skill)) cands.set(m.id, { move: m, family: f })
        }
        continue
      }
    }
    const m = pickRung(f, { level: lvl, role: cur.skill ? 'skill' : 'accessory', repsHi: 10, assessment, pool: env.pool })
    if (!blocked(m)) cands.set(m.id, { move: m, family: f })
  }
  let list = [...cands.values()]
  if (list.some((c) => !c.move.fallback)) list = list.filter((c) => !c.move.fallback)

  const because = q.because ?? 'preference'
  const idxIn = (c: { move: PoolMove; family: Family }) => c.family.moves.findIndex((m) => m.id === c.move.id)
  const curIdx = (() => {
    const f = fams.find((x) => cur.ladder && x.ladderId === cur.ladder.id)
    return f ? f.moves.findIndex((m) => m.id === cur.id) : -1
  })()

  const ranked = list.map((c): RankedSwap => {
    const m = c.move
    let score = overlap(cur.primary, m.primary) * 3 + (m.measure === cur.measure ? 1 : 0) - Math.abs(m.fatigue - cur.fatigue) * 0.5
    const sameLadder = !!cur.ladder && m.ladder?.id === cur.ladder.id && curIdx >= 0
    const step = sameLadder ? idxIn(c) - curIdx : 0
    if (sameLadder) score += Math.abs(step) === 1 ? 1.5 : 0.5
    if (because === 'too_hard') score += (sameLadder ? step < 0 : m.fatigue < cur.fatigue) ? 2 : 0
    if (because === 'too_easy') score += (sameLadder ? step > 0 : m.fatigue > cur.fatigue) ? 2 : 0
    if (because === 'pain') score -= m.stresses.filter((s) => cur.stresses.includes(s)).length * 0.5
    if (isCareful(m, gen)) score -= 1
    if (m.skill && !cur.skill) score -= 2
    if (m.fallback) score -= 2
    return { move: m, score, reason: reasonFor(m, cur, { because, step, sameLadder, area: q.area, without: [...without] as Equipment[] }) }
  })
  ranked.sort((a, b) => b.score - a.score || (a.move.id < b.move.id ? -1 : 1))
  return ranked.slice(0, Math.max(1, Math.min(4, q.limit ?? 4)))
}

function reasonFor(m: PoolMove, cur: PoolMove, o: { because: SwapBecause; step: number; sameLadder: boolean; area?: BodyArea; without: Equipment[] }): string {
  const pat = patternWord(m.pattern)
  let text: string
  if (o.because === 'pain' && o.area) text = o.sameLadder && o.step < 0 ? `An easier ${pat} that is kinder to your ${areaWord(o.area)}.` : `Another ${pat} that spares your ${areaWord(o.area)}.`
  else if (o.because === 'equipment' && o.without.length) text = `A ${pat} with no ${equipmentWords(o.without)}.`
  else if (o.because === 'too_hard' || o.because === 'too_easy') text = o.sameLadder ? `One rung ${o.step < 0 ? 'easier' : 'harder'}, same movement.` : `A ${o.because === 'too_hard' ? 'gentler' : 'harder'} ${pat}.`
  else if (o.sameLadder) text = `Same movement, ${Math.abs(o.step) > 1 ? 'two rungs' : 'one rung'} ${o.step < 0 ? 'easier' : 'harder'}.`
  else text = `Another ${pat} for the same muscles${m.equipment.some((e) => e !== 'none') ? ` with ${equipmentWords(m.equipment.filter((e) => e !== 'none'))}` : ', no equipment'}.`
  return text.length > 140 ? `${text.slice(0, 139)}.` : text
}
