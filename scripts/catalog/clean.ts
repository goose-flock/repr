// Deterministic catalog clean-up: assets/catalog/exercises.v9.json -> exercises.v10.json (+ changelog).
// Run: node scripts/catalog/clean.ts [--check]   (Node 22.18+ strips the types; no extra dependency)
// Same input always gives byte-identical output. Never hand-edit the v10 file: change a rule or table here.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LADDERS } from '../../src/data/catalog/ladders.ts';
import { ADDITIONS, type Addition, type Pattern } from './additions.ts';

type Json = Record<string, any>;
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const IN = join(root, 'assets/catalog/exercises.v9.json');
export const OUT = join(root, 'assets/catalog/exercises.v10.json');
export const LOG = join(root, 'assets/catalog/exercises.v10.changelog.json');

export interface Change { id: string; field: string; from: unknown; to: unknown; rule: string }

// ---------- tables (all explicit; edit here, rerun) ----------

/** Display names: one spelling per movement, hyphenated, singular for the unit of work. Old name is kept as an alias. */
const NAME_FIXES: Record<string, string> = {
  pullups: 'Pull-Up',
  pushups: 'Push-Up',
  'chin-up': 'Chin-Up',
  'handstand-push-ups': 'Handstand Push-Up',
  'ring-dips': 'Ring Dip',
  'muscle-up': 'Muscle-Up',
  'kipping-muscle-up': 'Kipping Muscle-Up',
  'bench-dips': 'Bench Dip',
  'machine-dips': 'Machine Dip',
  'dips-chest-focus': 'Dip (Chest Focus)',
  'dips-triceps-focus': 'Dip (Triceps Focus)',
  'weighted-pull-ups': 'Weighted Pull-Up',
  'v-bar-pullup': 'V-Bar Pull-Up',
  'rope-jumping': 'Jump Rope',
  'kettlebell-pistol-squat': 'Kettlebell Pistol Squat',
  'sit-squats': 'Sit Squat',
  'sit-up': 'Sit-Up',
  crunches: 'Crunch',
  'farmer-s-walk': "Farmer's Walk",
  'plank': 'Plank',
  'inverted-row': 'Inverted Row',
  'hanging-leg-raise': 'Hanging Leg Raise',
};

const ALIAS_ADDS: Record<string, string[]> = {
  pullups: ['Pullup', 'Pull Up', 'Pullups'],
  pushups: ['Pushup', 'Push Up', 'Pushups', 'Press-Up'],
  'chin-up': ['Chinup', 'Chin Up'],
  'handstand-push-ups': ['HSPU', 'Wall Handstand Push-Up', 'Handstand Pushup'],
  'ring-dips': ['Dips on Rings', 'Rings Dip'],
  'muscle-up': ['Bar Muscle-Up'],
  'rope-jumping': ['Skipping Rope', 'Rope Skipping', 'Jumping Rope', 'Rope Jumping', 'Skipping', 'Single Under'],
  'kettlebell-pistol-squat': ['Weighted Pistol Squat'],
  'bodyweight-squat': ['Air Squat'],
  'dips-triceps-focus': ['Parallel Bar Dip', 'Bar Dip', 'Dips'],
  'dips-chest-focus': ['Chest Dip'],
  'hanging-leg-raise': ['Hanging Straight Leg Raise'],
  crunches: ['Crunches', 'Ab Crunch'],
  'sit-up': ['Situp', 'Sit Ups'],
  plank: ['Front Plank', 'Forearm Plank'],
  'side-bridge': ['Side Plank'],
  'running-treadmill': ['Treadmill Run'],
  'inverted-row': ['Australian Pull-Up', 'Bodyweight Row'],
  'mountain-climbers': ['Mountain Climber'],
  'scapular-pull-up': ['Scap Pull-Up'],
  'band-assisted-pull-up': ['Assisted Pull-Up'],
  'weighted-pull-ups': ['Weighted Pullup'],
  'farmer-s-walk': ['Farmers Walk', 'Farmer Carry', "Farmer's Carry"],
  'goblet-squat': ['Kettlebell Goblet Squat'],
};

