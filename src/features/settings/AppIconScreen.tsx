// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// /app-icon: the three launcher icon sets, one tap switches (@goose/app-icons).
import { View } from 'react-native'
import { useRouter } from 'expo-router'
import { AppIconPicker, type AppIconSet } from '@goose/app-icons'
import { Body, Label, Pill, Screen, space } from '@/ui'
import { ICON_SETS } from './iconSets'

const PREVIEWS = {
  clay: require('../../../assets/icons/clay/preview.png'),
  cutout: require('../../../assets/icons/cutout/preview.png'),
  monogram: require('../../../assets/icons/monogram/preview.png'),
} as const

const SETS: AppIconSet[] = ICON_SETS.map((s) => ({ ...s, preview: PREVIEWS[s.id] }))

export default function AppIconScreen() {
  const router = useRouter()
  return (
    <Screen mode="theme" app="repr" scroll>
      <View style={{ paddingTop: space[24], gap: space[8] }}>
        <Label>You</Label>
        <Body size="title" accessibilityRole="header">App icon</Body>
      </View>
      <AppIconPicker sets={SETS} note="Repr closes once while the icon switches." style={{ marginTop: space[24] }} />
      <Pill label="Done" height={44} inverted onPress={() => router.back()} style={{ marginTop: space[32], alignSelf: 'flex-start' }} />
    </Screen>
  )
}
