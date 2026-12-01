// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * You screen, the "Goosie" section: sign in or out, consent, "What Goosie knows", "What Goosie saw" with tokens, delete
 * chat history.
 */
import { useCallback, useState, type ReactNode } from 'react'
import { Modal, Pressable, ScrollView, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { deviceUtcOffset } from '@/coach'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Body, Label, Pill, Segmented, gutter, space, useTheme } from '@/ui'
import { useRepos } from '@/app/_db'
import { session } from '@/auth/instance'
import { useAuth } from '@/auth/useAuth'
import { ASK_COACH_ENABLED, consentValid, readConsent, writeConsent, type ConsentRecord } from '@/honk/consent'
import { clearLog, readLog, type LogEntry } from '@/honk/log'
import { planFromToken } from '@/honk/plan'
import { localDate } from '@/honk/prompt'
import { useMemoryStore } from '@/memory/store'
import { deleteThread } from '@/honk/thread'
import { sawRowLabel, sizeLabel, tokenTotals } from './format'
import { files } from './runtime'

const ON_OFF = [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }] as const

function Block({ title, children }: { title: string; children: ReactNode }) {
  const { palette } = useTheme()
  return (
    <View style={{ marginTop: space[32], borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: space[16] }}>
      <Label>{title}</Label>
      <View style={{ marginTop: space[16], gap: space[20] }}>{children}</View>
    </View>
  )
}

function SawModal({ entries, onClose }: { entries: LogEntry[]; onClose: () => void }) {
  const { palette } = useTheme()
  const insets = useSafeAreaInsets()
  const [open, setOpen] = useState<LogEntry | null>(null)
  return (
    <Modal visible animationType="fade" onRequestClose={open ? () => setOpen(null) : onClose}>
      <View style={{ flex: 1, backgroundColor: palette.ground, paddingTop: insets.top, paddingHorizontal: gutter }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: space[16] }}>
          <Label>What Goosie saw</Label>
          <Pill label={open ? 'Back' : 'Close'} height={44} onPress={open ? () => setOpen(null) : onClose} />
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 16 }}>
          {open ? (
            <Body size="secondary" tone="ink2" selectable>{open.body}</Body>
          ) : entries.length === 0 ? (
            <Body tone="ink2">Nothing has been sent yet.</Body>
          ) : (
            <>
            <Body size="secondary" tone="ink2" style={{ paddingBottom: space[12] }}>{tokenTotals(entries)}</Body>
            {[...entries].reverse().map((e, i) => (
              <Pressable
                key={`${e.at}-${i}`}
                accessibilityRole="button"
                onPress={() => setOpen(e)}
                style={{ minHeight: 56, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: palette.hair2 }}
              >
                <Body>{sawRowLabel(e)}</Body>
                <Body size="secondary" tone="ink3">{sizeLabel(e.body.length)}, exactly as sent</Body>
              </Pressable>
            ))}
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  )
}

function LinkRow({ title, value, onPress }: { title: string; value: string; onPress: () => void }) {
  const { palette } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? `${title}. ${value}` : title}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: space[12],
        borderTopWidth: 1,
        borderTopColor: palette.hair2,
        backgroundColor: pressed ? palette.hair2 : 'transparent',
      })}
    >
      <Body>{title}</Body>
      <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: space[8] }}>
        {value ? <Body size="secondary" tone="ink2" numberOfLines={1} style={{ flexShrink: 1 }}>{value}</Body> : null}
        <Body size="secondary" tone="ink3">›</Body>
      </View>
    </Pressable>
  )
}

export function YouHonkSection() {
  // sign-in, consent and chat history exist only for Goosie, so the whole section goes with it
  if (!ASK_COACH_ENABLED) return null
  return <YouHonkSectionOn />
}

