// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// /signin: a modal sheet, one slab. Returns to where it came from.
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useRouter } from 'expo-router'
import { Body, Label, Pill, Screen, Slab, space } from '@/ui'
import { useAuth } from '@/auth/useAuth'

export default function SignInScreen() {
  const router = useRouter()
  const auth = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const left = useRef(false)

  // However the sign-in finished (the browser's result, or the link after Android had closed the app): leave.
  useEffect(() => {
    if (auth.status === 'signed-in' && !left.current) {
      left.current = true
      router.back()
    }
  }, [auth.status, router])

  async function go() {
    setBusy(true)
    setError(null)
    const r = await auth.signIn()
    setBusy(false)
    if (r.status === 'error') setError('Could not sign in. Try again.')
    else if (r.status === 'login_required') setError('Sign in did not finish. Try again.')
  }

  return (
    <Screen
      mode="theme"
      app="repr"
      footer={<Slab label="Sign in" figure={{ value: busy ? 'Opening' : 'Continue' }} onPress={busy ? undefined : go} />}
    >
      <View style={{ paddingTop: space[24], gap: space[12], flex: 1 }}>
        <Label>Account</Label>
        <Body size="title">Sign in to talk to Goosie</Body>
        <Body tone="ink2">Goosie needs an account. The rest of Repr works without one.</Body>
        {error ? <Body size="secondary" tone="warn">{error}</Body> : null}
        <Pill label="Not now" height={44} onPress={() => router.back()} style={{ alignSelf: 'flex-start', marginTop: space[12] }} />
      </View>
    </Screen>
  )
}
