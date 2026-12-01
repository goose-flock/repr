// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Body, Label, Pill, Screen, gutter, target, useTheme } from '@/ui';
import { useRepos } from '@/features/plans/useRepos';
import { programSummary, workoutSummary } from '@/features/plans/logic';
import { useCoach } from '@/features/coach/useCoach';
import { programHeadline } from '@/features/program/model';
import { deviceUtcOffset } from '@/coach';
import { ASK_COACH_ENABLED } from '@/honk/consent';

interface WorkoutRow {
  id: string;
  name: string;
  summary: string;
}
interface ProgramRow {
  id: string;
  name: string;
  summary: string;
  status: string;
}

function Row({ title, sub, onPress, right }: { title: string; sub: string; onPress?: () => void; right?: React.ReactNode }) {
  const { palette } = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      onPress={onPress}
      style={{
        minHeight: 64,
        paddingVertical: 10,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderTopWidth: 1,
        borderTopColor: palette.hair2,
      }}
    >
      <View style={{ flexShrink: 1, paddingRight: 12 }}>
        <Body strong numberOfLines={1}>
          {title}
        </Body>
        <Body size="secondary" tone="ink2" numberOfLines={1}>
          {sub}
        </Body>
      </View>
      {right}
    </Pressable>
  );
}

/** Plans tab: your workouts and programs in one list, one Create. */
export default function PlansTab() {
  const repos = useRepos();
  const router = useRouter();
  const [workouts, setWorkouts] = useState<WorkoutRow[] | null>(null);
  const [programs, setPrograms] = useState<ProgramRow[]>([]);
  const coach = useCoach();
  // The coach's program, or an invitation to set one up: the first row, so the coach is the way in, not the editor.
  const [yours, setYours] = useState<{ sub: string; href: string; activateId?: string; setup?: boolean } | null>(null);

  const load = useCallback(async () => {
    const list = await repos.workouts.list();
    const full = await Promise.all(list.map((w) => repos.workouts.get(w.id)));
    setWorkouts(list.map((w, i) => ({ id: w.id, name: w.name, summary: full[i] ? workoutSummary({ blocks: full[i]!.blocks, estMinutes: w.estMinutes }) : '' })));
    const mine = await coach.program().catch(() => null);
    const all = (await repos.programs.list()).filter((p) => p.status !== 'archived');
    // the coach's program is the "Your program" row above, never a second entry in the list; if a program you built is the
    // active one, Today follows that, and the row offers to hand Today back to the coach
    const coachRow = all.find((p) => p.source === 'coach');
    const manualActive = all.some((p) => p.source !== 'coach' && p.status === 'active');
    setYours(mine
      ? { sub: programHeadline(mine, Date.now(), deviceUtcOffset), href: '/coach/program', ...(manualActive && coachRow ? { activateId: coachRow.id } : {}) }
      : { sub: 'Set up your coach. A few taps.', href: '/coach/setup', setup: true });
    setPrograms(all.filter((p) => p.source !== 'coach').map((p) => ({ id: p.id, name: p.name, status: p.status, summary: programSummary(p) })));
  }, [repos, coach]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // A workout built here has to be runnable from here. One open session at a time: offer to go back to it.
  const start = async (w: WorkoutRow) => {
    const open = await repos.sessions.active();
    if (open) {
      Alert.alert('A session is open', `${open.name} is still going. Finish or discard it before starting another.`, [
        { text: 'Not now', style: 'cancel' },
        { text: 'Continue it', onPress: () => router.push(`/session/${open.id}` as never) },
      ]);
      return;
    }
    const s = await repos.sessions.start({ name: w.name, workoutId: w.id });
    router.push(`/session/${s.id}` as never);
  };

  const activate = async (id: string) => {
    await repos.programs.activate(id);
    await load();
  };

  return (
    <Screen mode="theme" app="repr" scroll>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: target.min + 16, paddingTop: 8 }}>
        <Body size="title">Plans</Body>
        <Pill label="Create" height={44} onPress={() => router.push('/plan/new')} />
      </View>

      {yours ? (
        <View style={{ marginTop: 8 }}>
          <Row
            title="Your program"
            sub={yours.activateId ? `${yours.sub}. Today follows a program you built.` : yours.sub}
            onPress={() => router.push(yours.href as never)}
            right={yours.activateId ? <Pill label="Use it" height={44} onPress={() => void activate(yours.activateId!)} accessibilityLabel="Use the coach program for Today" /> : <Label tone="ink3">›</Label>}
          />
        </View>
      ) : null}
      {yours?.setup && ASK_COACH_ENABLED ? (
        <Row
          title="Set up by talking"
          sub="Goosie asks, you answer"
          onPress={() => router.push({ pathname: '/coach/ask', params: { from: 'setup', focus: '1' } })}
          right={<Label tone="ink3">›</Label>}
        />
      ) : null}

      <View style={{ marginTop: 16 }}>
        <Label>Workouts</Label>
        {workouts !== null && workouts.length === 0 ? (
          <Body size="secondary" tone="ink2" style={{ marginTop: 12 }}>
            No workouts yet. Create one: a name, then the exercises.
          </Body>
        ) : null}
        <View style={{ marginTop: 8 }}>
          {(workouts ?? []).map((w) => (
            <Row
              key={w.id}
              title={w.name}
              sub={w.summary}
              onPress={() => router.push(`/plan/${w.id}`)}
              right={<Pill label="Start" height={44} onPress={() => void start(w)} accessibilityLabel={`Start ${w.name}`} />}
            />
          ))}
        </View>
      </View>

      {programs.length > 0 ? (
        <View style={{ marginTop: 32, paddingBottom: gutter }}>
          <Label>Programs</Label>
          <View style={{ marginTop: 8 }}>
            {programs.map((p) => (
              <Row
                key={p.id}
                title={p.name}
                sub={p.summary}
                right={
                  p.status === 'active' ? (
                    <Label tone="accent">Active</Label>
                  ) : (
                    <Pill label="Activate" height={44} onPress={() => void activate(p.id)} accessibilityLabel={`Activate ${p.name}`} />
                  )
                }
              />
            ))}
          </View>
        </View>
      ) : null}
    </Screen>
  );
}
