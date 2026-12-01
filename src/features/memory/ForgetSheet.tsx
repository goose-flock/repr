// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The two questions on "What Goosie knows": "Forget everything?" and, for a memory linked to a limit, "Also clear Repr's
 * shoulder limit?". Each has two explicit buttons; dismissing the sheet (tap outside) does nothing at all.
 */
import { Pressable, Text } from 'react-native'
import { Body, Label, Sheet, fontFamily, useTheme } from '@/ui'

function TwoWay({
  visible, title, body, primary, secondary, onPrimary, onSecondary, onDismiss,
}: {
  visible: boolean
  title: string
  body?: string
  primary: string
  secondary: string
  onPrimary: () => void
  onSecondary: () => void
  onDismiss: () => void
}) {
  const { palette } = useTheme()
  return (
    <Sheet scroll={false} visible={visible} onClose={onDismiss}>
      <Label>{title}</Label>
      {body ? <Body tone="ink2" style={{ marginTop: 10 }}>{body}</Body> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={primary}
        onPress={onPrimary}
        style={({ pressed }) => ({ marginTop: 20, minHeight: 64, justifyContent: 'center', paddingHorizontal: 20, backgroundColor: palette.invBg, opacity: pressed ? 0.88 : 1 })}
      >
        <Text style={{ fontFamily: fontFamily.numBold, fontSize: 24, color: palette.invFg }}>{primary}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={secondary} onPress={onSecondary} style={{ minHeight: 56, justifyContent: 'center', alignItems: 'center', marginTop: 4 }}>
        <Label tone="ink2">{secondary}</Label>
      </Pressable>
    </Sheet>
  )
}

/** One confirm for "Forget everything"; then the screen shows the 5 s Undo bar. */
export function ForgetSheet({ visible, count, onForget, onCancel }: { visible: boolean; count: number; onForget: () => void; onCancel: () => void }) {
  return (
    <TwoWay
      visible={visible}
      title="Forget everything?"
      body={`${count} ${count === 1 ? 'memory' : 'memories'} will be removed from this phone. You can undo for 5 seconds.`}
      primary="Forget everything"
      secondary="Keep them"
      onPrimary={onForget}
      onSecondary={onCancel}
      onDismiss={onCancel}
    />
  )
}

/** Deleting a body memory linked to a limit that is still on. `question` is `limitQuestion(area)`. */
export function LimitSheet({
  visible, question, onKeepLimit, onClearLimit, onCancel,
}: { visible: boolean; question: string; onKeepLimit: () => void; onClearLimit: () => void; onCancel: () => void }) {
  return (
    <TwoWay
      visible={visible}
      title={question}
      body="The memory is deleted either way."
      primary="Clear it too"
      secondary="Keep the limit"
      onPrimary={onClearLimit}
      onSecondary={onKeepLimit}
      onDismiss={onCancel}
    />
  )
}
