// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useMemo, useState } from 'react';
import { BackHandler, Pressable, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Body, Figure, Label, Screen, SetRow, WeekStrip, useTheme } from '../../ui';
import { BackIcon } from '@goose/ui-native';
import { fontFamily } from '@goose/tokens';
import type { Session } from '../../data/repo/session';
import { formatNumber } from '@goose/ui-native/logic';
import { runName } from '../../coach/ext/describe';
import type { RunPlan } from '../../coach/types';
import { formatDuration, groupByWeek, runRows, shortDate, toDisplayWeight, fmt, type HistorySession } from './logic';
import { useHistoryData } from './useHistoryData';
import type { Units } from './exerciseStats';

function toRow(s: Session): HistorySession {
  return {
    id: s.id,
    name: s.name,
    startedAt: s.startedAt,
    durationSec: s.durationSec,
    prCount: s.prs.length,
    setCount: s.exercises.reduce((n, x) => n + x.sets.filter((z) => z.completedAt !== undefined).length, 0),
    source: s.source,
  };
}

export function HistoryScreen() {
  const data = useHistoryData();
  const [openId, setOpenId] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const weeks = useMemo(
    () => groupByWeek([...data.sessions.map(toRow), ...runRows(data.runs, (p) => (p ? runName(p as RunPlan) : 'Run'))], now),
    [data.sessions, data.runs, now],
  );
  const open = openId ? data.sessions.find((s) => s.id === openId) : undefined;

  // The detail is a view inside this tab, so Android back has to close it before it leaves the tab.
  useFocusEffect(
    useCallback(() => {
      if (!openId) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setOpenId(null);
        return true;
      });
      return () => sub.remove();
    }, [openId]),
  );

  if (open) return <SessionView session={open} units={data.units} onBack={() => setOpenId(null)} />;

  return (
    <Screen scroll>
      <View style={{ paddingTop: 16, paddingBottom: 8 }}>
        <Body size="title">History</Body>
      </View>
      {data.loading ? (
        <Body tone="ink3">Loading</Body>
      ) : data.error ? (
        <Body tone="warn">Could not load history. {data.error}</Body>
      ) : weeks.length === 0 ? (
        <Body tone="ink2">Nothing logged yet. Your finished sessions appear here, a week at a time.</Body>
      ) : (
        weeks.map((w) => (
          <View key={w.weekStart} style={{ marginTop: 24 }}>
            <Label>{w.label}</Label>
            <View style={{ marginTop: 12, marginBottom: 8 }}>
              <WeekStrip days={w.days} />
            </View>
            {w.sessions.map((s) => (
              <SessionLine key={s.id} s={s} units={data.units} onPress={() => setOpenId(s.id)} />
            ))}
          </View>
        ))
      )}
    </Screen>
  );
}

function SessionLine({ s, units, onPress }: { s: HistorySession; units: Units; onPress: () => void }) {
  const { palette } = useTheme();
  const dist = s.run && s.run.distanceM > 0 ? `${formatNumber(s.run.distanceM / (units.distance === 'mi' ? 1609.344 : 1000))} ${units.distance}` : null;
  const bits = [shortDate(s.startedAt), s.durationSec ? formatDuration(s.durationSec) : null, s.run ? dist : `${s.setCount} ${s.setCount === 1 ? 'set' : 'sets'}`].filter(Boolean);
  return (
    <Pressable
      accessibilityRole={s.run ? undefined : 'button'}
      disabled={!!s.run}
      accessibilityLabel={`${s.name}, ${bits.join(', ')}${s.prCount ? `, ${s.prCount} PR` : ''}`}
      onPress={onPress}
      style={{ minHeight: 56, justifyContent: 'center', borderTopWidth: 1, borderTopColor: palette.hair2 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flexShrink: 1 }}>
          <Body numberOfLines={1}>{s.name}</Body>
          <Body size="secondary" tone="ink3">
            {bits.join(' · ')}
            {s.source !== 'app' && !s.run ? ` · ${s.source}` : ''}
          </Body>
        </View>
        {s.prCount > 0 && (
          <View style={{ backgroundColor: palette.invBg, paddingHorizontal: 8, height: 24, justifyContent: 'center', marginLeft: 12 }}>
            <Text style={{ fontFamily: fontFamily.labelSemiBold, fontSize: 11, letterSpacing: 0.9, color: palette.invFg }}>
              {s.prCount} PR
            </Text>
          </View>
        )}
      </View>
    </Pressable>
  );
}

/** Read only: what was done, set by set. */
function SessionView({ session, units, onBack }: { session: Session; units: Units; onBack: () => void }) {
  const router = useRouter();
  const { palette } = useTheme();
  const prSets = new Set(session.prs.map((p) => p.sessionSetId).filter(Boolean));
  return (
    <Screen scroll>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back to History"
        onPress={onBack}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}
      >
        <BackIcon color={palette.ink2} />
        <Label tone="ink2">History</Label>
      </Pressable>
      <Body size="title">{session.name}</Body>
      <Body size="secondary" tone="ink3">
        {[shortDate(session.startedAt), session.durationSec ? formatDuration(session.durationSec) : null, session.source !== 'app' ? session.source : null]
          .filter(Boolean)
          .join(' · ')}
      </Body>
      {session.exercises.map((x) => (
        <View key={x.id} style={{ marginTop: 24 }}>
          <Pressable accessibilityRole="link" accessibilityLabel={`${x.exerciseName} detail`} onPress={() => router.push(`/exercise/${x.exerciseId}`)} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Body strong>{x.exerciseName}</Body>
          </Pressable>
          {x.sets
            .filter((z) => z.completedAt !== undefined)
            .map((z, i, done) => {
              const p = setParts(x.measurementType, z, units);
              // warm-ups are W, work sets count from 1
              const index = z.kind === 'warmup' ? 'W' : String(done.slice(0, i + 1).filter((y) => y.kind !== 'warmup').length);
              return <SetRow key={z.id} index={index} state="done" value={p.value} unit={p.unit} times={p.times} note={prSets.has(z.id) ? 'PR' : z.kind === 'warmup' ? 'warm-up' : undefined} />;
            })}
        </View>
      ))}
      {session.exercises.length === 0 && (
        <Figure value="0" unit="sets" size="list" color={palette.ink3} />
      )}
    </Screen>
  );
}

function setParts(mt: string, z: Session['exercises'][number]['sets'][number], u: Units): { value: string; unit?: string; times?: string } {
  switch (mt) {
    case 'weight_and_reps':
      return { value: fmt(toDisplayWeight(z.weightKg ?? 0, u.weight)), unit: u.weight, times: String(z.reps ?? 0) };
    case 'bodyweight_reps':
      return z.addedLoadKg
        ? { value: `+${fmt(toDisplayWeight(z.addedLoadKg, u.weight))}`, unit: u.weight, times: String(z.reps ?? 0) }
        : { value: 'BW', times: String(z.reps ?? 0) };
    case 'distance_and_duration':
      return {
        value: formatNumber((z.distanceM ?? 0) / (u.distance === 'mi' ? 1609.344 : 1000)),
        unit: u.distance,
        times: z.durationSec ? formatDuration(z.durationSec) : undefined,
      };
    default:
      return { value: formatDuration(z.durationSec ?? 0) };
  }
}
