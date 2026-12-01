// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Body, Egg, Figure, Label, Screen, Segmented, useTheme } from '../../ui';
import { BackIcon } from '@goose/ui-native';
import type { Exercise, LadderView } from '../../data/repo/exercise';
import type { PrType } from '../../data/repo/pr';
import type { SessionPr } from '../../data/repo/session';
import { bestSet, buildChart, change, formatMetric, lastDone, samplesFor, sessionCount, trendKinds, trendLabel, WEEKS } from './exerciseStats';
import { TrendChart } from './TrendChart';
import { fmt, ladderRungs, shortDate, signed, type Rung } from './logic';
import { useHistoryData } from './useHistoryData';
import { useRepos } from './useRepos';

export function ExerciseDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const repos = useRepos();
  const data = useHistoryData({ exerciseId: id });
  const { palette } = useTheme();
  const [exercise, setExercise] = useState<Exercise | null>(null);
  const [ladder, setLadder] = useState<LadderView | null>(null);
  const [prs, setPrs] = useState<SessionPr[]>([]);
  const [kind, setKind] = useState<PrType | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    if (!repos || !id) return;
    let live = true;
    (async () => {
      const [ex, lad, rec] = await Promise.all([repos.exercises.get(id), repos.exercises.ladderOf(id), repos.sessions.exerciseRecords(id)]);
      if (!live) return;
      setExercise(ex ?? null);
      setLadder(lad);
      setPrs(rec.prs);
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [repos, id]);

  const { samples, mt } = useMemo(() => samplesFor(data.sessions, id ?? ''), [data.sessions, id]);
  const kinds = mt ? trendKinds(mt, samples) : [];
  const active = kind && kinds.includes(kind) ? kind : kinds[0];
  const chart = mt && active ? buildChart(mt, samples, active, data.units, now) : null;
  const best = mt ? bestSet(mt, samples, data.units) : null;
  const delta = chart ? change(chart) : null;

  const back = (
    <Pressable accessibilityRole="button" accessibilityLabel="Back to History" onPress={() => (router.canGoBack() ? router.back() : router.replace('/history'))} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
      <BackIcon color={palette.ink2} />
      <Label tone="ink2">History</Label>
    </Pressable>
  );

  if (!exercise) {
    return (
      <Screen>
        {back}
        <Body tone="ink3">{repos && !data.loading ? 'Exercise not found.' : 'Loading'}</Body>
      </Screen>
    );
  }

  const sub = [exercise.category, exercise.equipmentType, ladder ? 'variant ladder' : data.units.weight].filter(Boolean).join(' · ');
  const rungs = ladder ? ladderRungs(ladder.steps, ladder.position) : [];

  return (
    <Screen scroll>
      {back}
      <Body size="title">{exercise.name}</Body>
      <Body size="secondary" tone="ink3">{sub}</Body>

      {best ? (
        <View style={{ paddingTop: 18, paddingBottom: 14 }}>
          <Label>Best set</Label>
          <View style={{ marginVertical: 10 }}>
            <Figure value={best.value} unit={best.unit} times={best.times} size="current" fit />
          </View>
          <Body size="secondary" tone="ink3">{best.caption}</Body>
        </View>
      ) : (
        <View style={{ paddingVertical: 18 }}>
          <Body tone="ink2">No sets logged for this exercise yet.</Body>
        </View>
      )}

      {chart && !chart.empty && active && (
        <View>
          <Label>{trendLabel(active)} · last {WEEKS} weeks{chart.unit && active !== 'reps' ? ` · ${chart.unit}` : ''}</Label>
          {kinds.length > 1 && (
            <View style={{ marginTop: 8 }}>
              <Segmented options={kinds.map((k) => ({ value: k, label: trendLabel(k) }))} value={active} onChange={setKind} accessibilityLabel="Chart metric" />
            </View>
          )}
          <View style={{ marginTop: 8 }}>
            <TrendChart
              chart={chart}
              label={`${trendLabel(active)} per week: ${chart.slots.map((s) => (s.value === null ? 'none' : fmt(s.value))).join(', ')} ${chart.unit}. Axis ${chart.axis.lo} to ${chart.axis.hi}.`}
            />
          </View>
          <View style={{ marginTop: 4 }}>
            {delta !== null && <Row left={`${WEEKS} weeks`} right={`${signed(delta)}${chart.unit ? ` ${chart.unit}` : ''}`} />}
            <Row left="Sessions" right={String(sessionCount(samples, now))} />
          </View>
        </View>
      )}

      {ladder && rungs.length > 1 && (
        <View style={{ marginTop: 24 }}>
          <Label>{`Rung ${ladder.position + 1} of ${ladder.steps.length}`}</Label>
          <View style={{ marginTop: 8 }}>
            {rungs.map((r) => (
              <RungRow key={r.exerciseId} rung={r} sub={rungSub(r, data.sessions)} onPress={r.state === 'now' ? undefined : () => router.push(`/exercise/${r.exerciseId}`)} />
            ))}
          </View>
        </View>
      )}

      {prs.length > 0 && (
        <View style={{ marginTop: 24 }}>
          <Label>Personal records</Label>
          <View style={{ marginTop: 4 }}>
            {prs.slice(0, 12).map((p) => (
              <Row key={p.id} left={`${prName(p.type)} · ${shortDate(p.achievedAt)}`} right={formatMetric(p.type, p.value, data.units)} />
            ))}
          </View>
        </View>
      )}
    </Screen>
  );

  function rungSub(r: Rung, sessions: typeof data.sessions): string {
    if (r.state === 'fut') return String(r.number);
    const d = lastDone(sessions, r.exerciseId);
    if (!d) return String(r.number);
    const sets = d.reps !== null ? `${d.sets} × ${d.reps}` : `${d.sets} sets`;
    return `${sets} · ${shortDate(d.t)}`;
  }
}

function prName(t: PrType): string {
  switch (t) {
    case 'weight': return 'Heaviest';
    case 'e1rm': return 'e1RM';
    case 'volume': return 'Volume';
    case 'reps': return 'Reps';
    case 'duration': return 'Longest';
    case 'distance': return 'Distance';
    case 'pace': return 'Pace';
    default: return t;
  }
}

function Row({ left, right }: { left: string; right: string }) {
  const { palette } = useTheme();
  return (
    <View style={{ minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: palette.hair2 }}>
      <Body size="secondary" tone="ink2">{left}</Body>
      <Figure value={right} size="list" weight="medium" />
    </View>
  );
}

/** Harder is up. Where you stand is the only inverted row. */
function RungRow({ rung, sub, onPress }: { rung: Rung; sub: string; onPress?: () => void }) {
  const { palette } = useTheme();
  const now = rung.state === 'now';
  const fg = now ? palette.invFg : rung.state === 'done' ? palette.ink2 : palette.ink3;
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={`${rung.name}, rung ${rung.number}${now ? ', you are here' : ''}`}
      onPress={onPress}
      style={{
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 10,
        marginHorizontal: -10,
        backgroundColor: now ? palette.invBg : 'transparent',
      }}
    >
      <Egg state={rung.state === 'done' ? 'done' : now ? 'now' : 'planned'} size={16} />
      <Body style={{ flex: 1, color: fg }} numberOfLines={1}>{rung.name}</Body>
      <Body size="secondary" style={{ color: fg }}>{sub}</Body>
    </Pressable>
  );
}