/** True duplicates: the second id is retired (status deprecated) and its name becomes an alias of the first. */
const MERGES: Record<string, string> = {
  'triceps-overhead-extension-with-rope': 'cable-rope-overhead-triceps-extension',
  'front-two-dumbbell-raise': 'front-dumbbell-raise',
  'front-cone-hops-or-hurdle-hops': 'hurdle-hops',
};

/** Muscle fixes for common bodyweight movements (v9 maps most "shoulders" work to side-delts). */
const MUSCLE_FIXES: Record<string, { m: string[]; s: string[] }> = {
  pullups: { m: ['lats', 'biceps'], s: ['mid-back', 'forearms', 'rear-delts'] },
  'chin-up': { m: ['lats', 'biceps'], s: ['mid-back', 'forearms'] },
  'handstand-push-ups': { m: ['front-delts', 'triceps'], s: ['side-delts', 'traps', 'abs'] },
  'ring-dips': { m: ['chest', 'triceps'], s: ['front-delts', 'abs'] },
  'muscle-up': { m: ['lats', 'chest', 'triceps'], s: ['biceps', 'front-delts', 'forearms'] },
  'kipping-muscle-up': { m: ['lats', 'chest', 'triceps'], s: ['biceps', 'front-delts', 'forearms'] },
  pushups: { m: ['chest', 'triceps'], s: ['front-delts', 'abs'] },
  'push-up-wide': { m: ['chest', 'triceps'], s: ['front-delts', 'abs'] },
  'rope-jumping': { m: ['calves', 'quads'], s: ['glutes', 'forearms'] },
  'bodyweight-squat': { m: ['quads', 'glutes'], s: ['hamstrings', 'adductors'] },
  'kettlebell-pistol-squat': { m: ['quads', 'glutes'], s: ['hamstrings', 'adductors', 'forearms'] },
  'sit-squats': { m: ['quads', 'glutes'], s: ['hamstrings'] },
  'side-bridge': { m: ['obliques', 'abs'], s: ['glutes', 'side-delts'] },
  'inverted-row': { m: ['mid-back', 'lats'], s: ['biceps', 'rear-delts', 'forearms'] },
  'scapular-pull-up': { m: ['lats', 'traps'], s: ['forearms'] },
  'dips-triceps-focus': { m: ['triceps', 'chest'], s: ['front-delts'] },
  'dips-chest-focus': { m: ['chest', 'triceps'], s: ['front-delts'] },
  'mountain-climbers': { m: ['abs', 'hip-flexors'], s: ['front-delts', 'quads'] },
};

/** Category fixes (v9 has flexibility entries that are strength work, and cardio filed as strength/other). */
const CATEGORY_FIXES: Record<string, string> = {
  'sit-squats': 'strength',
  'split-squats': 'strength',
  'crossover-reverse-lunge': 'strength',
  superman: 'strength',
  'scissor-kick': 'strength',
  'frog-hops': 'other',
  inchworm: 'other',
  groiners: 'other',
  'ring-dips': 'strength',
  'mountain-climbers': 'cardio',
  'farmer-s-walk': 'other',
  'one-handed-hang': 'strength',
  'iron-cross': 'flexibility',
};

/** equipment (free text, detail) vocabulary. equipmentType stays in the legacy six + none so existing filters work. */
const EQUIPMENT_VOCAB: Record<string, string> = {
  bands: 'band', 'medicine ball': 'medicine ball', 'exercise ball': 'exercise ball', 'foam roll': 'foam roller',
  'ez curl bar': 'ez bar',
};
const EQUIPMENT_BY_ID: [RegExp, string][] = [
  [/^(ring-dips|inverted-row-with-straps|suspended-)/, 'rings or straps'],
  [/^rope-jumping$/, 'jump rope'],
  [/pull-?ups?$|^chin-up$|chins?$|^muscle-up$|^kipping-muscle-up$|^scapular-pull-up$|^hanging-|^one-handed-hang$|^rocky-pull|^v-bar-pullup$|^otis-up$|^wide-grip-rear-pull-up$/, 'pull-up bar'],
  [/^dips-|^knee-hip-raise-on-parallel-bars$/, 'parallel bars'],
  [/sled|prowler|^backward-drag$|^forward-drag/, 'sled'],
  [/box-|^bench-jump$|^front-box-jump$|^lateral-box-jump$|^dumbbell-seated-box-jump$/, 'plyo box'],
  [/^battling-ropes$|^rope-climb$/, 'rope'],
  [/^(atlas|axle|car-|circus|conan|keg|log-lift|sandbag|tire-flip|yoke|rickshaw)/, 'strongman'],
  [/^skating$|^bicycling$/, 'none'],
];

