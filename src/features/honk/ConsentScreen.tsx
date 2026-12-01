// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// /coach/consent, consent v2: full screen, two equal buttons, nothing pre-selected.
import { View } from 'react-native'
import { useRouter } from 'expo-router'
import { Body, Label, Mark, Pill, Screen, space } from '@/ui'
import { useRepos } from '@/app/_db'
import { CONSENT_PROVIDER, CONSENT_TEXT, writeConsent } from '@/honk/consent'

export default function ConsentScreen() {
  const router = useRouter()
  const repos = useRepos()

  async function choose(choice: 'yes' | 'no') {
    try {
      await writeConsent(repos.kv, choice)
    } finally {
      router.back()
    }
  }

  return (
    <Screen mode="theme" app="repr" scroll>
      <View style={{ paddingTop: space[24], gap: space[16] }}>
        <Mark size={40} />
        <Label>{CONSENT_TEXT.label}</Label>
        <Body size="title" accessibilityRole="header">{CONSENT_TEXT.title}</Body>
        <Body tone="ink2">{CONSENT_TEXT.body(CONSENT_PROVIDER)}</Body>
        <Body size="secondary" tone="ink2">{CONSENT_TEXT.age}</Body>
        <View style={{ gap: space[12], marginTop: space[16] }}>
          <Pill label={CONSENT_TEXT.no} height={56} onPress={() => void choose('no')} style={{ alignSelf: 'stretch' }} />
          <Pill label={CONSENT_TEXT.yes} height={56} onPress={() => void choose('yes')} style={{ alignSelf: 'stretch' }} />
        </View>
      </View>
    </Screen>
  )
}
