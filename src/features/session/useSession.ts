// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Glue between the pure machine and the phone: loads the session, keeps the UI state, runs a
 * command's effects (repository writes, the rest alarm, haptics) and reloads.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import type { CheckIn } from '@/data/repo/checkin';
import type { Settings } from '@/data/repo/profile';
import type { Feel, Session, SessionSet } from '@/data/repo/session';
import type { Workout } from '@/data/repo/workout';
import { heavy, setHapticsEnabled, tick } from '@/ui';
import { finishSession } from './actions';
import { syncSessionsToNibbl } from '@/flock/nibbl';
import { nibblLink } from '@/flock/nibblLink';
import {
  buildPlan, initialUi, isDoubleTap, step,
  type Command, type Effect, type Plan, type UiState,
} from './machine';
import { alarm } from './restNotifier';
import { getRestCard } from './restCard';
import { useRepos } from './useRepos';
import type { DisplayUnits } from './values';

export interface Loaded {
  session: Session;
  workout: Workout | null;
  settings: Settings;
  last: Record<string, SessionSet[]>;
  /** No finished session exists yet: the edit hint shows. */
  firstEver: boolean;
  /** The check-ins stored for this session (the coach's per-exercise taps). */
  checkIns: CheckIn[];
}

const KEEP_AWAKE_TAG = 'repr-session';

/**
 * Rest, lap, interval, skip and reorder state of sessions that were left with Android back or a tab
 * switch, so Continue picks up where it was. Times are absolute, so a rest that ran on meanwhile is
 * simply over. Memory only: a killed app starts the session without a timer (the alarm still fires).
 */
const carried = new Map<string, UiState>();