const BODYWEIGHT_EXTRA = new Set([
  'pullups', 'chin-up', 'scapular-pull-up', 'v-bar-pullup', 'wide-grip-rear-pull-up', 'hanging-leg-raise', 'hanging-pike',
  'bench-dips', 'push-ups-with-feet-on-an-exercise-ball', 'weighted-crunches', 'decline-crunch', 'exercise-ball-crunch',
  'band-assisted-pull-up', 'bodyweight-mid-row', 'dips-chest-focus', 'dips-triceps-focus', 'gironda-sternum-chins',
  'inverted-row-with-straps', 'kipping-muscle-up', 'knee-hip-raise-on-parallel-bars', 'mixed-grip-chin', 'muscle-up',
  'one-arm-chin-up', 'otis-up', 'ring-dips', 'rocky-pull-ups-pulldowns', 'rope-climb', 'side-to-side-chins',
  'single-leg-high-box-squat', 'suspended-fallout', 'suspended-push-up', 'suspended-reverse-crunch', 'suspended-row',
  'suspended-split-squat', 'weighted-pull-ups', 'london-bridges', 'platform-hamstring-slides', 'ab-roller', 'bench-jump',
  'front-box-jump', 'lateral-box-jump', 'box-skip', 'depth-jump-leap', 'linear-depth-jump', 'incline-push-up-depth-jump',
  'hurdle-hops', 'lateral-cone-hops', 'single-leg-hop-progression', 'single-leg-lateral-hop', 'single-leg-stride-jump',
  'single-leg-push-off', 'stride-jump-crossover', 'quick-leap', 'box-jump-multiple-response', 'balance-board',
  'donkey-calf-raises', 'hyperextensions-back-extensions', 'weighted-sit-ups-with-bands',
]);
const NOT_BODYWEIGHT = new Set([
  'air-bike', 'trail-running-walking', 'wind-sprints', 'prone-manual-hamstring', 'linear-3-part-start-technique',
  'linear-acceleration-wall-drill', 'moving-claw-series', 'kneeling-arm-drill', 'standing-towel-triceps-extension',
  'body-tricep-press', 'carioca-quick-step', 'bench-sprint', 'side-hop-sprint', 'single-cone-sprint-drill',
  'side-to-side-box-shuffle', 'power-stairs', 'heavy-bag-thrust', 'bear-crawl-sled-drags', 'standing-olympic-plate-hand-squeeze',
]);
const DURATION_IDS = /^(plank|side-bridge|one-handed-hang|isometric-|iron-cross|battling-ropes|rope-jumping|balance-board)/;
const DISTANCE_IDS = new Set([
  'bicycling', 'bicycling-stationary', 'elliptical-trainer', 'jogging-treadmill', 'prowler-sprint', 'recumbent-bike',
  'rowing-stationary', 'running-treadmill', 'skating', 'stairmaster', 'step-mill', 'trail-running-walking', 'walking-treadmill',
  'wind-sprints', 'yoke-walk', 'farmer-s-walk', 'rickshaw-carry', 'sled-push', 'sled-drag-harness', 'backward-drag',
]);

const UNILATERAL = /(^|-)(one-arm|one-leg|one-legged|single-arm|single-leg|alternating|alternate|unilateral|pistol|split-squat|lunge|step-up|one-handed)(-|$)/;

