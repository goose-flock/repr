// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppState, View } from 'react-native'
import { Body, Label, Pill, Sheet } from '@/ui'
import { useRepos } from '@/app/_db'
import { coachNow, useCoach } from '@/features/coach/useCoach'
import { acceptHeld, declineHeld, heldEvents, receiveFromSender, shownSender, type InboxDeps, type ShownSender } from '@/flock/inbox'
import { notifyRunImported } from '@/flock/changed'
import { runrLink } from '@/flock/link'
import { syncRunPlan } from '@/flock/sync'
import { syncSessionsToNibbl } from '@/flock/nibbl'
import { nibblLink } from '@/flock/nibblLink'
import { flockLink } from '@goose/flock-link'
import { drainInbox } from '@goose/flock-link/inbox'

/**
 * Mounted once under the data provider. It takes in what other flock apps stored in Repr's `@goose/flock-link` queue while Repr
 * was closed or running (drained on mount, on `onFlockEvent` and when the app comes to the front), asks the person once before
 * trusting a runr Repr does not know ("Accept runs from this Runr?"; the answer is per package and signing
 * certificate, so it covers every Runr signed with that certificate, not one build), and at start tells runr the next run
 * day when a quiet transport exists. Renders nothing unless it has to ask. On web there is no inbox: it does nothing.
 */
export function FlockInbox() {
  const repos = useRepos()
  const coach = useCoach()
  const deps = useMemo<InboxDeps>(() => ({ repos, coach }), [repos, coach])
  // the sender the question is about (null = no question); Accept and "Not now" act on that sender only
  const [shown, setShown] = useState<ShownSender | null>(null)
  // drains, Accept and "Not now" run one after another, so an Accept never overlaps a drain adding a held event
  const chain = useRef<Promise<void>>(Promise.resolve())
  const enqueue = useCallback((fn: () => Promise<void>) => {
    chain.current = chain.current.then(fn).catch(() => {})
  }, [])

  useEffect(() => {
    let live = true
    // a question left unanswered when the app closed is asked again
    void heldEvents(repos.kv).then((h) => live && setShown(shownSender(h)), () => {})
    void syncRunPlan({ coach, link: runrLink, kv: repos.kv }, coachNow(repos)).catch(() => {})
    const inbox = flockLink
    if (!inbox) return () => { live = false }
    // one drain at a time: `drainInbox` peeks, handles and acks one entry at a time. A thrown handler (a database failure) leaves
    // the entry in the queue for the next drain, and the drain stops there (entries behind it wait); an entry peeked too often is dropped by the kit (Repr keeps no inbox log).
    const take = () => {
      enqueue(async () => {
        await drainInbox(inbox, async (entry) => {
          const r = await receiveFromSender(entry.event, { packageName: entry.sender, certSha256: entry.cert }, deps, Date.now())
          if (r.kind === 'imported') notifyRunImported()
          if (live && r.kind === 'needs-accept') setShown(shownSender(r.held))
          return 'done'
        }, { onDrop: () => {} })
        // sessions finished while Nibbl was missing or the app was closed catch up when Repr starts or comes forward
        await syncSessionsToNibbl({ repos, link: nibblLink, kv: repos.localKv }, Date.now()).catch(() => {})
      })
    }
    take()
    const sub = inbox.addListener('onFlockEvent', take)
    const app = AppState.addEventListener('change', (s) => { if (s === 'active') take() })
    return () => { live = false; sub.remove(); app.remove() }
  }, [deps, coach, repos, enqueue])

  // another sender may still be waiting after this one was answered: ask about it next
  const refresh = async () => setShown(shownSender(await heldEvents(repos.kv)))
  const accept = () => {
    const who = shown
    setShown(null)
    enqueue(async () => {
      const rs = await acceptHeld(deps, who)
      if (rs.some((r) => r.kind === 'imported')) notifyRunImported()
      await refresh()
    })
  }
  const notNow = () => {
    const who = shown
    setShown(null)
    enqueue(async () => {
      await declineHeld(repos.kv, who)
      await refresh()
    })
  }
  return (
    <Sheet scroll={false} visible={shown !== null} onClose={notNow}>
      <Label>From Runr</Label>
      <Body size="title" style={{ marginTop: 10 }}>Accept runs from this Runr?</Body>
      <Body size="secondary" tone="ink2" style={{ marginTop: 10 }}>
        This Runr was not installed from the Play Store, so Repr cannot tell it from another app signed the same way. Accept it
        once and runs from any Runr signed with this certificate go into your history and your coach. Nothing leaves your phone.
      </Body>
      {shown ? (
        <Body size="secondary" tone="ink3" style={{ marginTop: 10 }}>
          Certificate {shown.certSha256.slice(0, 8)}…{shown.certSha256.slice(-4)}
        </Body>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 12, marginTop: 20 }}>
        <Pill inverted height={56} label="Accept" onPress={accept} />
        <Pill height={56} label="Not now" onPress={notNow} />
      </View>
    </Sheet>
  )
}
