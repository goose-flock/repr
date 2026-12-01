// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { CatalogExercise, SearchHit, SearchQuery } from './types';

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Light stemming so "push-ups", "pushups" and "push up" meet. */
function stem(t: string): string {
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  return t;
}

function tokens(s: string): string[] {
  return normalize(s).split(' ').filter(Boolean).map(stem);
}

interface Entry {
  ex: CatalogExercise;
  nameNorm: string;
  nameJoined: string; // no spaces, for "pushups" vs "push up"
  nameTokens: string[];
  aliasNorms: string[];
  tagTokens: Set<string>;
}

export class SearchIndex {
  private entries: Entry[] = [];
  private byId = new Map<string, Entry>();
  private byMuscle = new Map<string, Entry[]>();
  private byEquipment = new Map<string, Entry[]>();
  private tokenMap = new Map<string, Set<number>>(); // token -> entry positions

  constructor(exercises: CatalogExercise[]) {
    for (const ex of exercises) {
      if (ex.status && ex.status !== 'active') continue;
      const nameNorm = normalize(ex.name);
      const e: Entry = {
        ex,
        nameNorm,
        nameJoined: nameNorm.replace(/ /g, ''),
        nameTokens: tokens(ex.name),
        aliasNorms: (ex.aliases ?? []).map(normalize),
        tagTokens: new Set((ex.tags ?? []).flatMap(tokens)),
      };
      const pos = this.entries.length;
      this.entries.push(e);
      this.byId.set(ex.id, e);
      for (const m of [...ex.muscleTargets, ...(ex.secondaryMuscleTargets ?? [])]) {
        push(this.byMuscle, m, e);
      }
      push(this.byEquipment, ex.equipmentType, e);
      const toks = new Set([...e.nameTokens, ...e.aliasNorms.flatMap(tokens)]);
      for (const t of toks) {
        let s = this.tokenMap.get(t);
        if (!s) this.tokenMap.set(t, (s = new Set()));
        s.add(pos);
      }
    }
  }

  get size(): number {
    return this.entries.length;
  }

  get(id: string): CatalogExercise | undefined {
    return this.byId.get(id)?.ex;
  }

  /** Exact (normalized) match on name or alias. */
  findByName(name: string): CatalogExercise | undefined {
    const n = normalize(name);
    const j = n.replace(/ /g, '');
    return this.entries.find((e) => e.nameNorm === n || e.nameJoined === j || e.aliasNorms.includes(n))?.ex;
  }

  muscles(): string[] {
    return [...this.byMuscle.keys()].sort();
  }

  equipmentTypes(): string[] {
    return [...this.byEquipment.keys()].sort();
  }

  search(q: SearchQuery): SearchHit[] {
    const limit = q.limit ?? 30;
    const qt = q.text ? tokens(q.text) : [];
    const qn = q.text ? normalize(q.text) : '';
    const qj = qn.replace(/ /g, '');

    let pool: Entry[];
    if (q.muscle) pool = this.byMuscle.get(q.muscle) ?? [];
    else if (q.equipment) pool = this.byEquipment.get(q.equipment) ?? [];
    else pool = this.entries;

    // Narrow by tokens using the index when there is text.
    if (qt.length && !q.muscle && !q.equipment) {
      const cand = new Set<number>();
      for (const t of qt) {
        for (const [tok, set] of this.tokenMap) {
          if (tok.startsWith(t)) for (const p of set) cand.add(p);
        }
      }
      // "pushups" style joined queries: fall back to joined-name scan.
      if (qj.length >= 3) {
        this.entries.forEach((e, p) => {
          if (e.nameJoined.includes(qj)) cand.add(p);
        });
      }
      pool = [...cand].map((p) => this.entries[p]!);
    }

    const hits: SearchHit[] = [];
    for (const e of pool) {
      if (q.muscle && !e.ex.muscleTargets.includes(q.muscle) && !(e.ex.secondaryMuscleTargets ?? []).includes(q.muscle)) continue;
      if (q.equipment && e.ex.equipmentType !== q.equipment) continue;
      if (q.category && e.ex.category !== q.category) continue;
      let score = 1;
      if (qt.length) {
        score = scoreText(e, qn, qj, qt);
        if (score <= 0) continue;
      } else if (q.muscle && e.ex.muscleTargets.includes(q.muscle)) {
        score = 2; // primary mover over secondary
      }
      hits.push({ exercise: e.ex, score });
    }
    hits.sort((a, b) => b.score - a.score || a.exercise.name.length - b.exercise.name.length || a.exercise.name.localeCompare(b.exercise.name));
    return hits.slice(0, limit);
  }
}

function scoreText(e: Entry, qn: string, qj: string, qt: string[]): number {
  if (e.nameNorm === qn || e.nameJoined === qj) return 100;
  if (e.aliasNorms.includes(qn)) return 90;
  let score = 0;
  let matched = 0;
  for (const t of qt) {
    if (e.nameTokens.includes(t)) { score += 10; matched++; }
    else if (e.nameTokens.some((n) => n.startsWith(t))) { score += 6; matched++; }
    else if (e.aliasNorms.some((a) => a.includes(t))) { score += 5; matched++; }
    else if (e.tagTokens.has(t)) { score += 2; matched++; }
  }
  if (matched < qt.length) {
    // joined single-word query like "pushups"
    if (qj.length >= 3 && e.nameJoined.includes(qj)) return 4;
    return 0;
  }
  if (e.nameNorm.startsWith(qn)) score += 5;
  return score;
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
}