export function useSession(sessionId: string) {
  const repos = useRepos();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [missing, setMissing] = useState(false);
  const [ui, setUi] = useState<UiState>(() => carried.get(sessionId) ?? initialUi);
  const [now, setNow] = useState(() => Date.now());

  const uiRef = useRef<UiState>(carried.get(sessionId) ?? initialUi);
  const lastTapAt = useRef<number | null>(null);
  const closed = useRef(false);
  const planRef = useRef<Plan | null>(null);
  const loadedRef = useRef<Loaded | null>(null);
  const busy = useRef(false);
  const cache = useRef<{ workout?: Workout | null; last: Record<string, SessionSet[]>; firstEver?: boolean }>({ last: {} });

  const load = useCallback(async () => {
    if (!repos) return;
    const session = await repos.sessions.get(sessionId);
    if (!session) {
      setMissing(true);
      return;
    }
    const c = cache.current;
    if (c.workout === undefined) c.workout = session.workoutId ? await repos.workouts.get(session.workoutId) : null;
    if (c.firstEver === undefined) c.firstEver = (await repos.sessions.list({ limit: 1 })).length === 0;
    for (const x of session.exercises) {
      if (!(x.exerciseId in c.last)) c.last[x.exerciseId] = await repos.sessions.lastSessionSets(x.exerciseId, sessionId);
    }
    const settings = await repos.profile.getSettings();
    const checkIns = session.coachPlan ? await repos.checkIns.list({ sessionId }) : [];
    const next: Loaded = { session, workout: c.workout ?? null, settings, last: c.last, firstEver: c.firstEver, checkIns };
    loadedRef.current = next;
    setLoaded(next);
  }, [repos, sessionId]);

  useEffect(() => {
    // load() sets state only after its awaits: this is subscribing to the database, not a cascade
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const units: DisplayUnits = useMemo(
    () => ({ weight: loaded?.settings.weightUnit ?? 'kg', distance: loaded?.settings.distanceUnit ?? 'km' }),
    [loaded?.settings.weightUnit, loaded?.settings.distanceUnit],
  );

  const plan = useMemo<Plan | null>(
    () =>
      loaded
        ? buildPlan(loaded.session, { workout: loaded.workout, defaultRestSec: loaded.settings.defaultRestSec, order: ui.order })
        : null,
    [loaded, ui.order],
  );
  useEffect(() => {
    planRef.current = plan;
  }, [plan]);

  const runEffects = useCallback(
    async (effects: Effect[]) => {
      if (!repos) return;
      for (const e of effects) {
        switch (e.type) {
          case 'completeSet':
            await repos.sessions.completeSet(e.setId, e.patch);
            break;
          case 'uncompleteSet':
            await repos.sessions.uncompleteSet(e.setId);
            break;
          case 'updateSet':
            await repos.sessions.updateSet(e.setId, e.patch);
            break;
          case 'scheduleAlarm':
            void alarm.schedule(e.at, e.title, e.body);
            if (e.card) getRestCard().show({ ...e.card, sessionId });
            break;
          case 'cancelAlarm':
            void alarm.cancel();
            getRestCard().hide();
            break;
          case 'tick':
            tick();
            break;
          case 'heavy':
            heavy();
            break;
        }
      }
    },
    [repos, sessionId],
  );

  const send = useCallback(
    async (cmd: Command) => {
      const l = loadedRef.current;
      const p = planRef.current;
      if (!l || !p) return;
      // A write and the reload after it are in flight, so the plan is about to change: a second log or
      // timer tick would act on stale data. A tap on the heels of another is a double tap.
      if (busy.current && (cmd.type === 'log' || cmd.type === 'tick' || cmd.type === 'startInterval' || cmd.type === 'startHold')) return;
      if (cmd.type === 'log' || cmd.type === 'startInterval' || cmd.type === 'startHold') {
        const t = Date.now();
        if (isDoubleTap(lastTapAt.current, t)) return;
        lastTapAt.current = t;
      }
      const r = step({ plan: p, settings: l.settings, units }, uiRef.current, cmd);
      if (r.ui !== uiRef.current) {
        uiRef.current = r.ui;
        setUi(r.ui);
      }
      if (!r.effects.length) return;
      busy.current = true;
      try {
        await runEffects(r.effects);
        await load();
      } finally {
        busy.current = false;
      }
    },
    [load, runEffects, units],
  );

  // settings that act on the whole screen
  useEffect(() => {
    if (!loaded) return;
    setHapticsEnabled(loaded.settings.haptics);
  }, [loaded]);
  // Ask for the notification permission once the session opens (with a line of context first), so the system prompt never
  // lands over a rest timer or its Undo bar.
  const wantsAlarm = loaded ? loaded.settings.restTimerNotification : false;
  const sessionOpen = loaded !== null;
  useEffect(() => {
    if (wantsAlarm && sessionOpen) void alarm.warmUp().catch(() => {});
  }, [wantsAlarm, sessionOpen]);
  const keepAwake = loaded ? loaded.settings.keepAwake : true;
  useEffect(() => {
    if (!keepAwake) return;
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    return () => {
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    };
  }, [keepAwake]);

  // the clock: fast while something counts down, slow otherwise (the session timer still ticks)
  const timing = ui.rest !== null || ui.interval !== null || ui.hold !== null || ui.lap !== null;
  useEffect(() => {
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (uiRef.current.rest || uiRef.current.interval || uiRef.current.hold) void send({ type: 'tick', now: n });
    }, timing ? 250 : 1000);
    return () => clearInterval(t);
  }, [timing, send]);

  // coming back from the background: catch up straight away
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      const n = Date.now();
      setNow(n);
      void send({ type: 'tick', now: n });
    });
    return () => sub.remove();
  }, [send]);

  /** The slab was tapped a moment ago: the slab that replaced it (Finish after the last set) is not meant by that tap. */
  const justTapped = useCallback(() => isDoubleTap(lastTapAt.current, Date.now()), []);

  const close = useCallback(() => {
    closed.current = true;
    carried.delete(sessionId);
    void alarm.cancel();
    getRestCard().hide();
  }, [sessionId]);

  const finishing = useRef(false);
  const finish = useCallback(async () => {
    // once is enough: a second tap on Finish must not stamp the session again
    if (!repos || finishing.current || closed.current) return null;
    finishing.current = true;
    try {
      close();
      const result = await finishSession(repos, sessionId);
      // tell Nibbl in the background (quiet, and only when it is installed); the screen never waits for it
      if (result.kind === 'finished') void syncSessionsToNibbl({ repos, link: nibblLink, kv: repos.localKv }, Date.now()).catch(() => {});
      return result;
    } catch (e) {
      closed.current = false;
      throw e;
    } finally {
      finishing.current = false;
    }
  }, [repos, sessionId, close]);

  const discard = useCallback(async () => {
    if (!repos) return;
    close();
    await repos.sessions.discard(sessionId);
  }, [repos, sessionId, close]);

  // Leaving the screen (Android back, another tab) keeps the session going: the timers are remembered
  // and the rest alarm stays scheduled, so Continue comes back to the same rest.
  useEffect(
    () => () => {
      if (closed.current) return;
      carried.set(sessionId, { ...uiRef.current, undo: null });
    },
    [sessionId],
  );

  /** A coached session's per-exercise tap (too easy, right, too hard, pain). The same exercise again changes its mind, not a second row. */
  const saveExerciseFeel = useCallback(
    async (sessionExerciseId: string, feel: Feel, painArea?: string) => {
      if (!repos) return;
      const prev = loadedRef.current?.checkIns.find((c) => c.scope === 'exercise' && c.sessionExerciseId === sessionExerciseId);
      await repos.checkIns.add({ id: prev?.id, scope: 'exercise', sessionId, sessionExerciseId, feel, painArea });
      await load();
    },
    [repos, sessionId, load],
  );

  /** "Stop this exercise": its unlogged sets go; what was logged stays. */
  const stopExercise = useCallback(
    async (sessionExerciseId: string) => {
      const p = planRef.current;
      if (!repos || !p) return;
      for (const sl of p.slots) {
        if (sl.exerciseRowId === sessionExerciseId && !sl.done) await repos.sessions.removeSet(sl.setId);
      }
      await load();
    },
    [repos, load],
  );

  /** Spend the one-time "tap a number" hint for good. */
  const markEditHintSeen = useCallback(async () => {
    if (!repos || loadedRef.current?.settings.editHintSeen !== false) return;
    await repos.profile.setSetting('editHintSeen', true);
    await load();
  }, [repos, load]);

  return {
    repos, loaded, plan, ui, now, units, missing, send, reload: load, finish, discard, justTapped, markEditHintSeen, saveExerciseFeel, stopExercise,
  };
}
