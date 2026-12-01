// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * "What Goosie knows": the memories by group with counts, a chevron to edit each, a red egg on
 * an allergy line, and a red text button "Forget everything" (one confirm, then a 5 s Undo bar). No slab.
 */
import { useCallback, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { BackIcon, ChevronRight, UndoBar } from '@goose/ui-native'
import { Body, Egg, Label, Screen, target, useTheme } from '@/ui'
import { deviceUtcOffset } from '../../coach/engine'
import type { Memory, MemoryDraft } from '../../goosie/contracts'
import { localDay } from '../../memory/dates'
import { useMemoryStore } from '../../memory/store'
import { ForgetSheet, LimitSheet } from './ForgetSheet'
import { MemoryEditSheet } from './MemoryEditSheet'
import { groupMemories, limitQuestion, type MemoryRow } from './groups'
import { useLimitLink } from './useLimitLink'

interface UndoState {
  label: string
  token: number
  run: () => Promise<void>
}

function BackBar({ onBack }: { onBack: () => void }) {
  const { palette } = useTheme()
  return (
    <View style={{ minHeight: target.min + 8, flexDirection: 'row', alignItems: 'center', gap: 16, paddingTop: 8 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} hitSlop={8} style={{ minHeight: target.min, minWidth: target.min, justifyContent: 'center' }}>
        <BackIcon size={20} color={palette.ink} />
      </Pressable>
      <Label accessibilityRole="header">What Goosie knows</Label>
    </View>
  )
}

function Row({ row, onPress }: { row: MemoryRow; onPress: () => void }) {
  const { palette } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.allergy ? 'Allergy. ' : ''}${row.memory.text}${row.sub ? `. ${row.sub}` : ''}. Edit`}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 12,
        backgroundColor: pressed ? palette.hair2 : 'transparent',
      })}
    >
      <Egg state={row.allergy ? 'done' : 'planned'} size={14} color={row.allergy ? palette.warn : undefined} label={null} />
      <View style={{ flex: 1 }}>
        <Body>{row.memory.text}</Body>
        {row.sub ? <Body size="secondary" tone="ink3" style={{ marginTop: 2 }}>{row.sub}</Body> : null}
      </View>
      <ChevronRight size={18} color={palette.ink3} />
    </Pressable>
  )
}

export function KnowsScreen() {
  const router = useRouter()
  const store = useMemoryStore()
  const { palette } = useTheme()
  const [list, setList] = useState<Memory[] | null>(null)
  const [editing, setEditing] = useState<Memory | null>(null)
  const [deleting, setDeleting] = useState<Memory | null>(null)
  const [asking, setAsking] = useState(false)
  const [forgetting, setForgetting] = useState(false)
  const [undo, setUndo] = useState<UndoState | null>(null)
  const tokens = useRef(0)
  const link = useLimitLink()
  const [clock, setClock] = useState(0)

  const day = () => localDay(Date.now(), deviceUtcOffset(Date.now()))
  const reload = useCallback(async () => {
    const now = Date.now()
    try {
      setList(await store.current(localDay(now, deviceUtcOffset(now))))
    } catch {
      setList([])
    }
    setClock(now)
  }, [store])
  useFocusEffect(useCallback(() => { void reload() }, [reload]))

  const offerUndo = useCallback((label: string, run: () => Promise<void>) => {
    setUndo({ label, token: ++tokens.current, run })
  }, [])

  const remove = useCallback(async (m: Memory, clearedProposal?: string) => {
    setDeleting(null)
    setAsking(false)
    await store.remove(m.id)
    await reload()
    offerUndo('Forgot it', async () => {
      await store.restore(m.id)
      if (clearedProposal) await link.undoClear(clearedProposal)
      await reload()
    })
  }, [store, reload, offerUndo, link])

  // Delete flow: a memory linked to a limit that is still on asks first; everything else is deleted at once.
  const startDelete = async (m: Memory) => {
    if (m.limitArea && (await link.isOn(m.limitArea))) {
      setDeleting(m)
      setAsking(true)
    } else void remove(m)
  }

  const save = async (id: string, patch: Partial<MemoryDraft>) => {
    setEditing(null)
    try { await store.update(id, patch, Date.now()) } catch { /* the sheet only offers valid values */ }
    await reload()
  }

  const forgetAll = async () => {
    setForgetting(false)
    const ids = await store.forgetAll(Date.now())
    await reload()
    if (ids.length) offerUndo('Forgot everything', async () => { await store.restoreAll(ids); await reload() })
  }

  const back = () => (router.canGoBack() ? router.back() : router.replace('/' as never))
  const groups = list ? groupMemories(list, deviceUtcOffset(clock)) : []

  return (
    <Screen
      mode="theme"
      app="repr"
      scroll
      footer={undo ? (
        <UndoBar
          label={undo.label}
          token={undo.token}
          onUndo={() => { const u = undo; setUndo(null); void u.run() }}
          onExpire={() => { setUndo(null); void store.purge(Date.now(), day()).catch(() => {}) }}
        />
      ) : undefined}
    >
      <BackBar onBack={back} />
      <Body tone="ink2" style={{ marginTop: 12 }}>Only what you asked me to keep. It stays on this phone.</Body>

      {list === null ? null : groups.length === 0 ? (
        <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: 16 }}>
          <Body tone="ink2">Nothing yet. Tell Goosie to remember something and it shows up here.</Body>
        </View>
      ) : (
        <>
          {groups.map((g) => (
            <View key={g.kind} style={{ marginTop: 16, borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: 16 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Label tone="ink2">{g.title}</Label>
                <Label tone="ink3">{String(g.count)}</Label>
              </View>
              <View style={{ marginTop: 4 }}>
                {g.rows.map((r) => <Row key={r.memory.id} row={r} onPress={() => setEditing(r.memory)} />)}
              </View>
            </View>
          ))}
          <View style={{ marginTop: 32, borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: 8 }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Forget everything" onPress={() => setForgetting(true)} style={{ minHeight: 56, justifyContent: 'center' }}>
              <Body tone="warn">Forget everything</Body>
            </Pressable>
          </View>
        </>
      )}

      <MemoryEditSheet
        memory={editing}
        today={localDay(clock, deviceUtcOffset(clock))}
        onClose={() => setEditing(null)}
        onSave={(id, patch) => { void save(id, patch) }}
        onDelete={(m) => { setEditing(null); void startDelete(m) }}
      />
      <LimitSheet
        visible={asking && !!deleting?.limitArea}
        question={deleting?.limitArea ? limitQuestion(deleting.limitArea) : ''}
        onKeepLimit={() => { if (deleting) void remove(deleting) }}
        onClearLimit={() => {
          const m = deleting
          if (!m) return
          void link.clear(m.limitArea!).then((r) => remove(m, r.ok ? r.proposalId : undefined))
        }}
        onCancel={() => { setAsking(false); setDeleting(null) }}
      />
      <ForgetSheet visible={forgetting} count={list?.length ?? 0} onForget={() => { void forgetAll() }} onCancel={() => setForgetting(false)} />
    </Screen>
  )
}
