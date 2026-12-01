// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import {
  BlockHeader,
  Body,
  Cells,
  Egg,
  Figure,
  HonkDot,
  Label,
  Mark,
  Pill,
  RestClock,
  Screen,
  Segmented,
  SetRow,
  Slab,
  ThemeProvider,
  WeekStrip,
  accents,
  checkInOptions,
  gutter,
  slabLabel,
  tick,
  heavy,
  useTheme,
  type AppId,
  type FeelValue,
  type ScreenMode,
  type SlabStyle,
  type WeekDay,
} from '@/ui';

/**
 * Dev gallery: every component in every state. Open on a device with
 *   adb shell am start -a android.intent.action.VIEW -d repr://dev/kit
 * Not linked from the app.
 */

const week: WeekDay[] = [
  { label: 'M', state: 'done' },
  { label: 'T', state: 'done', app: 'runr' },
  { label: 'W', state: 'done' },
  { label: 'T', state: 'now' },
  { label: 'F', state: 'planned', app: 'runr' },
  { label: 'S', state: 'planned' },
  { label: 'S', state: 'planned', app: 'runr' },
];

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const { palette } = useTheme();
  return (
    <View style={{ marginTop: 40 }}>
      <View style={{ borderTopWidth: 1, borderTopColor: palette.ink, paddingTop: 12, marginBottom: 12 }}>
        <Label tone="ink">{title}</Label>
        {note ? (
          <Body size="secondary" tone="ink2" style={{ marginTop: 4 }}>
            {note}
          </Body>
        ) : null}
      </View>
      {children}
    </View>
  );
}

function Sub({ children }: { children: ReactNode }) {
  return <Label style={{ marginTop: 20, marginBottom: 8 }}>{children}</Label>;
}

/** A black "session" panel inside a theme-following screen, bleeding to the screen edges. */
function Black({ app, children }: { app: AppId; children: ReactNode }) {
  return (
    <ThemeProvider mode="black" app={app}>
      <View style={{ backgroundColor: '#000', marginHorizontal: -gutter, paddingHorizontal: gutter, paddingVertical: 16 }}>
        {children}
      </View>
    </ThemeProvider>
  );
}

