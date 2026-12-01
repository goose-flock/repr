// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// /coach/ask: Goosie in Repr. No bubbles: the person's words indented under
// YOU, Goosie's quoted engine sentences in flock orange, activity lines, chips, and square cards inline.
import { useCallback, useEffect, useRef, useState } from 'react'
import { KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View, type ScrollViewInstance, type TextInputInstance } from 'react-native'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Path } from 'react-native-svg'
import { Body, Label, Mark, Pill, Screen, Slab, fontFamily, flockOrange, flockOrangeOnPaper, gutter, space, useTheme } from '@/ui'
import { useRepos } from '@/app/_db'
import { useAuth } from '@/auth/useAuth'
import { consentValid, readConsent } from '@/honk/consent'
import { BODY_AREAS, guessArea, hasPainWords } from '@/honk/pain'
import { hideChoicesTail } from '@/honk/choices'
import { activeChoices } from '@/honk/items'
import { segments } from '@/honk/quote'
import type { ChatItem } from '@/honk/types'
import type { BodyArea } from '@/coach/types'
import { ProposalCard } from '../coach/ProposalCard'
import { isProgramProposal, usesRunr } from '../coach/proposalCard.state'
import { ActivityRow } from './ActivityRow'
import { ChoiceChips } from './ChoiceChips'
import { MemoryCard } from './MemoryCard'
import { readAskParams, resolveAskGate, suggestionsFor } from './route'
import { SetupHeader, SetupTapsLink } from './SetupHeader'
import { CHAT_PLACEHOLDER, countAnswers, hasProgramCard, setupPlaceholder, setupStep } from './setupProgress'
import { useAskChat } from './useAskChat'

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const { palette } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={{
        height: 36, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 18, borderWidth: 1,
        borderColor: on ? 'transparent' : palette.hair, backgroundColor: on ? palette.invBg : 'transparent',
      }}
    >
      <Text style={{ fontFamily: fontFamily.wordMedium, fontSize: 15, color: on ? palette.invFg : palette.ink2, includeFontPadding: false }}>{label}</Text>
    </Pressable>
  )
}

function CoachText({ item }: { item: Extract<ChatItem, { kind: 'coach' }> }) {
  const { palette } = useTheme()
  const flock = palette.name === 'light' ? flockOrangeOnPaper : flockOrange
  // a Choices line is never words: it is cut while the reply streams and was cut for good when it finished
  const text = hideChoicesTail(item.text)
  if (text.trim() === '') return null
  const parts = segments(text, item.quotes ?? [])
  return (
    <View>
      <Body>
        {parts.map((p, i) => (
          <Text key={i} style={p.quoted ? { color: flock } : undefined}>{p.text}</Text>
        ))}
      </Body>
      {item.masked ? <Body size="secondary" tone="ink3" style={{ marginTop: 4 }}>A number here is not from your plan.</Body> : null}
    </View>
  )
}

interface RowProps {
  item: ChatItem
  chat: ReturnType<typeof useAskChat>
  /** The id of the program proposal the "Apply program" slab applies, and how many times it was asked to. */
  slab: { proposalId: string | null; tick: number }
  onChangeSomething: () => void
}

function Row({ item, chat, slab, onChangeSomething }: RowProps) {
  switch (item.kind) {
    case 'user':
      return (
        <View style={{ paddingLeft: space[24], gap: 4 }}>
          <Label>You</Label>
          <Body tone="ink2">{item.text}</Body>
        </View>
      )
    case 'coach':
      return <CoachText item={item} />
    case 'activity':
      return <ActivityRow label={item.label} />
    case 'memory':
      return <MemoryCard item={item} fresh={chat.isFreshMemory(item.id)} onKeep={(id, t) => void chat.keepMemory(id, t)} onUndo={(id) => void chat.undoMemory(id)} onDismiss={chat.dismissMemory} />
    case 'proposal': {
      const todayLine = chat.after?.kind === 'today' && chat.after.proposalId === item.proposal.id
      return (
        <View style={{ gap: space[16] }}>
          <ProposalCard
            key={item.proposal.id}
            proposal={item.proposal}
            onApply={chat.apply}
            onDecline={chat.decline}
            onUndo={chat.undo}
            decided={item.status === 'open' ? undefined : item.status}
            onChange={isProgramProposal(item.proposal) ? onChangeSomething : undefined}
            applyTick={slab.proposalId === item.proposal.id ? slab.tick : undefined}
          />
          {todayLine ? <Body>{"It's on Today."}</Body> : null}
        </View>
      )
    }
    default:
      return null
  }
}

function SendArrow({ color }: { color: string }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" accessible={false}>
      <Path d="M12 19V5M5.5 11.5L12 5l6.5 6.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  )
}

