// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Body, Label, Pill, Screen, SetRow, Slab, BlockHeader, formatClock, type FeelValue } from '@/ui';
import type { SessionSet } from '@/data/repo/session';
import type { SessionPlan } from '../../coach/types';
import { newRequestId, usePickerResult } from '@/features/plans/pickerResult';
import { PICKER_ROUTE, addExerciseToSession, addSetTo } from './actions';
import { ConfirmSheet, discardConfirm, finishConfirm, type ConfirmSpec } from './ConfirmSheet';
import { CoachNote, ExerciseCheckIn, PainSheet, SwapSheet } from './CoachParts';
import { canAddLoadWith, coachMoveId, isLastWorkSet, parseCoachPlan, plannedBlockSpec, unloggedSets } from './coachSession';
import { EditSheet, type EditTarget } from './EditSheet';
import {
  blockOf, collapsedSummary, currentBlock, currentSlot, isSkipped, loggedCount, phaseOf, sessionSeconds,
  slabModel, slotName, type PlanBlock, type Slot,
} from './machine';
import { MenuSheet } from './MenuSheet';
import { coachFor } from '@/features/coach/useCoach';
import { useSession } from './useSession';
import { AddRow, CollapsedBlock, CurrentSet, IntervalView, LiveBar, Peek, RestView, RunView } from './Views';
import { describeSet, fieldsOf, figureParts, firstEmptyField, isBlank, type FieldKey } from './values';

/** The one session screen. Always black, always awake. */
export default function SessionScreen({ sessionId, autoLog }: { sessionId: string; autoLog?: string }) {
  const router = useRouter();
  const s = useSession(sessionId);

  // repr://session/<id>?log=1 (the shade card's Log action): log the current set once the session is loaded,
  // then drop the params so the same link works again at the next rest. This lives here, in the component
  // that owns useSession, so its effect runs after the hook's own (which publish the plan `send` reads);
  // in a child it would run first and the log would be dropped on a cold start.
  const handled = useRef<string | null>(null);
  const ready = !!s.plan && !!s.loaded;
  const send = s.send;
  useEffect(() => {
    if (!autoLog || !ready || handled.current === autoLog) return;
    handled.current = autoLog;
    void send({ type: 'log', now: Date.now() });
    router.setParams({ log: undefined, t: undefined } as never);
  }, [autoLog, ready, send, router]);

  return <SessionView s={s} sessionId={sessionId} />;
}

