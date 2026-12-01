// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import type { Session } from '../../data/repo/session';
import type { Units } from './exerciseStats';
import { useRepos } from './useRepos';

export interface HistoryData {
  /** Completed sessions, newest first, with exercises and sets. */
  sessions: Session[];
  /** Runs reported to the coach (kv `coach.runs`), newest first. Empty when the screen asks for one exercise. */
  runs: HistoryRun[];
  units: Units;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

export interface HistoryRun { at: number; durationSec: number; distanceM?: number; planned?: { kind: string; modality?: string } }

const LIMIT = 200;

/** Tolerant read of kv `coach.runs`: a bad row is skipped, never a crash. */
function readRuns(raw: unknown): HistoryRun[] {
  if (!Array.isArray(raw)) return [];
  const out: HistoryRun[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    if (!r || typeof r.at !== 'number' || typeof r.durationSec !== 'number') continue;
    const planned = r.planned as { kind?: unknown; modality?: unknown } | undefined;
    out.push({
      at: r.at,
      durationSec: r.durationSec,
      ...(typeof r.distanceM === 'number' && r.distanceM > 0 ? { distanceM: r.distanceM } : {}),
      ...(planned && typeof planned.kind === 'string' ? { planned: { kind: planned.kind, ...(typeof planned.modality === 'string' ? { modality: planned.modality } : {}) } } : {}),
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

/**
 * Loads the recent completed sessions in full (four queries, not one per session), or only those with
 * one exercise. It reloads whenever its screen comes back into focus, since tabs stay mounted.
 */
export function useHistoryData(o: { exerciseId?: string } = {}): HistoryData {
  const exerciseId = o.exerciseId;
  const repos = useRepos();
  const [state, setState] = useState<{ sessions: Session[]; runs: HistoryRun[]; units: Units; loading: boolean; error: string | null }>({
    sessions: [],
    runs: [],
    units: { weight: 'kg', distance: 'km' },
    loading: true,
    error: null,
  });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (!repos) return;
    let live = true;
    (async () => {
      const [full, settings, rawRuns] = await Promise.all([
        repos.sessions.recent({ limit: LIMIT, exerciseId }),
        repos.profile.getSettings(),
        exerciseId ? Promise.resolve([]) : repos.kv.get<unknown>('coach.runs', []).catch(() => []),
      ]);
      if (!live) return;
      setState({
        sessions: full,
        runs: readRuns(rawRuns),
        units: { weight: settings.weightUnit, distance: settings.distanceUnit },
        loading: false,
        error: null,
      });
    })().catch((e) => live && setState((s) => ({ ...s, loading: false, error: String(e?.message ?? e) })));
    return () => {
      live = false;
    };
  }, [repos, tick, exerciseId]);

  // Tabs stay mounted: a session finished, an import or an erase must show the next time you look.
  // The first focus is the mount's own load, so it is skipped.
  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (first.current) first.current = false;
      else reload();
    }, [reload]),
  );

  return { ...state, reload };
}
