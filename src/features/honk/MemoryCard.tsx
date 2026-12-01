// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The memory rows of the chat. Two kinds, square-cornered like the proposal card:
 * - "Remembered · Undo": the person said "remember X", it is already saved, Undo for 5 seconds;
 * - a Keep card for something Goosie inferred: label REMEMBER, the sentence, [Edit] [Keep]. Nothing is stored until Keep.
 */
import { useEffect, useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { useRouter } from 'expo-router'
import { Body, DrainLine, Label, Pill, fontFamily, flockOrange, useTheme } from '@/ui'
import { MEMORY_TEXT_MAX, UNDO_MS } from '@/goosie/contracts'
import { memoryCardView } from '@/honk/items'
import type { ChatItem } from '@/honk/types'
import { useUndoSeconds } from '../coach/ProposalCard'

type MemoryItem = Extract<ChatItem, { kind: 'memory' }>

export interface MemoryCardProps {
  item: MemoryItem
  /** The row was made on this visit to the chat, so its Undo window is open. An older row has no Undo. */
  fresh: boolean
  onKeep: (itemId: string, text?: string) => void
  onUndo: (itemId: string) => void
  onDismiss: (itemId: string) => void
}

export function MemoryCard({ item, fresh, onKeep, onUndo, onDismiss }: MemoryCardProps) {
  const { palette } = useTheme()
  const view = memoryCardView(item)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(view.text)
  const undoable = item.status === 'saved' && fresh
  const left = useUndoSeconds(undoable)
  const [expired, setExpired] = useState(false)
  // the window closes by itself; the saved row then just says Remembered
  useWindow(undoable, () => setExpired(true))
  const router = useRouter()

  // a list read ("what do you know about me?"): the reply holds the list, this row the way to edit it
  if (item.out.status === 'listed') {
    return (
      <Pressable accessibilityRole="link" accessibilityLabel="See and edit all, What Goosie knows" onPress={() => router.push('/goosie/knows')} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}>
        <Label tone="ink2">See and edit all</Label>
      </Pressable>
    )
  }

  if (item.status === 'undone' || item.status === 'dismissed') {
    return (
      <Body size="secondary" tone="ink3">
        {item.status === 'undone' ? 'Not remembered.' : 'Not kept.'}
      </Body>
    )
  }

  const box = { backgroundColor: palette.raise, borderWidth: 1, borderColor: palette.hair2 } as const

  if (item.status === 'saved' || item.status === 'kept') {
    const showUndo = undoable && !expired
    return (
      <View accessibilityLabel={`Remembered. ${view.text}`} style={box}>
        <View style={{ padding: 16, gap: 8 }}>
          <Label>{view.label}</Label>
          <Body>{view.text}</Body>
          {view.sub ? <Body size="secondary" tone="ink2">{view.sub}</Body> : null}
        </View>
        {showUndo ? (
          <View style={{ borderTopWidth: 1, borderTopColor: palette.hair }}>
            <DrainLine seconds={left} total={Math.ceil(UNDO_MS / 1000)} color={flockOrange} />
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, paddingHorizontal: 16 }}>
              <Label tone="ink">Remembered</Label>
              <Pressable accessibilityRole="button" accessibilityLabel="Undo, do not remember this" onPress={() => onUndo(item.id)} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center' }}>
                <Label tone="ink2">{`Undo ${left} s`}</Label>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    )
  }

  // open: the Keep card
  return (
    <View accessibilityLabel={`Remember? ${view.text}`} style={box}>
      <View style={{ padding: 16, gap: 12 }}>
        <Label>{view.label}</Label>
        {editing ? (
          <TextInput
            value={draft}
            onChangeText={setDraft}
            multiline
            autoFocus
            maxLength={MEMORY_TEXT_MAX}
            accessibilityLabel="What to remember"
            style={{ fontFamily: fontFamily.wordRegular, fontSize: 20, lineHeight: 26, color: palette.ink, borderBottomWidth: 1, borderBottomColor: palette.hair, paddingVertical: 4 }}
          />
        ) : (
          <Body size="title" style={{ fontSize: 22, lineHeight: 28 }}>{view.text}</Body>
        )}
        {view.sub ? <Body size="secondary" tone="ink2">{view.sub}</Body> : null}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            {editing ? (
              <Pill label="Not now" height={44} onPress={() => onDismiss(item.id)} style={{ alignSelf: 'stretch' }} />
            ) : (
              <Pill label="Edit" height={44} onPress={() => { setDraft(view.text); setEditing(true) }} style={{ alignSelf: 'stretch' }} />
            )}
          </View>
          <View style={{ flex: 1 }}>
            <Pill label="Keep" height={44} inverted onPress={() => onKeep(item.id, editing ? draft.trim() : undefined)} style={{ alignSelf: 'stretch' }} />
          </View>
        </View>
      </View>
    </View>
  )
}


/** Calls `onEnd` once UNDO_MS after `active` turned on. */
function useWindow(active: boolean, onEnd: () => void): void {
  useEffect(() => {
    if (!active) return
    const t = setTimeout(onEnd, UNDO_MS)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])
}
