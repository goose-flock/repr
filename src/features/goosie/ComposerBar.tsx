// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The "Tell Goosie…" bar pinned above the tabs on Today and Plans: Goose Flock logo, the words, the
 * orange dot, a mic glyph. Tapping anywhere opens the chat with the keyboard up. The mic only hints at the keyboard's own
 * dictation; it records nothing.
 */
import { Pressable, View } from 'react-native'
import { useRouter } from 'expo-router'
import { Body, HonkDot, Mark, gutter, useTheme } from '@/ui'
import { ASK_COACH_ENABLED } from '@/honk/consent'
import { composerFrom } from './composerBar'

function MicGlyph({ color }: { color: string }) {
  return (
    <View accessible={false} style={{ width: 16, height: 22, alignItems: 'center' }}>
      <View style={{ width: 8, height: 13, borderRadius: 4, borderWidth: 1.5, borderColor: color }} />
      <View style={{ width: 14, height: 7, marginTop: -4, borderBottomLeftRadius: 7, borderBottomRightRadius: 7, borderWidth: 1.5, borderTopWidth: 0, borderColor: color }} />
      <View style={{ width: 1.5, height: 3, backgroundColor: color }} />
    </View>
  )
}

export function ComposerBar({ routeName }: { routeName: string }) {
  if (!ASK_COACH_ENABLED) return null
  const from = composerFrom(routeName)
  if (!from) return null
  return <ComposerBarOn from={from} />
}

function ComposerBarOn({ from }: { from: 'today' | 'program' }) {
  const router = useRouter()
  const { palette } = useTheme()
  return (
    <View style={{ backgroundColor: palette.ground, paddingHorizontal: gutter, paddingTop: 8, paddingBottom: 12 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Tell Goosie"
        onPress={() => router.push({ pathname: '/coach/ask', params: { from, focus: '1' } })}
        style={{
          minHeight: 52,
          borderRadius: 26,
          borderWidth: 1,
          borderColor: palette.hair,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingHorizontal: 18,
        }}
      >
        <Mark size={20} />
        <Body tone="ink3" style={{ flex: 1 }}>Tell Goosie…</Body>
        <HonkDot size={8} />
        <MicGlyph color={palette.ink3} />
      </Pressable>
    </View>
  )
}
