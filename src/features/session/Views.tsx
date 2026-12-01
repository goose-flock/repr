// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Pressable, Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import {
  Body, Figure, Label, Pill, RestClock, Segmented, accents, duration, easing, fontFamily, formatClock, target, useReducedMotion, useTheme,
} from '@/ui';
import {
  currentLabel, intervalRemaining, restRemaining, slotName,
  type PlanBlock, type Slot, type UiState,
} from './machine';
import {
  beltKgFor, beltLabel, describeSet, fieldAtX, figureParts, firstEmptyField, lastTimeLine, resultText,
  type DisplayUnits, type FieldKey,
} from './values';
import type { SessionSet } from '@/data/repo/session';

/** The Undo bar floats over the bottom of the screen for 5 s after a log; the rest actions always clear it so they never jump. */
const undoBarHeight = target.min + 4;

// ----------------------------------------------------------------- header

/** Session clock on the left, the one live fact on the right. */
export function LiveBar({ seconds, note, onMenu }: { seconds: number; note?: string; onMenu: () => void }) {
  const { palette } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 56 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} accessible accessibilityLabel={`Workout time ${formatClock(seconds)}`}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: palette.ink }} />
        <Text style={{ fontFamily: fontFamily.numMedium, fontSize: 20, color: palette.ink2, fontVariant: ['tabular-nums'], includeFontPadding: false }}>
          {formatClock(seconds)}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}>
        {note ? (
          <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fontFamily.wordRegular, fontSize: 12, color: palette.ink3 }}>
            {note}
          </Text>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Menu: finish, add exercise, reorder" onPress={onMenu} hitSlop={4} style={{ minWidth: 56, minHeight: 56, alignItems: 'flex-end', justifyContent: 'center' }}>
          <Label tone="ink2">Menu</Label>
        </Pressable>
      </View>
    </View>
  );
}

// -------------------------------------------------------- finished / peek

export function CollapsedBlock({ block, summary, skipped }: { block: PlanBlock; summary: string; skipped?: boolean }) {
  const { palette } = useTheme();
  return (
    <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: palette.hair2, gap: 12 }}>
      <Text style={{ width: 24, fontFamily: fontFamily.numMedium, fontSize: 15, color: palette.ink3, fontVariant: ['tabular-nums'] }}>
        {String(block.index + 1).padStart(2, '0')}
      </Text>
      <Text numberOfLines={1} style={{ flex: 1, fontFamily: fontFamily.wordRegular, fontSize: 15, color: palette.ink3 }}>
        {block.title}
      </Text>
      <Text style={{ fontFamily: fontFamily.wordRegular, fontSize: 12, color: palette.ink3 }}>{skipped ? 'skipped' : summary}</Text>
    </View>
  );
}

export function Peek({ blocks, onPress }: { blocks: PlanBlock[]; onPress: () => void }) {
  const { palette } = useTheme();
  if (!blocks.length) return null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Up next. Change the order." onPress={onPress} style={{ marginTop: 24, paddingTop: 16, borderTopWidth: 1, borderTopColor: palette.hair2, gap: 12 }}>
      {blocks.map((b) => (
        <View key={b.key}>
          <Label>{b.header}</Label>
          <Text numberOfLines={1} style={{ fontFamily: fontFamily.wordRegular, fontSize: 15, color: palette.ink3, marginTop: 2 }}>
            {b.title}
          </Text>
        </View>
      ))}
    </Pressable>
  );
}

// ----------------------------------------------------------- current set

export interface CurrentSetProps {
  slot: Slot;
  block: PlanBlock;
  units: DisplayUnits;
  last?: SessionSet[];
  chosenBelt?: number;
  /** Show "Tap a number to change it" (once, until the first edit or log). An empty set always shows its own hint. */
  showHint: boolean;
  onEdit: (field: FieldKey) => void;
  onBelt: (kg: number) => void;
  /** False for a coached session whose user has nothing to add load with: no belt choice on bodyweight moves. */
  allowBelt?: boolean;
}