// movement pattern: first match wins. Evaluated on id, with muscles as the fallback.
const PATTERNS: [RegExp, Pattern][] = [
  [/^side-bridge$|^plank$/, 'core'],
  [/(^|-)(clean|snatch|jerk)(-|$)|^muscle-snatch|^push-press|^power-/, 'olympic'],
  [/farmer|carry|yoke-walk|suitcase/, 'carry'],
  [/deadlift|good-morning|hip-thrust|bridge|swing|pull-through|glute-ham|hyperext|back-extension|romanian|rack-pull|nordic|glute-kickback|butt-lift/, 'hinge'],
  [/lunge|split-squat|step-up|bulgarian/, 'lunge'],
  [/squat|leg-press|hack-/, 'squat'],
  [/handstand|pike-push|shoulder-press|military|overhead-press|arnold|dips?($|-)|-dips?$|^dips|ring-dips|bench-dips|seated-dumbbell-press|standing-dumbbell-press|dumbbell-shoulder-press|cable-shoulder-press|landmine-press|see-saw|wall-walk/, 'push-vertical'],
  [/push-?up|bench-press|chest-press|chest-fly|flyes|fly($|-)|floor-press|crossover|cross-over|pec-deck|butterfly|svend|guillotine/, 'push-horizontal'],
  [/pull-?up|(^|-)chins?(-|$)|pulldown|muscle-up|rope-climb|lat-pull|pullover|scapular|dead-hang/, 'pull-vertical'],
  [/row|face-pull|rear-delt|reverse-fl|shrug|pull-apart|inverted/, 'pull-horizontal'],
  [/crunch|sit-up|plank|twist|leg-raise|knee-raise|hollow|v-up|ab-|abs?$|jackknife|flutter|leg-lift|dead-bug|side-bend|oblique|cocoon|wipers|l-sit|toes-to-bar|rollout|pallof|hanging-pike|wood-chop|leg-pull-in|tuck|elbow-to-knee|bird-dog|superman|dragon-flag|fallout|mountain-climber|hip-raise|body-up/, 'core'],
  [/jump|hop|bound|sprint|skip|rope-jump|battling|burpee|(^|-)run|jogging|walk|bicycl|bike|treadmill|rowing|elliptical|stair|step-mill|skating|swim|jack|high-knee|sled|prowler|drill|crawl|tire|box-|leap|shuffle|carioca|butt-kick|claw|drag|inchworm|groiner/, 'conditioning'],
  [/curl|extension|raise|kickback|calf|wrist|lateral|front-|pushdown|skull|press-down|tricep|bicep|neck/, 'isolation'],
];

// explicit movement pattern overrides where the id/muscle heuristic is wrong
const PATTERN_OVERRIDES: Record<string, Pattern> = {
  'thigh-abductor': 'isolation',
  'kettlebell-pirate-ships': 'isolation',
};

// ---------- helpers ----------

const uniq = <T,>(a: T[]): T[] => [...new Set(a)];
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function movementPattern(e: { id: string; category: string; muscleTargets: string[] }): Pattern {
  if (e.category === 'flexibility') return 'mobility';
  const id = e.id.replace(/^step:/, '');
  if (PATTERN_OVERRIDES[id]) return PATTERN_OVERRIDES[id];
  for (const [re, p] of PATTERNS) if (re.test(id)) return p;
  const m = e.muscleTargets[0];
  if (['abs', 'obliques'].includes(m!)) return 'core';
  if (['quads'].includes(m!)) return 'squat';
  if (['hamstrings', 'glutes', 'lower-back'].includes(m!)) return 'hinge';
  if (['lats', 'mid-back', 'traps', 'rear-delts'].includes(m!)) return 'pull-horizontal';
  if (['chest', 'upper-chest'].includes(m!)) return 'push-horizontal';
  if (['front-delts', 'side-delts'].includes(m!)) return 'push-vertical';
  return 'isolation';
}

function inferMeasurement(e: Json): string {
  const id = e.id as string;
  if (DISTANCE_IDS.has(id)) return 'distance_and_duration';
  if (e.category === 'flexibility' || DURATION_IDS.test(id)) return 'duration_only';
  if (NOT_BODYWEIGHT.has(id)) return e.measurementType;
  if (e.category === 'cardio') return 'duration_only';
  if (BODYWEIGHT_EXTRA.has(id)) return 'bodyweight_reps';
  if (e.equipment === 'none' && e.equipmentType === 'none') return 'bodyweight_reps';
  return e.measurementType === 'weight_and_reps' ? 'weight_and_reps' : e.measurementType;
}

function equipmentDetail(e: Json): string {
  for (const [re, v] of EQUIPMENT_BY_ID) if (re.test(e.id)) return v;
  const parts = String(e.equipment ?? 'none').split(',').map((s) => s.trim()).filter(Boolean).map((s) => EQUIPMENT_VOCAB[s] ?? s);
  const eqt = uniq(parts.filter((p) => p !== 'bench'));
  const out = parts.includes('bench') ? [...eqt, 'bench'] : eqt;
  return out.join(', ') || 'none';
}