function YouHonkSectionOn() {
  const repos = useRepos()
  const router = useRouter()
  const auth = useAuth()
  const [consent, setConsent] = useState<ConsentRecord | null>(null)
  const [plan, setPlan] = useState<'founder' | 'pro' | 'none' | null>(null)
  const [saw, setSaw] = useState<LogEntry[] | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const memory = useMemoryStore()
  const [known, setKnown] = useState<number | null>(null)

  // Re-read on every visit: the consent screen is a separate route.
  useFocusEffect(
    useCallback(() => {
      let live = true
      readConsent(repos.kv).then((r) => live && setConsent(r)).catch(() => {})
      const now = Date.now()
      memory.count(localDate(now, deviceUtcOffset(now)).date).then((n) => live && setKnown(n)).catch(() => live && setKnown(null))
      if (auth.status === 'signed-in') {
        session.getAccessToken().then((t) => live && setPlan(planFromToken(t))).catch(() => live && setPlan(null))
      } else setPlan(null)
      return () => { live = false }
    }, [repos, auth.status, memory]),
  )

  const on = consentValid(consent)
  const signedIn = auth.status === 'signed-in'
  const status = !signedIn
    ? 'Sign in to use it'
    : plan === 'none'
      ? 'Needs Honk'
      : on
        ? plan ? `On, ${plan} plan` : 'On'
        : plan ? `Off, ${plan} plan` : 'Off'

  async function setConsentSwitch(v: 'on' | 'off') {
    if (v === 'on') {
      router.push('/coach/consent') // consent is asked in full, never flipped by a switch
      return
    }
    setConsent(await writeConsent(repos.kv, 'no'))
  }

  async function showSaw() {
    setSaw(await readLog(files.log))
  }

  async function deleteHistory() {
    // "What Honk saw" holds the same health data as the thread, so deleting the history clears both
    await deleteThread(files.thread)
    await clearLog(files.log)
    setMessage('Chat history and what Goosie saw are deleted.')
  }

  return (
    <>
      <Block title="Goosie">
        <View style={{ gap: space[8] }}>
          <Label tone="ink2">Account</Label>
          <Body>{auth.status === 'loading' ? ' ' : signedIn ? 'Signed in' : 'Not signed in'}</Body>
          <Body size="secondary" tone="ink2">Only Goosie needs an account. Everything else works without one.</Body>
          {signedIn ? (
            <Pill label="Sign out" height={44} onPress={() => void auth.signOut()} style={{ alignSelf: 'flex-start' }} />
          ) : (
            <Pill label="Sign in" height={44} onPress={() => router.push('/signin')} style={{ alignSelf: 'flex-start' }} />
          )}
        </View>

        <View style={{ gap: space[8] }}>
          <Label tone="ink2">Goosie</Label>
          <Body>{status}</Body>
          <Segmented options={ON_OFF} value={on ? 'on' : 'off'} onChange={(v) => void setConsentSwitch(v)} accessibilityLabel="Let Goosie read my training" />
          <Body size="secondary" tone="ink2">Let Goosie read my training. Off, nothing leaves this phone.</Body>
          {signedIn && plan && plan !== 'none' ? <Body size="secondary" tone="ink3">Runs on Honk · {plan}</Body> : null}
          <LinkRow title="Tell Goosie…" value="Change the plan, or ask why" onPress={() => router.push({ pathname: '/coach/ask', params: { from: 'you' } })} />
          <LinkRow title="What Goosie knows" value={known === null ? '' : known === 1 ? '1 memory' : `${known} memories`} onPress={() => router.push('/goosie/knows')} />
        </View>

        <View style={{ gap: space[12] }}>
          <Label tone="ink2">Your data</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[8] }}>
            <Pill label="What Goosie saw" height={44} onPress={() => void showSaw()} />
            <Pill label="Delete chat history" height={44} onPress={() => void deleteHistory()} />
          </View>
          {message ? <Body size="secondary" tone="ink2">{message}</Body> : null}
        </View>
      </Block>
      {saw ? <SawModal entries={saw} onClose={() => setSaw(null)} /> : null}
    </>
  )
}