/** The biggest thing on the screen: the set the slab will log, 104 px, tap a number to change it. */
export function CurrentSet({ slot, block, units, last, chosenBelt, showHint, onEdit, onBelt, allowBelt = true }: CurrentSetProps) {
  const { palette } = useTheme();
  const { fontScale } = useWindowDimensions();
  const box = useRef<ComponentRef<typeof Pressable>>(null);
  const view = describeSet(slot.set, slot.measurementType, units);
  const lastLine = lastTimeLine(last, Math.max(0, slot.number - 1), slot.measurementType, units);
  const bodyweight = slot.measurementType === 'bodyweight_reps';
  const belt = beltKgFor(chosenBelt, last);
  const onBelt_ = (slot.set.addedLoadKg ?? 0) > 0;
  const hint = firstEmptyField(view)
    ? 'Tap a number to enter it. The sets below follow.'
    : showHint
      ? 'Tap a number to change it. The sets below follow.'
      : null;

  // locationX is relative to whichever child was touched, so measure the figure and use the page position.
  const tap = (e: GestureResponderEvent) => {
    const pageX = e.nativeEvent.pageX;
    const el = box.current;
    if (!el || typeof pageX !== 'number') return onEdit(fieldAtX(0, view, 320, fontScale));
    el.measureInWindow((x, _y, w) => onEdit(fieldAtX(pageX - x, view, w || 320, fontScale)));
  };

  return (
    <View style={{ paddingTop: 16, paddingBottom: 16, borderTopWidth: 1, borderTopColor: palette.hair }}>
      <Label tone="ink">
        {currentLabel(slot, block)}
        {lastLine ? <Text style={{ color: palette.ink3 }}> · {lastLine}</Text> : null}
      </Label>
      <Pressable
        ref={box}
        onPress={tap}
        accessibilityRole="button"
        accessibilityLabel={`Edit ${slotName(slot, block.kind)}: ${resultText(view)}`}
        style={{ marginTop: 12 }}
      >
        <Figure {...figureParts(view)} size="current" editable />
      </Pressable>
      {hint ? (
        <Text style={{ fontFamily: fontFamily.wordRegular, fontSize: 15, lineHeight: 20, color: palette.ink3, marginTop: 12 }}>{hint}</Text>
      ) : null}
      {bodyweight && (allowBelt || onBelt_) ? (
        <View style={{ marginTop: 16 }}>
          <Segmented
            accessibilityLabel="Bodyweight or weighted"
            options={[
              { value: 'bw', label: 'Bodyweight' },
              { value: 'belt', label: beltLabel(belt, units.weight) },
            ]}
            value={onBelt_ ? 'belt' : 'bw'}
            onChange={(v) => onBelt(v === 'belt' ? belt : 0)}
          />
        </View>
      ) : null}
    </View>
  );
}

/** A quiet 56 dp row under the figures: "+ Add set". Ink2, so it never competes with the figure or the slab. */
export function AddRow({ label, onPress }: { label: string; onPress: () => void }) {
  const { palette } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label.replace('+ ', 'Add ').toLowerCase()}
      onPress={onPress}
      style={{ minHeight: 56, justifyContent: 'center', borderTopWidth: 1, borderTopColor: palette.hair2 }}
    >
      <Label tone="ink2">{label}</Label>
    </Pressable>
  );
}

// --------------------------------------------------------------- rest view

