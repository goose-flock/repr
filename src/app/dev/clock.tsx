// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { useRouter } from 'expo-router'
import { Body, Label, Pill, Screen } from '@/ui'
import { devClockOffset, shiftDevClock } from '@/features/coach/useCoach'
import { useRepos } from '@/app/_db'

/**
 * Dev clock: moves the coach's "now" a week at a time, so a week turn and a block review can be checked in a
 * day. Reached only by a long press on the version line in You, About. Sessions started while the clock is ahead are
 * dated in the future; "Reset" brings it back.
 */
export default function DevClock() {
  const repos = useRepos()
  const router = useRouter()
  const [offset, setOffset] = useState(0)
  useEffect(() => {
    // the offset is read from the database when the coach is first used; this screen only shows it
    const t = setTimeout(() => setOffset(devClockOffset(repos)), 50)
    return () => clearTimeout(t)
  }, [repos])
  const days = Math.round(offset / 86_400_000)
  const shift = (d: number) => void shiftDevClock(repos, d).then(setOffset)
  return (
    <Screen mode="theme">
      <View style={{ height: 44, justifyContent: 'center' }}><Label tone="ink">Coach clock</Label></View>
      <Body size="title" style={{ marginTop: 12 }}>{days === 0 ? 'Real time' : `${days} days ahead`}</Body>
      <Body size="secondary" tone="ink2" style={{ marginTop: 8 }}>Only the coach reads this clock. Go back to Today to see the week turn.</Body>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 24 }}>
        <Pill inverted height={56} label="Advance a week" onPress={() => shift(7)} />
        <Pill height={56} label="Advance a day" onPress={() => shift(1)} />
        <Pill height={56} label="Reset" onPress={() => shift(0)} />
      </View>
      <View style={{ marginTop: 24 }}><Pill height={44} label="Back to Today" onPress={() => router.replace('/' as never)} /></View>
    </Screen>
  )
}
