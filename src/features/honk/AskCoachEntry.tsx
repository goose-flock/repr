// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The one way into the Goosie chat from any screen (the id AskCoachEntry stays).
 * Screens place it and never reimplement it. It only opens /coach/ask: the chat screen itself walks
 * the user through sign-in and consent, and shows the offline state, so every entry behaves the same.
 */
import { Pressable, View } from 'react-native'
import { useRouter } from 'expo-router'
import { Body, Pill, fontFamily, target, useTheme } from '@/ui'
import { ASK_COACH_ENABLED } from '@/honk/consent'
import { askParams, entryLabel } from './route'

export interface AskCoachEntryProps {
  /** pill: a secondary pill (Today, program view); row: a full-width row (You); link: inline text (Finish, session menu). */
  variant: 'pill' | 'row' | 'link'
  /** Where it was tapped, so the chat opens with the right context and suggestions. */
  from: 'today' | 'session' | 'finish' | 'program' | 'you' | 'setup'
  /** Optional first message, put in the composer (never sent without a tap). */
  prompt?: string
  /** The exercise or session the question is about. */
  moveId?: string
  sessionId?: string
  /** Open with the keyboard up (the composer bar). */
  focus?: boolean
}

export function AskCoachEntry(props: AskCoachEntryProps) {
  if (!ASK_COACH_ENABLED) return null
  return <AskCoachEntryOn {...props} />
}

function AskCoachEntryOn(props: AskCoachEntryProps) {
  const router = useRouter()
  const { palette } = useTheme()
  const label = entryLabel(props)
  const open = () => router.push({ pathname: '/coach/ask', params: askParams(props) })

  if (props.variant === 'pill') return <Pill label={label} height={44} onPress={open} style={{ alignSelf: 'flex-start' }} />

  if (props.variant === 'row') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={open}
        style={{ minHeight: target.cell, justifyContent: 'center', borderTopWidth: 1, borderTopColor: palette.hair2, gap: 2, paddingVertical: 8 }}
      >
        <Body>{label}</Body>
        <Body size="secondary" tone="ink2">{props.from === 'setup' ? 'Goosie asks, you answer.' : 'Change the plan, or ask why.'}</Body>
      </Pressable>
    )
  }

  return (
    <View style={{ alignSelf: 'flex-start' }}>
      <Pressable accessibilityRole="link" accessibilityLabel={label} onPress={open} hitSlop={8} style={{ minHeight: target.min, justifyContent: 'center' }}>
        <Body size="secondary" strong style={{ textDecorationLine: 'underline', fontFamily: fontFamily.wordMedium }}>{label}</Body>
      </Pressable>
    </View>
  )
}