/** Shown above the composer when the typed message holds a pain word. The message is still sent. */
function PainActions({ text, chat }: { text: string; chat: ReturnType<typeof useAskChat> }) {
  const [picked, setPicked] = useState<BodyArea | null>(null)
  const [done, setDone] = useState<string | null>(null)
  // no area is assumed: a tap must never spare a body part the person did not name
  const area: BodyArea | null = picked ?? guessArea(text)
  const name = area ? (BODY_AREAS.find((a) => a.area === area)?.label.toLowerCase() ?? area) : ''
  const run = async (kind: 'spare' | 'easy') => { if (area) setDone(await chat.painAction(kind, area)) }
  return (
    <View style={{ gap: space[12], paddingTop: space[12] }}>
      <Label>Which area</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {BODY_AREAS.map((a) => <Chip key={a.area} label={a.label} on={a.area === area} onPress={() => setPicked(a.area)} />)}
      </View>
      {area ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Pill label={`Spare my ${name} today`} height={44} onPress={() => void run('spare')} />
          <Pill label="Go easy on it for 2 weeks" height={44} onPress={() => void run('easy')} />
        </View>
      ) : null}
      {done ? <Body size="secondary" tone="flock">{done}</Body> : null}
    </View>
  )
}

const LOCAL_ALTERNATIVES: { label: string; req: Parameters<ReturnType<typeof useAskChat>['localAlternative']>[0] }[] = [
  { label: 'Make today 30 minutes', req: { kind: 'today', constraints: [{ kind: 'minutes', minutes: 30 }] } },
  { label: 'No rings today', req: { kind: 'today', constraints: [{ kind: 'without', equipment: ['rings'] }] } },
  { label: 'Feeling beat up', req: { kind: 'today', constraints: [{ kind: 'readiness', readiness: 2 }] } },
]