function toBuiltin(a: Addition, version: number, updatedAt: number): Json {
  const bodyweight = a.measurementType === 'bodyweight_reps';
  return {
    id: a.id,
    name: a.name,
    category: a.category ?? 'strength',
    muscleTargets: a.muscleTargets,
    secondaryMuscleTargets: a.secondaryMuscleTargets,
    aliases: a.aliases ?? [],
    tags: uniq(a.muscleTargets.map((m) => m.replace('-', ' '))),
    measurementType: a.measurementType,
    equipmentType: a.equipmentType,
    metadata: {
      defaultWeightIncrement: a.equipmentType === 'kettlebell' ? 4 : a.equipmentType === 'dumbbell' ? 2.5 : 1,
      logWeightPerSide: false,
      isUnilateral: a.unilateral ?? false,
      isBodyweightTracked: bodyweight,
      movementPattern: a.pattern,
    },
    equipment: a.equipment,
    instructions: a.instructions,
    status: 'active',
    source: 'builtin',
    version: 1,
    updatedAt,
  };
}

// ---------- transform ----------

export interface CleanResult { payload: Json; changes: Change[]; added: string[]; deprecated: string[] }

export function clean(v9: Json): CleanResult {
  const version = (v9.version as number) + 1;
  const updatedAt = v9.updatedAt as number; // fixed on purpose: deterministic output
  const changes: Change[] = [];
  const note = (id: string, field: string, from: unknown, to: unknown, rule: string) => {
    if (!eq(from, to)) changes.push({ id, field, from, to, rule });
  };

  const out: Json[] = (v9.exercises as Json[]).map((src) => {
    const e: Json = structuredClone(src);
    const id: string = e.id;
    const before = JSON.stringify(e);

    if (NAME_FIXES[id] && e.name !== NAME_FIXES[id]) {
      note(id, 'name', e.name, NAME_FIXES[id], 'name-table');
      const withOld = uniq([...e.aliases, e.name]);
      note(id, 'aliases', e.aliases, withOld, 'name-table-alias');
      e.aliases = withOld;
      e.name = NAME_FIXES[id];
    }
    if (CATEGORY_FIXES[id]) { note(id, 'category', e.category, CATEGORY_FIXES[id], 'category-table'); e.category = CATEGORY_FIXES[id]; }
    const mf = MUSCLE_FIXES[id];
    if (mf) {
      note(id, 'muscleTargets', e.muscleTargets, mf.m, 'muscle-table');
      note(id, 'secondaryMuscleTargets', e.secondaryMuscleTargets, mf.s, 'muscle-table');
      e.muscleTargets = mf.m; e.secondaryMuscleTargets = mf.s;
    }
    // a muscle must not be both primary and secondary
    const dedup = e.secondaryMuscleTargets.filter((m: string) => !e.muscleTargets.includes(m));
    note(id, 'secondaryMuscleTargets', e.secondaryMuscleTargets, dedup, 'muscle-overlap');
    e.secondaryMuscleTargets = dedup;

    const detail = equipmentDetail(e);
    note(id, 'equipment', e.equipment, detail, 'equipment-vocab');
    e.equipment = detail;

    const mt = inferMeasurement(e);
    note(id, 'measurementType', e.measurementType, mt, 'measurement-rules');
    e.measurementType = mt;

    const md = { ...e.metadata };
    const bwTracked = mt === 'bodyweight_reps';
    note(id, 'metadata.isBodyweightTracked', md.isBodyweightTracked, bwTracked, 'bodyweight-flag');
    md.isBodyweightTracked = bwTracked;
    const uni = UNILATERAL.test(id) || md.isUnilateral === true;
    note(id, 'metadata.isUnilateral', md.isUnilateral, uni, 'unilateral-rule');
    md.isUnilateral = uni;
    if (bwTracked && md.defaultWeightIncrement !== 1) { note(id, 'metadata.defaultWeightIncrement', md.defaultWeightIncrement, 1, 'bodyweight-increment'); md.defaultWeightIncrement = 1; }
    if (mt === 'duration_only' || mt === 'distance_and_duration') { note(id, 'metadata.logWeightPerSide', md.logWeightPerSide, false, 'log-weight-per-side'); md.logWeightPerSide = false; }
    const pat = movementPattern({ id, category: e.category, muscleTargets: e.muscleTargets });
    note(id, 'metadata.movementPattern', md.movementPattern, pat, 'movement-pattern');
    md.movementPattern = pat;
    e.metadata = md;

    const add = ALIAS_ADDS[id];
    if (add) {
      const merged = uniq([...e.aliases, ...add]).filter((a) => a !== e.name);
      note(id, 'aliases', e.aliases, merged, 'alias-table');
      e.aliases = merged;
    }
    if (!e.instructions) { e.instructions = ''; delete e.instructions; }

    if (JSON.stringify(e) !== before) { e.version = (e.version ?? 1) + 1; e.updatedAt = updatedAt; }
    return e;
  });

  // merges: retire the duplicate, keep its name as an alias of the survivor
  const byId = new Map(out.map((e) => [e.id, e]));
  const deprecated: string[] = [];
  for (const [dup, keep] of Object.entries(MERGES)) {
    const d = byId.get(dup), k = byId.get(keep);
    if (!d || !k) throw new Error(`merge target missing: ${dup} -> ${keep}`);
    note(dup, 'status', d.status, 'deprecated', 'merge-duplicate');
    d.status = 'deprecated'; d.metadata = { ...d.metadata, mergedInto: keep }; d.version += 1; d.updatedAt = updatedAt;
    note(keep, 'aliases', k.aliases, uniq([...k.aliases, d.name]), 'merge-duplicate');
    k.aliases = uniq([...k.aliases, d.name]); k.version += 1; k.updatedAt = updatedAt;
    deprecated.push(dup);
  }

  // additions (ladder steps + gaps)
  const added: string[] = [];
  const addMap = new Map(ADDITIONS.map((a) => [a.id, a]));
  if (addMap.size !== ADDITIONS.length) throw new Error('duplicate addition id');
  for (const a of ADDITIONS) {
    if (byId.has(a.id)) throw new Error(`addition collides with v9: ${a.id}`);
    out.push(toBuiltin(a, version, updatedAt)); added.push(a.id);
  }
  // every ladder step must exist
  const ids = new Set(out.filter((e) => e.status === 'active').map((e) => e.id));
  for (const l of LADDERS) for (const st of l.steps) {
    if (!st.catalogId || !ids.has(st.catalogId)) throw new Error(`ladder ${l.id} step ${st.key} has no active catalog entry (${st.catalogId})`);
  }

  out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const body = JSON.stringify(out);
  const payload = {
    version, checksum: createHash('sha256').update(body).digest('hex'), updatedAt, exercises: out,
  };
  return { payload, changes, added, deprecated };
}

