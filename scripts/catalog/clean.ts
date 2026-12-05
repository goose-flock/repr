// Catalog v10 -> v11: our own exercise texts, vetted muscle fixes, and no copied instruction text.
// Run: node scripts/catalog/clean.ts --from <exercises.v10.json>   (Node 22.18+ strips the types; no extra dependency)
// v10 is no longer in the tree (it carried the old instruction text); get it with
//   git show 459a118:assets/catalog/exercises.v10.json > /tmp/v10.json
// Same input always gives byte-identical output. Never hand-edit the v11 file: change the data files and rerun.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Json = Record<string, any>;
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const OUT = join(root, 'assets/catalog/exercises.v11.json');
export const LOG = join(root, 'assets/catalog/exercises.v11.changelog.json');
const TEXTS = join(root, 'scripts/catalog/data/exercise-texts.json');
const FIXES = join(root, 'scripts/catalog/data/muscle-fixes.json');
/** Fixed on purpose: deterministic output. 2026-12-05. */
export const UPDATED_AT = Date.UTC(2026, 11, 5);

export interface Texts { steps: string[]; cues: string[] }
export interface MuscleFix { id: string; primary: string[]; secondary: string[]; why: string }
export interface Change { id: string; field: string; from: unknown; to: unknown; rule: string }

const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function rewrite(v10: Json, texts: Record<string, Texts>, fixes: MuscleFix[]) {
  const version = (v10.version as number) + 1;
  const changes: Change[] = [];
  const fixById = new Map(fixes.map((f) => [f.id, f]));
  const seenFix = new Set<string>();
  const unsure: string[] = [];

  const out: Json[] = (v10.exercises as Json[]).map((src) => {
    const e: Json = structuredClone(src);
    const id: string = e.id;
    const before = JSON.stringify(e);

    // The old text is dropped everywhere, including entries we have no new text for.
    if (e.instructions !== undefined) {
      changes.push({ id, field: 'instructions', from: 'removed', to: null, rule: 'drop-copied-text' });
      delete e.instructions;
    }
    const t = texts[id];
    if (t) {
      e.steps = t.steps; e.cues = t.cues;
      changes.push({ id, field: 'steps/cues', from: null, to: `${t.steps.length} steps, ${t.cues.length} cues`, rule: 'own-text' });
    } else if (e.status === 'active') unsure.push(id);

    const f = fixById.get(id);
    if (f) {
      seenFix.add(id);
      const sec = f.secondary.filter((m) => !f.primary.includes(m));
      if (!eq(e.muscleTargets, f.primary)) changes.push({ id, field: 'muscleTargets', from: e.muscleTargets, to: f.primary, rule: 'muscle-fix' });
      if (!eq(e.secondaryMuscleTargets, sec)) changes.push({ id, field: 'secondaryMuscleTargets', from: e.secondaryMuscleTargets, to: sec, rule: 'muscle-fix' });
      e.muscleTargets = f.primary; e.secondaryMuscleTargets = sec;
      e.tags = [...new Set([...(e.tags as string[]).filter((x) => !(src.muscleTargets as string[]).some((m) => m.replace('-', ' ') === x)), ...f.primary.map((m) => m.replace('-', ' '))])];
    }

    if (JSON.stringify(e) !== before) { e.version = (e.version ?? 1) + 1; e.updatedAt = UPDATED_AT; }
    return e;
  });

  for (const f of fixes) if (!seenFix.has(f.id)) throw new Error(`muscle fix for unknown id: ${f.id}`);
  for (const id of Object.keys(texts)) if (!out.some((e) => e.id === id && e.status === 'active')) throw new Error(`text for unknown or inactive id: ${id}`);

  out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const body = JSON.stringify(out);
  const payload = { version, checksum: createHash('sha256').update(body).digest('hex'), updatedAt: UPDATED_AT, exercises: out };
  return { payload, changes, unsure };
}

function main() {
  const i = process.argv.indexOf('--from');
  if (i < 0 || !process.argv[i + 1]) throw new Error('usage: node scripts/catalog/clean.ts --from <exercises.v10.json>');
  const v10 = JSON.parse(readFileSync(process.argv[i + 1]!, 'utf8'));
  const texts = JSON.parse(readFileSync(TEXTS, 'utf8')).exercises as Record<string, Texts>;
  const fixes = JSON.parse(readFileSync(FIXES, 'utf8')).fixes as MuscleFix[];
  const r = rewrite(v10, texts, fixes);
  const byRule: Record<string, number> = {};
  for (const c of r.changes) byRule[c.rule] = (byRule[c.rule] ?? 0) + 1;
  const log = {
    from: v10.version, to: r.payload.version, summary: { byRule, changes: r.changes.length },
    note: 'The copied instruction text is removed from every entry. Entries without our own text (listed in noText) show no steps or cues. Every entry changed here also gets version+1 and a fixed updatedAt.',
    noText: r.unsure, muscleFixWhy: Object.fromEntries(fixes.map((f) => [f.id, f.why])), changes: r.changes,
  };
  writeFileSync(OUT, JSON.stringify(r.payload, null, 1) + '\n');
  writeFileSync(LOG, JSON.stringify(log, null, 1) + '\n');
  console.log(JSON.stringify(log.summary), `exercises=${r.payload.exercises.length} noText=${r.unsure.length}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
