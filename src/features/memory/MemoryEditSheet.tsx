// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Edit one memory: the sentence, its kind, its end date, and Delete. */
import { useState } from 'react'
import { Pressable, TextInput } from 'react-native'
import { Body, Chips, Label, Pill, Sheet, fontFamily, useTheme } from '@/ui'
import { MEMORY_TEXT_MAX, type Memory, type MemoryDraft, type MemoryKind } from '../../goosie/contracts'
import { GROUP_ORDER, GROUP_TITLES, endOptions, resolveEnd, type EndChoice } from './groups'

export interface MemoryEditSheetProps {
  memory: Memory | null
  /** Local YYYY-MM-DD, for the end-date presets. */
  today: string
  onClose: () => void
  onSave: (id: string, patch: Partial<MemoryDraft>) => void
  onDelete: (m: Memory) => void
}

export function MemoryEditSheet({ memory, today, onClose, onSave, onDelete }: MemoryEditSheetProps) {
  return (
    <Sheet visible={memory !== null} onClose={onClose}>
      {memory ? <Form key={memory.id} memory={memory} today={today} onClose={onClose} onSave={onSave} onDelete={onDelete} /> : null}
    </Sheet>
  )
}

function Form({ memory, today, onClose, onSave, onDelete }: Omit<MemoryEditSheetProps, 'memory'> & { memory: Memory }) {
  const { palette } = useTheme()
  const [text, setText] = useState(memory.text)
  const [kind, setKind] = useState<MemoryKind>(memory.kind)
  const [end, setEnd] = useState<EndChoice>(memory.endsOn ? 'keep' : 'none')

  const ok = text.trim().length > 0

  const save = () => {
    if (!ok) return
    const patch: Partial<MemoryDraft> = {}
    if (text.trim() !== memory.text) patch.text = text
    if (kind !== memory.kind) patch.kind = kind
    const endsOn = resolveEnd(end, today, memory.endsOn)
    if (endsOn !== memory.endsOn) patch.endsOn = endsOn
    if (Object.keys(patch).length) onSave(memory.id, patch)
    else onClose()
  }

  return (
    <>
      <Label>Edit what Goosie knows</Label>
      <TextInput
        value={text}
        onChangeText={setText}
        maxLength={MEMORY_TEXT_MAX}
        multiline
        accessibilityLabel="What Goosie knows"
        placeholderTextColor={palette.ink3}
        style={{
          marginTop: 12, minHeight: 64, borderWidth: 1, borderColor: palette.hair, paddingHorizontal: 12, paddingVertical: 10,
          color: palette.ink, fontFamily: fontFamily.wordRegular, fontSize: 17, textAlignVertical: 'top',
        }}
      />
      <Body size="secondary" tone="ink3" style={{ marginTop: 6 }}>{text.length} / {MEMORY_TEXT_MAX}</Body>

      <Label tone="ink2" style={{ marginTop: 20, marginBottom: 8 }}>Kind</Label>
      <Chips
        accessibilityLabel="Kind"
        options={GROUP_ORDER.map((k) => ({ value: k, label: GROUP_TITLES[k] }))}
        value={kind}
        onChange={setKind}
      />

      <Label tone="ink2" style={{ marginTop: 20, marginBottom: 8 }}>Ends</Label>
      <Chips accessibilityLabel="Ends" options={endOptions(memory.endsOn)} value={end} onChange={setEnd} />

      <Pill label="Save" inverted onPress={save} style={{ marginTop: 24, alignSelf: 'flex-start', opacity: ok ? 1 : 0.4 }} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Delete"
        onPress={() => onDelete(memory)}
        style={{ minHeight: 56, justifyContent: 'center', marginTop: 8 }}
      >
        <Body tone="warn">Delete</Body>
      </Pressable>
    </>
  )
}
