# Exercise catalog

The app ships its own exercise catalog and works without a network. The catalog is not used to program workouts directly:
the coach draws from a curated pool of movements (`src/coach/pool.ts`, see `docs/COACH.md`) that links to catalog entries
for steps, cues and video.

## Files

- `assets/catalog/exercises.v11.json`: the catalog the app bundles (`src/data/catalog/bundled.ts`), 920 active entries and
  3 deprecated ones.
- `assets/catalog/exercises.v11.changelog.json`: every field change from v10 to v11, each with the rule that made it, and
  the 47 entries we have no text for.
- `scripts/catalog/data/`: our step and cue texts and the vetted muscle corrections that v11 was built from.

v11 is produced by `node scripts/catalog/clean.ts --from <exercises.v10.json>` from the data files above (no hand edits).
The v9 and v10 files are no longer in the tree because they carried the old copied instruction text; v10 is in git history
(`git show 459a118:assets/catalog/exercises.v10.json`). The script needs Node 22.18 or newer, which strips TypeScript types.

## v11: steps and cues

Each active entry has `steps` (3 to 5, our own words) and `cues` (3 short form cues), except 47 entries we could not write
yet; those show nothing. The old `instructions` field is gone from every entry. In the database `steps` and `cues` are in
the exercise's `metadata`; the `instructions` column stays for ladder-step notes and custom text, and the seed clears it on
built-in catalog entries. 132 entries also got corrected primary and secondary muscles.

The rules below describe how v10 was built from the upstream v9 snapshot.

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
  filled with new entries (`source: "builtin"`, they are part of the v10 data that v11 starts from).

## Loading and upgrade

- `loader.ts` validates a catalog with zod. `loadCatalog` is local-first: cache, else bundled; it never touches the
  network. `refreshCatalog` compares versions and only downloads a higher one (see `docs/api.md`).
- `firstLaunch.ts` seeds the bundled catalog and the variant ladders when the installed catalog version is lower than the
  bundled one. Custom exercises are never overwritten.
- Ladder steps resolve to catalog ids `step:<key>`, so on upgrade existing rows are updated in place and workout history
  keeps pointing at them. References to merged duplicates are remapped to the survivor before the duplicate is retired.
- Version 11 reaches existing installs through that same check: `BUNDLED_CATALOG_VERSION` is 11, installs that hold 10
  re-seed on the next launch, and the seed overwrites steps, cues, muscles and clears the old `instructions` text.
- Test: `src/data/__tests__/catalog-v11.test.ts`.

## Known limits

- The shoulder muscle mapping is biased towards side delts and needs a reviewed per-exercise map.
- Old kilogram-by-reps history on exercises that became bodyweight keeps its weight and is not converted.
- 47 entries have no steps or cues, and some have no video.
