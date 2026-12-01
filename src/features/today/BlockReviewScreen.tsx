// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import { useRouter } from 'expo-router'
import { Body, Label, Screen, Slab, useTheme } from '@/ui'
import type { BlockReview } from '@/coach/m2'
import { useCoach } from '@/features/coach/useCoach'
import { Hairline } from './parts'

/** The end of a block: per main move "from → to", sessions done of planned, what the next block changes. */
export function BlockReviewScreen({ block }: { block: number }) {
  const coach = useCoach()
  const router = useRouter()
  const { palette } = useTheme()
  const [review, setReview] = useState<BlockReview | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    coach.blockReview(block).then((r) => live && setReview(r), (e) => live && setError(String(e?.message ?? e)))
    return () => {
      live = false
    }
  }, [coach, block])

  const done = () => router.replace('/' as never)

  return (
    <Screen
      mode="theme"
      scroll
      footer={<Slab label="Next" figure={{ value: `Start block ${block + 2}` }} onPress={done} />}
    >
      <View style={{ height: 44, justifyContent: 'center' }}>
        <Label tone="ink">{`Block ${block + 1} review`}</Label>
      </View>
      {error ? <Body size="secondary" tone="warn" style={{ marginTop: 12 }}>{error}</Body> : null}
      {review ? (
        <>
          <Body size="title" style={{ marginTop: 12 }} accessibilityRole="header">
            {`${review.sessionsDone} of ${review.sessionsPlanned} sessions`}
          </Body>
          <View style={{ marginTop: 20 }}>
            <Label>Where you moved</Label>
            {review.moves.length === 0 ? <Body size="secondary" tone="ink2" style={{ marginTop: 8 }}>No main lifts in this block.</Body> : null}
            {review.moves.map((m, i) => (
              <View key={m.moveId}>
                {i ? <Hairline /> : null}
                <View style={{ paddingVertical: 12, gap: 4 }}>
                  <Body strong>{m.name}</Body>
                  <Body size="secondary" tone="ink3">{m.from}</Body>
                  <Body size="secondary" tone="ink">{`→ ${m.to}`}</Body>
                </View>
              </View>
            ))}
          </View>
          <View style={{ marginTop: 20, gap: 8 }}>
            <Label>Next block</Label>
            {review.next.map((t) => <Body key={t} tone="flock">{t}</Body>)}
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/coach/setup?only=level' as never)}
            style={{ minHeight: 56, justifyContent: 'center', marginTop: 20, borderTopWidth: 1, borderTopColor: palette.hair2 }}
          >
            <Body strong>Retest benchmarks</Body>
          </Pressable>
        </>
      ) : null}
    </Screen>
  )
}
