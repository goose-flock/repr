// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import { bundledCatalog, BUNDLED_CATALOG_VERSION } from '../catalog/bundled';
import { Catalog, loadCatalog, parseCatalog, refreshCatalog } from '../catalog/loader';
import { LADDERS, findLadders, neighbours } from '../catalog/ladders';

const catalog = new Catalog(parseCatalog(bundledCatalog()));

describe('loader', () => {
  it('parses the bundled snapshot', () => {
    expect(catalog.version).toBe(BUNDLED_CATALOG_VERSION);
    expect(catalog.exercises.length).toBeGreaterThan(800);
    expect(catalog.index.size).toBe(catalog.exercises.filter((e) => e.status === 'active').length);
  });
  it('rejects malformed payloads', () => {
    expect(() => parseCatalog({ version: 1 })).toThrow();
  });
  it('falls back to bundled when the cache is corrupt', async () => {
    const c = await loadCatalog({ cache: { read: async () => ({ junk: true }), write: async () => {} }, bundled: bundledCatalog });
    expect(c.version).toBe(BUNDLED_CATALOG_VERSION);
  });
  it('prefers a valid cache', async () => {
    const small = { version: 99, checksum: null, updatedAt: 1, exercises: [{ id: 'x', name: 'X' }] };
    const c = await loadCatalog({ cache: { read: async () => small, write: async () => {} }, bundled: bundledCatalog });
    expect(c.version).toBe(99);
    expect(c.exercises).toHaveLength(1);
  });
});

describe('refresh', () => {
  const res = (body: unknown, ok = true) => async () => ({ ok, status: ok ? 200 : 500, json: async () => body });
  it('is up to date when versions match', async () => {
    const r = await refreshCatalog(catalog, { fetch: res({ version: catalog.version, checksum: null, updatedAt: 0 }) });
    expect(r.status).toBe('up-to-date');
  });
  it('downloads and caches a newer version', async () => {
    let written = 0;
    const fetch = async (url: string) =>
      url.endsWith('/version')
        ? { ok: true, status: 200, json: async () => ({ version: 100, checksum: null, updatedAt: 0 }) }
        : { ok: true, status: 200, json: async () => ({ version: 100, checksum: null, updatedAt: 0, exercises: [{ id: 'a', name: 'A' }] }) };
    const r = await refreshCatalog(catalog, { fetch, cache: { read: async () => null, write: async () => { written = 1; } } });
    expect(r.status).toBe('updated');
    expect(written).toBe(1);
  });
  it('never throws when offline', async () => {
    const r = await refreshCatalog(catalog, { fetch: async () => { throw new Error('net'); } });
    expect(r).toEqual({ status: 'offline', error: 'net' });
  });
});

describe('search', () => {
  const top = (text: string, n = 5) => catalog.search({ text, limit: n }).map((h) => h.exercise.id);
  it('finds by name, joined and spaced forms', () => {
    expect(top('pushups')[0]).toBe('pushups');
    expect(top('push up', 60)).toContain('pushups');
    expect(top('push-ups', 60)).toContain('pushups');
  });
  it('finds by prefix and multiple tokens', () => {
    expect(top('barbell bench')).toContain('barbell-bench-press');
    expect(top('deadl', 40)).toContain('barbell-deadlift');
    expect(top('ring dip')[0]).toBe('ring-dips');
  });
  it('exact name outranks partial', () => {
    expect(top('plank')[0]).toBe('plank');
  });
  it('filters by muscle and equipment', () => {
    const hits = catalog.search({ muscle: 'quads', equipment: 'barbell', limit: 200 });
    expect(hits.length).toBeGreaterThan(5);
    for (const h of hits) {
      expect(h.exercise.equipmentType).toBe('barbell');
      expect([...h.exercise.muscleTargets, ...h.exercise.secondaryMuscleTargets]).toContain('quads');
    }
  });
  it('combines text with a muscle filter', () => {
    const hits = catalog.search({ text: 'curl', muscle: 'biceps' });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.exercise.name.toLowerCase().includes('curl'))).toBe(true);
  });
  it('returns nothing for nonsense and is fast', () => {
    expect(top('zzzzqqq')).toEqual([]);
    const t = performance.now();
    for (let i = 0; i < 50; i++) catalog.search({ text: 'dumbbell press' });
    expect((performance.now() - t) / 50).toBeLessThan(25);
  });
  it('exposes filters and exact lookup', () => {
    expect(catalog.index.muscles()).toContain('lats');
    expect(catalog.index.equipmentTypes()).toContain('kettlebell');
    expect(catalog.index.findByName('Chin Up')?.id).toBe('chin-up');
  });
});

describe('ladders', () => {
  it('has the required families', () => {
    expect(LADDERS.length).toBeGreaterThanOrEqual(5);
    const last = (id: string) => LADDERS.find((l) => l.id === id)!.steps.at(-1)!.key;
    expect(last('push-to-handstand-push')).toBe('handstand-push-up');
    expect(last('pull-to-muscle-up')).toBe('ring-muscle-up');
    expect(last('squat-to-pistol')).toBe('pistol-squat');
  });
  it('references only real catalog ids, with unique step keys', () => {
    for (const l of LADDERS) {
      const keys = new Set<string>();
      for (const st of l.steps) {
        expect(keys.has(st.key)).toBe(false);
        keys.add(st.key);
        if (st.catalogId) expect(catalog.get(st.catalogId), `${l.id}/${st.key}`).toBeDefined();
      }
    }
  });
  it('finds ladders and neighbours', () => {
    expect(findLadders('pullups')[0]!.ladder.id).toBe('pull-to-muscle-up');
    const n = neighbours('pull-to-muscle-up', 'pull-up')!;
    expect(n.easier!.key).toBe('chin-up');
    expect(n.harder!.key).toBe('chest-to-bar-pull-up');
  });
});