export default function ChatScreen() {
  const raw = useLocalSearchParams()
  const params = readAskParams(raw as Record<string, string | string[] | undefined>)
  const router = useRouter()
  const repos = useRepos()
  const auth = useAuth()
  const { palette } = useTheme()
  const insets = useSafeAreaInsets()
  const chat = useAskChat(params)
  const scroll = useRef<ScrollViewInstance>(null)
  const [consent, setConsent] = useState<boolean | null>(null)
  // Each sheet (sign-in, consent) is pushed at most once per visit. `open` is true while one is on screen.
  const asked = useRef({ signin: false, consent: false })
  const open = useRef({ signin: false, consent: false })
  const focused = useRef(false)
  const [focusTick, setFocusTick] = useState(0)
  const [localLine, setLocalLine] = useState<string | null>(null)
  const input = useRef<TextInputInstance>(null)
  const [programTick, setProgramTick] = useState(0)

  // The gate, in order: sign-in, then consent. Coming back from either sheet re-runs it; a sheet closed without the
  // thing it asked for sends the user back to where they came from.
  const gate = resolveAskGate({ status: auth.status, consentGiven: consent })
  useFocusEffect(
    useCallback(() => {
      let live = true
      focused.current = true
      open.current = { signin: false, consent: false }
      setFocusTick((t) => t + 1)
      if (auth.status === 'signed-in') {
        setConsent(null) // unknown until read: the gate waits instead of judging a stale answer
        readConsent(repos.kv).then((r) => live && setConsent(consentValid(r)))
      }
      return () => { live = false; focused.current = false }
    }, [auth.status, repos]),
  )
  useEffect(() => {
    if (!focused.current) return
    if (gate === 'signin' || gate === 'consent') {
      if (open.current[gate]) return
      if (asked.current[gate]) router.back()
      else {
        asked.current[gate] = true
        open.current[gate] = true
        router.push(gate === 'signin' ? '/signin' : '/coach/consent')
      }
    } else if (gate === 'chat') asked.current = { signin: false, consent: false }
  }, [gate, focusTick, router])

  // A send that found the session gone or the consent withdrawn: go and get it, the text stays in the composer.
  useEffect(() => {
    if (!chat.need) return
    const what = chat.need
    asked.current[what] = true
    open.current[what] = true
    router.push(what === 'signin' ? '/signin' : '/coach/consent')
    chat.clearNeed()
  }, [chat.need]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { scroll.current?.scrollToEnd({ animated: true }) }, [chat.items, chat.activity, chat.problem])

  if (gate !== 'chat' || !chat.ready) return <Screen mode="theme" app="repr">{null}</Screen>

  const setup = chat.mode === 'setup'
  const hasPain = hasPainWords(chat.draft)
  const offline = chat.problem?.kind === 'offline'
  const suggestions = suggestionsFor(params.from)
  const choices = activeChoices(chat.items, chat.busy)
  const answers = countAnswers(chat.items)
  const proposed = hasProgramCard(chat.items)

  const tapSuggestion = (s: string) => (hasPainWords(s) ? chat.setDraft(s) : chat.send(s, { fromChip: true }))
  const focusComposer = () => input.current?.focus()

  // The program card waiting for its slab: the newest program proposal that is still open (setup mode only)
  let pending: Extract<ChatItem, { kind: 'proposal' }> | null = null
  for (let i = chat.items.length - 1; i >= 0 && !pending; i--) {
    const it = chat.items[i]
    if (it.kind === 'proposal' && isProgramProposal(it.proposal) && it.status === 'open') pending = it
  }

  const startNow = async () => {
    const id = await chat.startToday()
    if (id) router.push(`/session/${id}` as never)
    else setLocalLine('Today is not a workout day. Ask Goosie for one.')
  }

  let slab = null
  if (chat.after?.kind === 'today') {
    slab = <Slab label="Today" inset figure={{ value: chat.after.title ? `Start · ${chat.after.title}` : 'Start' }} onPress={() => void startNow()} />
  } else if (chat.after?.kind === 'program') {
    slab = <Slab label="Applied" inset figure={{ value: 'Open Today' }} onPress={() => router.replace('/' as never)} />
  } else if (setup && pending) {
    slab = <Slab label={usesRunr(pending.proposal) ? 'Applies to Repr and Runr' : 'Applies to Repr'} inset figure={{ value: 'Apply program' }} onPress={() => setProgramTick((t) => t + 1)} />
  }

  const placeholder = setup ? setupPlaceholder(answers, proposed) : CHAT_PLACEHOLDER
  const canSend = chat.draft.trim() !== ''

  const footer = (
    <KeyboardAvoidingView behavior="padding">
      <View style={{ paddingHorizontal: gutter, paddingBottom: slab ? 12 : Math.max(insets.bottom, 12), paddingTop: 8, gap: 4 }}>
        {hasPain ? <PainActions text={chat.draft} chat={chat} /> : null}
        <View
          style={{
            flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderRadius: 28, borderWidth: 1, borderColor: palette.hair,
            paddingLeft: 18, paddingRight: 8, marginTop: hasPain ? space[12] : 0,
          }}
        >
          <Mark size={22} />
          <TextInput
            ref={input}
            value={chat.draft}
            onChangeText={chat.setDraft}
            placeholder={placeholder}
            placeholderTextColor={palette.ink3}
            multiline
            editable={!chat.busy}
            autoFocus={params.focus === '1'}
            accessibilityLabel="Message to Goosie"
            style={{ flex: 1, minHeight: 40, maxHeight: 120, paddingVertical: 8, fontFamily: fontFamily.wordRegular, fontSize: 17, color: palette.ink }}
          />
          {chat.busy ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Stop"
              onPress={chat.stop}
              style={{ width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: palette.hair, alignItems: 'center', justifyContent: 'center' }}
            >
              <View style={{ width: 12, height: 12, backgroundColor: palette.ink }} />
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send"
              accessibilityState={{ disabled: !canSend }}
              onPress={() => chat.send()}
              style={{
                width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
                borderWidth: 1, borderColor: canSend ? 'transparent' : palette.hair, backgroundColor: canSend ? palette.invBg : 'transparent',
              }}
            >
              <SendArrow color={canSend ? palette.invFg : palette.ink3} />
            </Pressable>
          )}
        </View>
        {setup && !slab ? <SetupTapsLink onPress={() => router.replace('/coach/setup' as never)} /> : null}
      </View>
      {slab}
    </KeyboardAvoidingView>
  )

  return (
    <Screen mode="theme" app="repr" footer={footer}>
      {setup ? (
        <SetupHeader step={setupStep(answers, proposed)} />
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: space[16], paddingBottom: space[12] }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Mark size={20} />
            <Label tone="ink">Goosie · in Repr</Label>
          </View>
          <Pill label="New chat" height={44} onPress={chat.newChat} />
        </View>
      )}
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ gap: space[20], paddingBottom: space[24] }} keyboardShouldPersistTaps="handled">
        {chat.items.length === 0 ? (
          <View style={{ gap: space[16] }}>
            <Body tone="ink2">Tell Goosie what you want. Your plan changes only when you tap Apply.</Body>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {suggestions.map((s) => <Pill key={s} label={s} height={44} onPress={() => tapSuggestion(s)} />)}
            </View>
          </View>
        ) : null}
        {chat.items.map((it) => (
          <Row
            key={`${it.kind}-${it.id}`}
            item={it}
            chat={chat}
            slab={{ proposalId: setup && pending ? pending.proposal.id : null, tick: programTick }}
            onChangeSomething={focusComposer}
          />
        ))}
        {chat.activity ? <ActivityRow label={chat.activity} live /> : null}
        <ChoiceChips choices={choices} onPick={tapSuggestion} />
        {localLine ? <Body size="secondary" tone="ink2">{localLine}</Body> : null}
        {chat.problem ? (
          <View style={{ gap: space[12] }}>
            <Body tone="warn">{chat.problem.text}</Body>
            {chat.problem.retryable && !offline ? <Pill label="Retry" height={44} onPress={chat.retry} style={{ alignSelf: 'flex-start' }} /> : null}
            {setup && (chat.problem.kind === 'plan' || chat.problem.kind === 'allowance') ? (
              <Pill label="Set up with taps instead" height={44} onPress={() => router.replace('/coach/setup' as never)} style={{ alignSelf: 'flex-start' }} />
            ) : null}
            {offline ? (
              <View style={{ gap: space[12] }}>
                <Pill label="Retry" height={44} onPress={chat.retry} style={{ alignSelf: 'flex-start' }} />
                <Label>Works without a connection</Label>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {LOCAL_ALTERNATIVES.map((a) => (
                    <Pill key={a.label} label={a.label} height={44} onPress={async () => setLocalLine(await chat.localAlternative(a.req))} />
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  )
}
