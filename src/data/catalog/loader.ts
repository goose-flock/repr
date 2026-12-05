// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { z } from 'zod';
import { SearchIndex } from './search';
import type { CatalogExercise, CatalogPayload, CatalogVersion } from './types';

export const DEFAULT_API_BASE = 'https://repr-api.gooseapps.eu';

const exerciseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().default('other'),
  muscleTargets: z.array(z.string()).default([]),
  secondaryMuscleTargets: z.array(z.string()).default([]),
  aliases: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  measurementType: z.string().default('weight_and_reps'),
  equipmentType: z.string().default('none'),
  metadata: z
    .object({
      isUnilateral: z.boolean().optional(),
      logWeightPerSide: z.boolean().optional(),
      defaultWeightIncrement: z.number().optional(),
      isBodyweightTracked: z.boolean().optional(),
      movementPattern: z.string().optional(),
      mergedInto: z.string().optional(),
    })
    .default({}),
  equipment: z.string().optional(),
  steps: z.array(z.string()).optional(),
  cues: z.array(z.string()).optional(),
  videoUrl: z.string().optional(),
  status: z.string().default('active'),
  source: z.string().default('built-in'),
  version: z.number().default(1),
  updatedAt: z.number().default(0),
});

const payloadSchema = z.object({
  version: z.number().int().nonnegative(),
  checksum: z.string().nullable().default(null),
  updatedAt: z.number().default(0),
  exercises: z.array(exerciseSchema),
});

const versionSchema = z.object({
  version: z.number().int().nonnegative(),
  checksum: z.string().nullable().default(null),
  updatedAt: z.number().default(0),
});

/** Validate a raw download body. The server's searchIndex field is ignored; we build our own. */
export function parseCatalog(raw: unknown): CatalogPayload {
  const p = payloadSchema.parse(raw);
  return { ...p, exercises: p.exercises as CatalogExercise[] };
}

export function parseVersion(raw: unknown): CatalogVersion {
  return versionSchema.parse(raw);
}

export class Catalog {
  readonly index: SearchIndex;
  constructor(readonly payload: CatalogPayload) {
    this.index = new SearchIndex(payload.exercises);
  }
  get version(): number {
    return this.payload.version;
  }
  get exercises(): CatalogExercise[] {
    return this.payload.exercises;
  }
  get(id: string) {
    return this.index.get(id);
  }
  search = (q: Parameters<SearchIndex['search']>[0]) => this.index.search(q);
}

export interface CatalogCache {
  read(): Promise<unknown | null>;
  write(payload: CatalogPayload): Promise<void>;
}

export type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface LoadOptions {
  /** Persisted copy (expo-file-system / sqlite), optional. */
  cache?: CatalogCache;
  /** Catalog shipped in the app (assets/catalog/exercises.v*.json). Used when the cache is empty or corrupt. */
  bundled: () => unknown;
}

/** Local-first load: cache, else bundled. Never touches the network. */
export async function loadCatalog(opts: LoadOptions): Promise<Catalog> {
  if (opts.cache) {
    try {
      const raw = await opts.cache.read();
      if (raw) return new Catalog(parseCatalog(raw));
    } catch {
      // corrupt cache: fall through to bundled
    }
  }
  return new Catalog(parseCatalog(opts.bundled()));
}

export type RefreshResult =
  | { status: 'up-to-date'; version: number }
  | { status: 'updated'; version: number; catalog: Catalog }
  | { status: 'offline'; error: string };

/**
 * Background refresh stub: GET /exercise-library/version, and only when the
 * server version is newer, GET /exercise-library/download, validate, persist.
 * Never throws; the caller keeps its current catalog on anything but 'updated'.
 */
export async function refreshCatalog(
  current: Catalog,
  opts: { fetch: FetchLike; cache?: CatalogCache; apiBase?: string },
): Promise<RefreshResult> {
  const base = opts.apiBase ?? DEFAULT_API_BASE;
  try {
    const vRes = await opts.fetch(`${base}/exercise-library/version`);
    if (!vRes.ok) return { status: 'offline', error: `version ${vRes.status}` };
    const remote = parseVersion(await vRes.json());
    if (remote.version <= current.version) return { status: 'up-to-date', version: current.version };
    const dRes = await opts.fetch(`${base}/exercise-library/download`);
    if (!dRes.ok) return { status: 'offline', error: `download ${dRes.status}` };
    const payload = parseCatalog(await dRes.json());
    if (payload.exercises.length === 0) return { status: 'offline', error: 'empty catalog' };
    await opts.cache?.write(payload);
    return { status: 'updated', version: payload.version, catalog: new Catalog(payload) };
  } catch (e) {
    return { status: 'offline', error: e instanceof Error ? e.message : String(e) };
  }
}