/** The slab grew into this: 168 clock, drain line, next set, three pills. Enters in 280 ms; instant with reduced motion. */
export function RestView({
  ui, now, next, nextBlock, previous, units, onAdjust, onSkip, onEdit, onMenu, extra,
}: {
  ui: UiState;
  now: number;
  next: Slot | null;
  nextBlock: PlanBlock | null;
  previous: Slot | null;
  units: DisplayUnits;
  onAdjust: (delta: number) => void;
  onSkip: () => void;
  /** Tap the next set's figure to change its numbers without leaving the rest. */
  onEdit?: () => void;
  onMenu?: () => void;
  /** A coached session's per-exercise check-in, between the next set and the rest pills. */
  extra?: ReactNode;
}) {
  const { palette, accentText } = useTheme();
  const reduced = useReducedMotion();
  const g = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    g.value = withTiming(1, { duration: reduced ? 0 : duration.takeover, easing });
  }, [g, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: g.value, transform: [{ translateY: (1 - g.value) * 56 }] }));
  const remaining = restRemaining(ui, now);
  const total = ui.rest?.total ?? 0;
  const nextView = next ? describeSet(next.set, next.measurementType, units) : null;
  const prevView = previous ? describeSet(previous.set, previous.measurementType, units) : null;
  const newExercise = !!next && !!previous && next.exerciseRowId !== previous.exerciseRowId;
  const same = !newExercise && nextView && prevView && !firstEmptyField(nextView) && resultText(nextView) === resultText(prevView);
  // moving on to another exercise: name it (a straight-set label alone would read as the exercise just finished)
  const nextName = next && nextBlock
    ? (newExercise && !next.warmup && nextBlock.kind !== 'superset' && nextBlock.kind !== 'circuit' ? `${next.exerciseName} · ` : '') + currentLabel(next, nextBlock)
    : '';

  return (
    <Animated.View style={[{ flex: 1, paddingTop: 8 }, style]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: accents.repr }} />
          <Label color={accentText}>Rest</Label>
        </View>
        {onMenu ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Menu: finish, add exercise, reorder"
            onPress={onMenu}
            hitSlop={4}
            style={{ minWidth: 56, minHeight: 44, alignItems: 'flex-end', justifyContent: 'center' }}
          >
            <Label tone="ink2">Menu</Label>
          </Pressable>
        ) : null}
      </View>
      <View style={{ flex: 1, paddingTop: 48 }}>
        <RestClock seconds={remaining} total={total} />
        {nextView ? (
          <View style={{ marginTop: 28 }}>
            <Label>Next</Label>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Change ${nextName}`}
              disabled={!onEdit}
              onPress={onEdit}
              style={{ marginTop: 10, minHeight: 44, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}
            >
              <Body size="body" tone="ink" numberOfLines={1} style={{ flexShrink: 1 }}>{nextName}</Body>
              <Figure {...figureParts(nextView)} size="row" />
            </Pressable>
            {previous ? (
              <Body size="secondary" tone="ink3" style={{ marginTop: 8 }}>
                {newExercise ? `${formatClock(total)} rest` : `${previous.exerciseName} · ${formatClock(total)} rest`}
              </Body>
            ) : null}
            {previous && !firstEmptyField(nextView) ? (
              <Text style={{ fontFamily: fontFamily.wordRegular, fontSize: 15, lineHeight: 20, color: palette.ink3, marginTop: 8 }}>
                {`${same ? `Same as ${slotName(previous, nextBlock?.kind ?? 'straight').toLowerCase()}. ` : ''}Started early? Log it below.`}
              </Text>
            ) : null}
          </View>
        ) : null}
        {extra ? <View style={{ paddingBottom: 16 }}>{extra}</View> : null}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 'auto', marginBottom: 24 + undoBarHeight, flexWrap: 'wrap' }}>
          <Pill label="−15 s" accessibilityLabel="Fifteen seconds less" onPress={() => onAdjust(-15)} />
          <Pill label="+30 s" accessibilityLabel="Thirty seconds more" onPress={() => onAdjust(30)} />
          <Pill label="Skip rest" onPress={onSkip} />
        </View>
      </View>
    </Animated.View>
  );
}

// ------------------------------------------------------------ interval view

export function IntervalView({ block, ui, now }: { block: PlanBlock; ui: UiState; now: number }) {
  const { palette, accent, accentText } = useTheme();
  const running = ui.interval !== null && ui.interval.blockKey === block.key;
  const done = block.slots.filter((s) => s.done).length;
  const off = running && ui.interval!.phase === 'off';
  const left = running ? intervalRemaining(ui, now) : block.workSec;
  const label = !running
    ? `Ready · ${block.rounds} rounds`
    : off
      ? `Off · round ${Math.min(done + 1, block.rounds)} of ${block.rounds} next`
      : `Work · round ${Math.min(done + 1, block.rounds)} of ${block.rounds}`;
  return (
    <View style={{ paddingTop: 16, borderTopWidth: 1, borderTopColor: palette.hair }}>
      <Label color={running ? accentText : palette.ink3}>{label}</Label>
      <View accessible accessibilityRole="timer" accessibilityLabel={`${formatClock(left)} left`} style={{ marginVertical: 16 }}>
        <Figure value={formatClock(left)} size="clock" fit={false} weight="light" color={running ? accentText : palette.ink3} />
      </View>
      <View style={{ flexDirection: 'row', gap: 4 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {block.slots.map((s, i) => (
          <View
            key={s.setId}
            style={{
              flex: 1,
              height: 4,
              backgroundColor: s.done ? palette.ink2 : running && i === done && !off ? accent : palette.hair,
            }}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
        <Text style={{ fontFamily: fontFamily.wordRegular, fontSize: 12, color: palette.ink3 }}>
          {done} done · {formatClock(done * block.workSec)} on
        </Text>
        <Text style={{ fontFamily: fontFamily.wordRegular, fontSize: 12, color: palette.ink3 }}>then {formatClock(block.restSec)} off</Text>
      </View>
      {!running ? (
        <Text style={{ fontFamily: fontFamily.wordRegular, fontSize: 15, lineHeight: 20, color: palette.ink3, marginTop: 16 }}>
          Each round logs itself at 0:00. Screen stays on.
        </Text>
      ) : null}
    </View>
  );
}

// ----------------------------------------------------------------- run view

export function RunView({ block }: { block: PlanBlock }) {
  const { palette } = useTheme();
  const m = block.slots[0]?.set.distanceM;
  return (
    <View style={{ paddingTop: 16, borderTopWidth: 1, borderTopColor: palette.hair, gap: 8 }}>
      <Body size="body">{m ? `${Number((m / 1000).toFixed(2))} km, done in runr.` : 'This run is done in runr.'}</Body>
      <Body size="secondary" tone="ink3">
        Runr reports it back here when it ends. Skip it below to carry on without it.
      </Body>
    </View>
  );
}
