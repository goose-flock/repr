# Exercise catalog

The app ships its own exercise catalog and works without a network. The catalog is not used to program workouts directly:
the coach draws from a curated pool of movements (`src/coach/pool.ts`, see `docs/COACH.md`) that links to catalog entries
for instructions and video.

## Files

- `assets/catalog/exercises.v9.json`: the upstream snapshot (872 exercises) that the generator reads.
- `assets/catalog/exercises.v10.json`: the catalog the app bundles (`src/data/catalog/bundled.ts`), 920 active entries and
  3 deprecated ones.
- `assets/catalog/exercises.v10.changelog.json`: every field change from v9 to v10, each with the rule that made it.

v10 is produced only by `node scripts/catalog/clean.ts` (rule tables, no hand edits; `--check` fails when the file is
stale). Change a rule or a table and rerun it. The script needs Node 22.18 or newer, which strips TypeScript types.

## What the rules do

- **Measurement type.** Each entry says what is logged: weight and reps, bodyweight reps, duration only, or distance and
  duration. Push-ups, pull-ups, planks, carries and runs no longer ask for kilograms.
- **Equipment.** Free-text equipment is normalised to one vocabulary (rings, pull-up bar, bands, jump rope, and so on).
  `equipmentType` keeps its legacy values because the exercise picker filters on them.
- **Movement pattern.** `metadata.movementPattern` is derived from name rules with a muscle fallback. It is heuristic;
  a few entries may be odd.
- **Names and aliases.** One spelling per movement, with the old name kept as an alias. Ids never change.
- **Duplicates.** True duplicates are deprecated with `metadata.mergedInto` pointing at the survivor; variants that differ
  by grip or stance are kept.
- **Unilateral and bodyweight flags** are set by name rules.
- **New entries.** Gaps such as rings, handstand progressions, pistol squats, jump rope, carries and conditioning are
  filled with new entries (`source: "builtin"`, in `scripts/catalog/additions.ts`).

## Loading and upgrade

- `loader.ts` validates a catalog with zod. `loadCatalog` is local-first: cache, else bundled; it never touches the
  network. `refreshCatalog` compares versions and only downloads a higher one (see `docs/api.md`).
- `firstLaunch.ts` seeds the bundled catalog and the variant ladders when the installed catalog version is lower than the
  bundled one. Custom exercises are never overwritten.
- Ladder steps resolve to catalog ids `step:<key>`, so on upgrade existing rows are updated in place and workout history
  keeps pointing at them. References to merged duplicates are remapped to the survivor before the duplicate is retired.
- Test: `src/data/__tests__/catalog-v10.test.ts`.

## Known limits

- The shoulder muscle mapping is biased towards side delts and needs a reviewed per-exercise map.
- Old kilogram-by-reps history on exercises that became bodyweight keeps its weight and is not converted.
- Some entries have no instructions or video.