/** The screen on top of a `useSession` result; split out so a harness can drive it with fake data. */
export function SessionView({ s, sessionId }: { s: SessionState; sessionId: string }) {
  const router = useRouter();
  const [requestId] = useState(newRequestId);
  const repos = s.repos;
  const reload = s.reload;
  const [edit, setEdit] = useState<EditState | null>(null);
  // An exercise just picked: once it is in the plan, a first-ever one opens the keypad (the user has to type anyway).
  const [opening, setOpening] = useState<{ exerciseId: string; before: number } | null>(null);
  const plan = s.plan;
  usePickerResult(requestId, (r) => {
    if (!repos) return;
    setOpening({ exerciseId: r.exerciseId, before: plan ? plan.slots.filter((x) => x.exerciseId === r.exerciseId).length : 0 });
    void addExerciseToSession(repos, sessionId, r.exerciseId)
      .then(() => reload())
      .catch(() => setOpening(null));
  });
  const loadedNow = s.loaded;
  const ui = s.ui;
  const units = s.units;
  useEffect(() => {
    if (!opening || !plan || !loadedNow) return;
    const mine = plan.slots.filter((x) => x.exerciseId === opening.exerciseId);
    if (mine.length <= opening.before) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpening(null);
    const slot = mine.find((x) => !x.done);
    if (!slot || (loadedNow.last[opening.exerciseId] ?? []).length > 0 || currentSlot(plan, ui)?.setId !== slot.setId) return;
    const field = firstEmptyField(describeSet(slot.set, slot.measurementType, units));
    if (field) setEdit({ slot, focus: field.key });
  }, [opening, plan, loadedNow, ui, units]);

  // The "tap a number" hint shows once: it is spent by the first edit or the first logged set.
  const hintSeen = loadedNow?.settings.editHintSeen;
  const anyLogged = plan ? loggedCount(plan) > 0 : false;
  const markHintSeen = s.markEditHintSeen;
  useEffect(() => {
    if (hintSeen === false && (edit || anyLogged)) void markHintSeen();
  }, [hintSeen, edit, anyLogged, markHintSeen]);

  useFocusEffect(
    useCallback(() => {
      void s.reload();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [s.reload]),
  );

  // A finished session belongs on the finish screen.
  const completed = s.loaded?.session.completedAt != null;
  useEffect(() => {
    if (completed) router.replace(`/finish/${sessionId}` as never);
  }, [completed, router, sessionId]);

  return (
    <Screen mode="black" app="repr" footer={<SlabFooter s={s} sessionId={sessionId} requestId={requestId} onEnter={setEdit} />}>
      <SessionBody s={s} sessionId={sessionId} requestId={requestId} edit={edit} setEdit={setEdit} />
    </Screen>
  );
}

export type SessionState = ReturnType<typeof useSession>;
type EditState = { slot: Slot; focus: FieldKey };
type S = SessionState;

function useDerived(s: S) {
  const { plan, ui, now, loaded, units } = s;
  return useMemo(() => {
    if (!plan || !loaded) return null;
    const slab = slabModel(plan, ui, now, { units, last: loaded.last });
    return { slab, slot: currentSlot(plan, ui), block: currentBlock(plan, ui), phase: phaseOf(plan, ui) };
  }, [plan, ui, now, loaded, units]);
}

function SlabFooter({ s, sessionId, requestId, onEnter }: { s: S; sessionId: string; requestId: string; onEnter: (e: EditState) => void }) {
  const router = useRouter();
  const d = useDerived(s);
  const { plan, ui } = s;
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  if (!d || !plan) return null;
  const { slab } = d;

  const done = async () => {
    const r = await s.finish();
    if (!r) return;
    if (r.kind === 'discarded') router.replace('/' as never);
    else router.replace(`/finish/${sessionId}` as never);
  };

  const onPress = () => {
    const n = Date.now();
    if ((slab.kind === 'finish' || slab.kind === 'add') && s.justTapped()) return;
    // A set with no numbers yet is never logged empty: the slab opens the keypad on the missing one.
    if (slab.kind === 'enter') return d.slot && slab.field ? onEnter({ slot: d.slot, focus: slab.field }) : undefined;
    if (slab.kind === 'add') return router.push({ pathname: PICKER_ROUTE, params: { requestId } } as never);
    // Finishing with nothing logged throws the session away: ask first.
    if (slab.kind === 'finish') return plan && loggedCount(plan) === 0 ? setConfirm(finishConfirm(0, () => void done())) : void done();
    if (slab.kind === 'start' && d.block?.kind === 'interval') return void s.send({ type: 'startInterval', now: n });
    if (slab.kind === 'hold') return void s.send({ type: 'startHold', now: n });
    if (slab.kind === 'log' || slab.kind === 'lap' || slab.kind === 'start') return void s.send({ type: 'log', now: n });
  };

  const trailing =
    slab.trailing === 'stopEarly' ? (
      <Pill label="Stopped early" onPress={() => void s.send({ type: 'stopEarly', now: Date.now() })} />
    ) : slab.trailing === 'stopHold' ? (
      <Pill label="Stopped early" onPress={() => void s.send({ type: 'stopHold', now: Date.now() })} />
    ) : slab.trailing === 'skipBlock' && d.block ? (
      <Pill label="Skip run" onPress={() => void s.send({ type: 'skipBlock', key: d.block!.key })} />
    ) : undefined;

  return (
    <>
    <ConfirmSheet spec={confirm} onClose={() => setConfirm(null)} />
    <Slab
      key={slab.kind === 'log' ? 'log' : slab.kind}
      label={slab.label}
      figure={slab.figure}
      variant={slab.variant}
      hint={slab.hint}
      trailing={trailing}
      onPress={slab.variant === 'ghost' ? undefined : onPress}
      haptic={slab.variant === 'ghost' ? false : 'tick'}
      undo={
        ui.undo
          ? {
              label: ui.undo.label,
              token: ui.undo.token,
              onUndo: () => void s.send({ type: 'undo' }),
              onExpire: () => void s.send({ type: 'expireUndo', token: ui.undo!.token }),
            }
          : undefined
      }
    />
    </>
  );
}

function SessionBody({ s, sessionId, requestId, edit, setEdit }: { s: S; sessionId: string; requestId: string; edit: EditState | null; setEdit: (e: EditState | null) => void }) {
  const router = useRouter();
  const d = useDerived(s);
  const { plan, ui, now, loaded, units } = s;
  const [menu, setMenu] = useState(false);
  const [swap, setSwap] = useState(false);
  const [pain, setPain] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  // A coached session offers added load only to a user who has something to add it with (see canAddLoadWith).
  const isCoached = !!s.loaded?.session.coachPlan;
  const [allowBelt, setAllowBelt] = useState(false);
  const coachRepos = s.repos;
  useEffect(() => {
    if (!isCoached || !coachRepos) return;
    let live = true;
    coachFor(coachRepos).program().then((p) => { if (live) setAllowBelt(canAddLoadWith(p?.assessment.equipment ?? [])); }, () => {});
    return () => { live = false; };
  }, [coachRepos, isCoached]);

  if (s.missing) {
    return (
      <View style={{ paddingTop: 64, gap: 16 }}>
        <Body size="title">This session is gone.</Body>
        <Pill label="Back" onPress={() => router.replace('/' as never)} />
      </View>
    );
  }
  if (!plan || !loaded || !d) return null;

  const seconds = sessionSeconds(loaded.session, now);
  const cur = d.slot;
  const curBlock = d.block;
  const coachPlan = parseCoachPlan(loaded.session.coachPlan);
  const planMoves = coachPlan ? coachPlan.items.map((i) => i.moveId) : [];
  const upcoming = plan.blocks.filter((b) => !b.done && !isSkipped(ui, b.key) && b.key !== curBlock?.key && b.index > (curBlock?.index ?? -1));

  const note =
    d.phase === 'sets' && curBlock?.kind === 'superset'
      ? 'Superset · no rest A to B'
      : d.phase === 'interval'
        ? 'Screen stays on'
        : undefined;

  const editTarget: EditTarget | null = edit
    ? (() => {
        const block = blockOf(plan, edit.slot.blockKey);
        const fresh = plan.slots.find((x) => x.setId === edit.slot.setId) ?? edit.slot;
        return {
          title: `${fresh.exerciseName} · ${slotName(fresh, block?.kind ?? 'straight').toLowerCase()}`,
          view: describeSet(fresh.set, fresh.measurementType, units),
          focus: edit.focus,
          logged: fresh.done,
        };
      })()
    : null;

  const finish = async () => {
    const r = await s.finish();
    if (!r) return;
    if (r.kind === 'discarded') router.replace('/' as never);
    else router.replace(`/finish/${sessionId}` as never);
  };

  const menuEl = (
    <MenuSheet
      visible={menu}
      onClose={() => setMenu(false)}
      upcoming={upcoming}
      coach={
        coachPlan && cur && curBlock && curBlock.kind === 'straight' && coachMoveId(cur.exerciseId)
          ? {
              exerciseName: cur.exerciseName,
              moveId: coachMoveId(cur.exerciseId),
              sessionId,
              onSwap: () => { setMenu(false); setSwap(true); },
              onPain: () => { setMenu(false); setPain(cur.exerciseRowId); },
            }
          : undefined
      }
      canAddSet={!!cur && curBlock?.kind !== 'run'}
      onAddExercise={() => {
        setMenu(false);
        router.push({ pathname: PICKER_ROUTE, params: { requestId } } as never);
      }}
      onAddSet={() => {
        setMenu(false);
        if (cur && s.repos) void addSetTo(s.repos, cur.exerciseRowId).then(() => s.reload());
      }}
      onFinish={() => {
        setMenu(false);
        setConfirm(finishConfirm(loggedCount(plan), () => void finish()));
      }}
      onDiscard={() => {
        setMenu(false);
        setConfirm(discardConfirm(() => {
          void (async () => {
            await s.discard();
            router.replace('/' as never);
          })();
        }));
      }}
      onDoNext={(key) => {
        setMenu(false);
        void s.send({ type: 'moveNext', key });
      }}
      onSkip={(key) => void s.send({ type: 'skipBlock', key })}
    />
  );

  const editEl = (
    <EditSheet
      target={editTarget}
      units={units}
      onClose={() => setEdit(null)}
      onApply={(patch) => edit && void s.send({ type: 'edit', setId: edit.slot.setId, patch })}
    />
  );

  const painSlot = pain ? plan.slots.find((x) => x.exerciseRowId === pain) : undefined;
  const coachEls = coachPlan ? (
    <>
      <SwapSheet
        visible={swap}
        onClose={() => setSwap(false)}
        sessionId={sessionId}
        moveId={cur ? coachMoveId(cur.exerciseId) : undefined}
        exerciseName={cur?.exerciseName ?? ''}
        exclude={planMoves}
        onDone={() => void s.reload()}
        onSkip={cur ? () => s.stopExercise(cur.exerciseRowId) : undefined}
      />
      <PainSheet
        visible={pain !== null}
        onClose={() => setPain(null)}
        sessionId={sessionId}
        moveId={painSlot ? coachMoveId(painSlot.exerciseId) : undefined}
        exerciseName={painSlot?.exerciseName ?? ''}
        unlogged={pain ? unloggedSets(plan, pain) : 0}
        exclude={planMoves}
        onPain={(area) => (pain ? s.saveExerciseFeel(pain, 'pain', area) : Promise.resolve())}
        onStop={() => (pain ? s.stopExercise(pain) : Promise.resolve())}
        onDone={() => void s.reload()}
      />
    </>
  ) : null;

  // ----- rest: the slab has grown into the clock
  if (d.phase === 'rest') {
    const prev = plan.slots.find((x) => x.setId === ui.rest?.fromSetId) ?? null;
    return (
      <View style={{ flex: 1 }}>
        <RestView
          ui={ui}
          now={now}
          next={cur}
          nextBlock={curBlock}
          previous={prev}
          units={units}
          onAdjust={(delta) => void s.send({ type: 'restAdjust', delta, now: Date.now() })}
          onSkip={() => void s.send({ type: 'restSkip' })}
          onEdit={cur ? () => setEdit({ slot: cur, focus: fieldsOf(describeSet(cur.set, cur.measurementType, units)).find((f) => f.editable)?.key ?? 'weight' }) : undefined}
          onMenu={() => setMenu(true)}
          extra={
            coachPlan && prev && isLastWorkSet(plan, prev) ? (
              <ExerciseCheckIn
                name={prev.exerciseName}
                value={(loaded.checkIns.find((c) => c.scope === 'exercise' && c.sessionExerciseId === prev.exerciseRowId)?.feel ?? null) as FeelValue | null}
                onFeel={(f) => void s.saveExerciseFeel(prev.exerciseRowId, f)}
                onPain={() => setPain(prev.exerciseRowId)}
              />
            ) : undefined
          }
        />
        {menuEl}
        {editEl}
        <ConfirmSheet spec={confirm} onClose={() => setConfirm(null)} />
        {coachEls}
      </View>
    );
  }

  const last = loaded.last;

  return (
    <View style={{ flex: 1 }}>
      <LiveBar seconds={seconds} note={note} onMenu={() => setMenu(true)} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 48 }} showsVerticalScrollIndicator={false}>
        {plan.blocks.map((b) => {
          const skipped = isSkipped(ui, b.key) && !b.done;
          if (b.done || skipped) return <CollapsedBlock key={b.key} block={b} summary={collapsedSummary(b, units)} skipped={skipped && !b.started} />;
          if (b.key !== curBlock?.key) return null;
          return (
            <View key={b.key}>
              <BlockHead block={b} coachPlan={coachPlan} />
              {coachPlan && cur && b.kind !== 'interval' && b.kind !== 'run' ? <CoachNote plan={coachPlan} slot={cur} /> : null}
              {b.kind === 'interval' ? (
                <IntervalView block={b} ui={ui} now={now} />
              ) : b.kind === 'run' ? (
                <RunView block={b} />
              ) : (
                <SetList
                  block={b}
                  cur={cur}
                  ui={ui}
                  units={units}
                  last={last}
                  showHint={loaded.settings.editHintSeen === false}
                  allowBelt={!coachPlan || allowBelt}
                  onEdit={(slot, focus) => setEdit({ slot, focus })}
                  onBelt={(slot, kg) => void s.send({ type: 'belt', setId: slot.setId, exerciseId: slot.exerciseId, kg })}
                />
              )}
              {b.kind !== 'interval' && b.kind !== 'run' && cur ? (
                <AddRow label="+ Add set" onPress={() => { if (s.repos) void addSetTo(s.repos, cur.exerciseRowId).then(() => s.reload()); }} />
              ) : null}
            </View>
          );
        })}
        {!curBlock && plan.slots.length === 0 ? (
          <View style={{ paddingTop: 48 }}>
            <Label>Quick start</Label>
            <Body size="title" style={{ marginTop: 8 }}>
              Add what you do
            </Body>
            <Body tone="ink3" style={{ marginTop: 8 }}>
              {loaded.firstEver ? 'Pick an exercise, then log it set by set.' : 'Pick an exercise and log it set by set. Sets start from last time.'}
            </Body>
          </View>
        ) : !curBlock ? (
          <View style={{ paddingTop: 48 }}>
            <Label>All sets logged</Label>
            <Body size="title" style={{ marginTop: 8 }}>
              {formatClock(seconds)} in
            </Body>
            <Body tone="ink3" style={{ marginTop: 8 }}>
              Finish to see the recap, or open the menu to add more.
            </Body>
          </View>
        ) : null}
        <Peek blocks={upcoming} onPress={() => setMenu(true)} />
        {plan.slots.length > 0 ? (
          <View style={{ marginTop: upcoming.length ? 8 : 0 }}>
            <AddRow label="+ Add exercise" onPress={() => router.push({ pathname: PICKER_ROUTE, params: { requestId } } as never)} />
          </View>
        ) : null}
      </ScrollView>
      {menuEl}
      {editEl}
      <ConfirmSheet spec={confirm} onClose={() => setConfirm(null)} />
      {coachEls}
    </View>
  );
}

