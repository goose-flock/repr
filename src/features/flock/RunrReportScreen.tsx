// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { Body, Label, Pill, Screen, fontFamily, useTheme } from '@/ui'
import { useRepos } from '@/app/_db'
import { useCoach } from '@/features/coach/useCoach'
import { receiveFromLink } from '@/flock/inbox'
import { previewRunLink, runPreviewLine } from '@/flock/preview'

/**
 * `repr://runr/report?e=<base64url JSON>`: runr's "Send to Repr" (the fallback when no inbox transport exists). There is no
 * sender to check, so the screen reads the link, shows the run (date, distance, time) and asks first: nothing is written until
 * the person taps "Add". "Not now" goes back without writing. The run then lands in History and the coach counts it.
 */
export default function RunrReportScreen() {
  const { e } = useLocalSearchParams<{ e?: string }>()
  const repos = useRepos()
  const coach = useCoach()
  const router = useRouter()
  const { palette } = useTheme()
  const payload = typeof e === 'string' ? e : undefined
  const preview = useMemo(() => previewRunLink(payload), [payload])
  const [adding, setAdding] = useState(false)
  const [failed, setFailed] = useState(false)

  const notNow = () => (router.canGoBack() ? router.back() : router.replace('/'))
  const add = () => {
    if (adding) return
    setAdding(true)
    void receiveFromLink(payload, { repos, coach }).then(
      (r) => {
        if (r.kind === 'imported') router.replace('/history')
        else { setAdding(false); setFailed(true) }
      },
      () => { setAdding(false); setFailed(true) },
    )
  }

  const unreadable = !preview || failed
  return (
    <Screen mode="theme">
      <View style={{ paddingTop: 28, gap: 12 }}>
        <Label>From Runr</Label>
        <Body size="title" color={palette.ink} style={{ fontFamily: fontFamily.numBold, fontSize: 44, lineHeight: 44 }} accessibilityRole="header">
          {unreadable ? 'Repr could not read that run.' : 'Add this run from Runr?'}
        </Body>
        {unreadable ? <Body size="secondary" tone="ink2">Nothing was added. Open Runr and send the run again.</Body> : null}
        {unreadable ? <View style={{ flexDirection: 'row', marginTop: 12 }}><Pill height={44} label="Back to Today" onPress={() => router.replace('/')} /></View> : null}
        {!unreadable && preview ? (
          <>
            <Body size="secondary" tone="ink2">{runPreviewLine(preview)}</Body>
            <View style={{ flexDirection: 'row', gap: 12, marginTop: 20 }}>
              <Pill inverted height={56} label={adding ? 'Adding...' : 'Add'} onPress={add} />
              <Pill height={56} label="Not now" onPress={notNow} />
            </View>
          </>
        ) : null}
      </View>
    </Screen>
  )
}
