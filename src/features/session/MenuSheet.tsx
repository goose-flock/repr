// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Body, Label, Pill, fontFamily, useTheme, Sheet } from '@/ui';
import { ASK_COACH_ENABLED } from '@/honk/consent'
import { AskCoachEntry } from '@/features/honk/AskCoachEntry';
import type { PlanBlock } from './machine';

export interface MenuProps {
  visible: boolean;
  onClose: () => void;
  /** Blocks still to do after the one in progress: reorderable. */
  upcoming: PlanBlock[];
  canAddSet: boolean;
  onAddExercise: () => void;
  onAddSet: () => void;
  onFinish: () => void;
  onDiscard: () => void;
  onDoNext: (key: string) => void;
  onSkip: (key: string) => void;
  /** A coached session: swap the current exercise, report pain, ask about it. */
  coach?: { exerciseName: string; moveId?: string; sessionId: string; onSwap: () => void; onPain: () => void };
}

function Row({ label, hint, onPress, tone }: { label: string; hint?: string; onPress: () => void; tone?: 'warn' }) {
  const { palette } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 56,
        justifyContent: 'center',
        borderTopWidth: 1,
        borderTopColor: palette.hair2,
        backgroundColor: pressed ? palette.hair2 : 'transparent',
      })}
    >
      <Text style={{ fontFamily: fontFamily.wordMedium, fontSize: 17, color: tone === 'warn' ? palette.warn : palette.ink }}>{label}</Text>
      {hint ? <Text style={{ fontFamily: fontFamily.wordRegular, fontSize: 15, color: palette.ink3, marginTop: 2 }}>{hint}</Text> : null}
    </Pressable>
  );
}

/** Finish early, add an exercise or a set, and the minimal reorder: bring a block next or skip it. */
export function MenuSheet(p: MenuProps) {
  // the sheet stays inside the screen (a short phone or a big font) and scrolls, never clips its last rows
  const { height } = useWindowDimensions();
  return (
    <Sheet scroll={false} visible={p.visible} onClose={p.onClose}>
      <ScrollView style={{ maxHeight: Math.min(520, Math.round(height * 0.62)) }} contentContainerStyle={{ paddingBottom: 24 }} showsVerticalScrollIndicator>
        {p.coach ? <Row label="Swap exercise" hint={p.coach.exerciseName} onPress={p.coach.onSwap} /> : null}
        {p.coach ? <Row label="Something hurts" hint="Tell the coach where." onPress={p.coach.onPain} /> : null}
        {p.coach && ASK_COACH_ENABLED ? (
          <View style={{ minHeight: 56, justifyContent: 'center', borderTopWidth: 1, borderTopColor: 'transparent' }}>
            <AskCoachEntry variant="link" from="session" moveId={p.coach.moveId} sessionId={p.coach.sessionId} prompt={`Ask about ${p.coach.exerciseName}`} />
          </View>
        ) : null}
        <Row label="Add exercise" onPress={p.onAddExercise} />
        {p.canAddSet ? <Row label="Add a set" hint="Starts from the previous set." onPress={p.onAddSet} /> : null}
        {p.upcoming.length ? (
          <View style={{ paddingTop: 20 }}>
            <Label>Up next</Label>
            {p.upcoming.map((b) => (
              <View key={b.key} style={{ paddingVertical: 12, borderTopWidth: 1, borderTopColor: 'transparent' }}>
                <Label>{b.header}</Label>
                <Body size="body" style={{ marginTop: 2 }}>{b.title}</Body>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  <Pill label="Do next" height={44} onPress={() => p.onDoNext(b.key)} />
                  <Pill label="Skip" height={44} onPress={() => p.onSkip(b.key)} />
                </View>
              </View>
            ))}
          </View>
        ) : null}
        <View style={{ height: 12 }} />
        <Row label="Finish early" hint="Sets you did not log are dropped." onPress={p.onFinish} />
        <Row label="Discard session" tone="warn" onPress={p.onDiscard} />
      </ScrollView>
    </Sheet>
  );
}