function BlockHead({ block, coachPlan }: { block: PlanBlock; coachPlan: SessionPlan | null }) {
  const spec = plannedBlockSpec(block, coachPlan);
  if (spec) return <BlockHeader spec={spec} index={spec.kind === 'run' ? undefined : block.index + 1} title={block.title} />;
  return (
    <View style={{ paddingTop: 12, paddingBottom: 8 }} accessibilityRole="header">
      <Label>{block.header}</Label>
      <Body size="title" style={{ marginTop: 4 }}>{block.title}</Body>
    </View>
  );
}

function SetList({
  block, cur, ui, units, last, showHint, onEdit, onBelt, allowBelt,
}: {
  block: PlanBlock;
  cur: Slot | null;
  ui: ReturnType<typeof useSession>['ui'];
  units: ReturnType<typeof useSession>['units'];
  last: Record<string, SessionSet[]>;
  showHint: boolean;
  onEdit: (slot: Slot, focus: FieldKey) => void;
  onBelt: (slot: Slot, kg: number) => void;
  allowBelt: boolean;
}) {
  const multi = block.exercises.length > 1;
  return (
    <View>
      {block.slots.map((slot) => {
        if (cur && slot.setId === cur.setId) {
          return (
            <CurrentSet
              key={slot.setId}
              slot={slot}
              block={block}
              units={units}
              last={last[slot.exerciseId]}
              chosenBelt={ui.belt[slot.exerciseId]}
              showHint={showHint}
              onEdit={(f) => onEdit(slot, f)}
              onBelt={(kg) => onBelt(slot, kg)}
              allowBelt={allowBelt}
            />
          );
        }
        const v = describeSet(slot.set, slot.measurementType, units);
        const p = figureParts(v);
        const just = ui.lastLogged === slot.setId;
        const lead = block.slots.find((x) => x.exerciseRowId === slot.exerciseRowId && !x.warmup);
        const follows = !slot.done && isBlank(v) && lead && lead.setId !== slot.setId ? `Follows set ${lead.label}` : undefined;
        const focus = fieldsOf(v).find((f) => f.editable)?.key ?? v.a.key;
        return (
          <SetRow
            key={slot.setId}
            index={slot.label}
            state={slot.done ? 'done' : 'planned'}
            value={p.value}
            unit={p.unit}
            times={p.times}
            timesUnit={p.timesUnit}
            empty={p.empty}
            timesEmpty={p.timesEmpty}
            follows={follows}
            name={multi ? slot.exerciseName : undefined}
            note={just && ui.undo?.setId === slot.setId ? 'just now' : undefined}
            just={just}
            onPress={() => onEdit(slot, focus)}
          />
        );
      })}
    </View>
  );
}