function Body2({ app }: { app: AppId }) {
  const [belt, setBelt] = useState<'bw' | 'belt'>('bw');
  const [feel, setFeel] = useState<FeelValue | null>('right');
  const [undoN, setUndoN] = useState(0);
  const [showUndo, setShowUndo] = useState(true);
  const [rest, setRest] = useState(84);

  return (
    <>
      <Section title="Type" note="Archivo static cuts: ExtraCondensed numerals, Regular words, ExtraExpanded caps.">
        <Sub>Figure · clock 168</Sub>
        <Figure value="1:24" size="clock" />
        <Sub>Figure · current 104, fit rule 104 / 88 / 72</Sub>
        <Figure value="100" unit="kg" times="5" size="current" editable />
        <Figure value="102.5" unit="kg" times="5" size="current" />
        <Figure value="1,102.5" unit="kg" times="12" size="current" />
        <Figure value="BW" times="8" size="current" />
        <Sub>Figure · row 44 and list 28</Sub>
        <Figure value="2,013" unit="kg" size="row" />
        <Figure value="100" unit="kg" times="5" size="list" />
        <Sub>Label, Body</Sub>
        <Label tone="ink">Set 3 of 4</Label>
        <Body size="title" style={{ marginTop: 8 }}>Barbell back squat</Body>
        <Body>Prefilled from last time.</Body>
        <Body size="secondary" tone="ink2">Secondary, 15 on 20.</Body>
        <Body size="secondary" tone="ink3" strong>Pending, medium weight.</Body>
        <Body size="secondary" tone="accent">Live state in the accent.</Body>
      </Section>

      <Section title="Eggs" note="hollow = planned · ringed = now · filled = done">
        <View style={{ flexDirection: 'row', gap: 24, alignItems: 'center' }}>
          <Egg state="planned" size={24} />
          <Egg state="now" size={24} />
          <Egg state="done" size={24} />
          <Egg state="done" size={24} app="runr" />
          <Egg state="now" size={24} app="runr" />
        </View>
        <Sub>Week strip · other apps&apos; work in their accent</Sub>
        <WeekStrip days={week} />
      </Section>

      <Section title="Block headers">
        <BlockHeader index={1} spec={{ kind: 'straight', sets: 4, reps: 5 }} title="Barbell back squat" />
        <BlockHeader index={2} spec={{ kind: 'superset', rounds: 3 }} title="Ring dips + Ring pull-ups" />
        <BlockHeader index={3} spec={{ kind: 'intervals', rounds: 8, work: '1:00', rest: '0:30' }} title="Jump rope" />
        <BlockHeader spec={{ kind: 'run', km: 5, app: 'runr' }} />
      </Section>

      <Section title="Session" note="Always black. Set rows in every state, current figure, segmented choice, slab.">
        <Black app={app}>
          <SetRow index="1" state="done" value="100" unit="kg" times="5" />
          <SetRow index="2" state="done" value="100" unit="kg" times="5" just note="just now" />
          <SetRow index="3" state="now" value="100" unit="kg" times="5" />
          <SetRow index="4" state="planned" value="100" unit="kg" times="5" />
          <SetRow index="1A" state="done" name="Ring dips" value="BW" times="8" />
          <SetRow index="1B" state="planned" name="Ring pull-ups" value="BW" times="6" />
          <Sub>Current set</Sub>
          <Label tone="ink">Set 3 of 4 · last time 100 × 5</Label>
          <View style={{ marginVertical: 14 }}>
            <Figure value="100" unit="kg" times="5" size="current" editable />
          </View>
          <Segmented
            accessibilityLabel="Load"
            options={[
              { value: 'bw', label: 'Bodyweight' },
              { value: 'belt', label: '+10 kg belt' },
            ]}
            value={belt}
            onChange={setBelt}
          />
          <View style={{ height: 48 }} />
          <View style={{ marginHorizontal: -gutter }}>
            <Slab
              label={slabLabel({ kind: 'log', set: 3 })}
              figure={{ value: '100', times: '5' }}
              hint="Same as last time? One tap."
            />
          </View>
        </Black>
      </Section>

      <Section title="Slab" note="Primary, hint, undo (5 s), superset, ghost. Tap to feel the tick.">
        <Black app={app}>
          <View style={{ marginHorizontal: -gutter, gap: 56, paddingTop: 48 }}>
            <Slab label={slabLabel({ kind: 'log', set: 2, letter: 'A' })} figure={{ value: 'BW', times: '8' }} />
            <Slab
              label={slabLabel({ kind: 'log', set: 3 })}
              figure={{ value: '100', times: '5' }}
              undo={showUndo ? { label: 'Set 2 logged', onUndo: () => setShowUndo(false), onExpire: () => setShowUndo(false), token: undoN } : undefined}
              hint="Same as last time? One tap."
              onPress={() => {
                setShowUndo(true);
                setUndoN((n) => n + 1);
              }}
            />
            <Slab label={slabLabel({ kind: 'start' })} figure={{ value: 'Push + run' }} />
            <Slab label={slabLabel({ kind: 'save', next: 'Fri, easy run 6 km' })} figure={{ value: 'Done' }} />
            <Slab
              variant="ghost"
              label="Logs itself at 0:00"
              figure={{ value: 'Keep going' }}
              haptic={false}
              trailing={<Pill label="Stopped early" />}
            />
          </View>
        </Black>
      </Section>

      <Section title="Rest" note="Always black. 168 clock, drain line, actions at 56 px, heavy buzz at 0:00.">
        <Black app={app}>
          <RestClock seconds={rest} total={150} />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 28, flexWrap: 'wrap' }}>
            <Pill label="−15 s" onPress={() => setRest((r) => Math.max(0, r - 15))} />
            <Pill label="+30 s" onPress={() => setRest((r) => r + 30)} />
            <Pill label="Skip rest" onPress={() => setRest(0)} />
            <Pill label="Tick" onPress={tick} height={44} />
            <Pill label="Heavy" onPress={heavy} height={44} inverted />
          </View>
        </Black>
      </Section>

      <Section title="Check-in cells" note="64 px. Only Pain is coloured.">
        <Cells options={checkInOptions} value={feel} onChange={setFeel} accessibilityLabel="How did that feel" />
        <View style={{ height: 12 }} />
        <Cells options={checkInOptions} value="pain" onChange={() => {}} />
      </Section>

      <Section title="Marks" note="The Goose Flock logo at 16 to 24 next to the app name; the orange dot only for the flock.">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
          <Mark size={16} />
          <Mark size={20} />
          <Mark size={24} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Mark size={16} />
            <Label tone="ink">Repr</Label>
          </View>
        </View>
        <Sub>Honk dot, still and breathing</Sub>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 24 }}>
          <HonkDot />
          <HonkDot size={12} pulse />
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <HonkDot />
            <Body size="secondary" tone="ink2" style={{ flex: 1 }}>Right, at a PR. Next Thursday opens at 102.5 kg.</Body>
          </View>
        </View>
      </Section>

      <Section title="Accents" note="One per app. Live state and yours; never a button fill.">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          {(Object.keys(accents) as AppId[]).map((a) => (
            <View key={a} style={{ width: '32%', height: 44, backgroundColor: accents[a], justifyContent: 'center', paddingLeft: 10 }}>
              <Label color={a === 'recpy' ? '#fff' : '#000'}>{a}</Label>
            </View>
          ))}
        </View>
      </Section>
    </>
  );
}

export default function Kit() {
  const [mode, setMode] = useState<ScreenMode>('theme');
  const [app, setApp] = useState<AppId>('repr');
  const [slabStyle, setSlabStyle] = useState<SlabStyle>('ink');
  return (
    <Screen mode={mode} app={app} slabStyle={slabStyle} scroll>
      <View style={{ paddingTop: 16, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Mark />
          <Label tone="ink">Repr UI kit · direction A</Label>
        </View>
        <Segmented
          accessibilityLabel="Screen mode"
          options={[
            { value: 'theme', label: 'Follow phone' },
            { value: 'black', label: 'Black' },
          ]}
          value={mode}
          onChange={setMode}
        />
        <Segmented
          accessibilityLabel="Slab style"
          options={[
            { value: 'ink', label: 'Slab: ink' },
            { value: 'accent', label: 'Slab: accent' },
          ]}
          value={slabStyle}
          onChange={setSlabStyle}
        />
        <Segmented
          accessibilityLabel="App accent"
          options={[
            { value: 'repr', label: 'Repr' },
            { value: 'runr', label: 'runr' },
            { value: 'recpy', label: 'Recpy' },
            { value: 'goosie', label: 'Goosie' },
          ]}
          value={app as 'repr' | 'runr' | 'recpy' | 'goosie'}
          onChange={setApp}
        />
      </View>
      <Body2 app={app} />
    </Screen>
  );
}