export function summarize(r: CleanResult) {
  const byRule: Record<string, number> = {};
  for (const c of r.changes) byRule[c.rule] = (byRule[c.rule] ?? 0) + 1;
  return { byRule, added: r.added.length, deprecated: r.deprecated.length, changes: r.changes.length };
}

function main() {
  const v9 = JSON.parse(readFileSync(IN, 'utf8'));
  delete v9.searchIndex; // server-side index; the app builds its own
  const r = clean(v9);
  const outText = JSON.stringify(r.payload, null, 1) + '\n';
  const log = {
    from: v9.version, to: r.payload.version, summary: summarize(r), added: r.added, deprecated: r.deprecated,
    note: 'Every touched entry also gets version+1 and a fixed updatedAt; metadata.movementPattern is added to every entry, so all entries are bumped.',
    merges: MERGES, changes: r.changes,
  };
  const logText = JSON.stringify(log, null, 1) + '\n';
  if (process.argv.includes('--check')) {
    const same = readFileSync(OUT, 'utf8') === outText && readFileSync(LOG, 'utf8') === logText;
    console.log(same ? 'v10 is up to date' : 'v10 is STALE: run node scripts/catalog/clean.ts');
    process.exit(same ? 0 : 1);
  }
  writeFileSync(OUT, outText);
  writeFileSync(LOG, logText);
  console.log(JSON.stringify(log.summary, null, 1), `exercises=${r.payload.exercises.length}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
