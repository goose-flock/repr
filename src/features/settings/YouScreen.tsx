// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Modal, Pressable, ScrollView, TextInput, View } from 'react-native'
import Constants from 'expo-constants'
import { router, useFocusEffect } from 'expo-router'
import { getIcon, isIconSwitchingSupported } from '@goose/app-icons'
import { Body, FlockAbout, Figure, Label, Pill, Screen, Segmented, fontFamily, setHapticsEnabled, space, useTheme } from '@/ui'
import { DEFAULT_SETTINGS, type Settings } from '../../data/repo/profile'
import { pickImportText, shareExport } from './files'
import {
  type ExportKind, type ImportReport, DELETE_PHRASE, confirmMatches, distanceOptions, formatBytes, onOffOptions,
  restLabel, restOptions, weightOptions,
} from './logic'
import { buildExport, deleteAllLocalData, runImport, storageBytes } from './store'
import { iconLabel } from './iconSets'
import { useDb, useRepos } from './useRepos'
import { YouCoachSection } from '../coach-setup/YouCoachSection'
import { YouHonkSection } from '../honk/YouHonkSection'

function Section({ title, children }: { title: string; children: ReactNode }) {
  const { palette } = useTheme()
  return (
    <View style={{ marginTop: space[32], borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: space[16] }}>
      <Label>{title}</Label>
      <View style={{ marginTop: space[16], gap: space[20] }}>{children}</View>
    </View>
  )
}

/** One tappable row: what it is, what it is now, and a chevron. */
function LinkRow({ title, value, onPress }: { title: string; value: string; onPress: () => void }) {
  const { palette } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${value}`}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: space[12],
        backgroundColor: pressed ? palette.hair2 : 'transparent',
      })}
    >
      <Body>{title}</Body>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[8] }}>
        <Body size="secondary" tone="ink2">{value}</Body>
        <Body size="secondary" tone="ink3">›</Body>
      </View>
    </Pressable>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: space[8] }}>
      <Label tone="ink2">{label}</Label>
      {children}
    </View>
  )
}

export default function YouScreen() {
  const repos = useRepos()
  const db = useDb()
  const { palette } = useTheme()
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [busy, setBusy] = useState<'import' | 'csv' | 'json' | 'delete' | null>(null)
  const [report, setReport] = useState<ImportReport | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [bytes, setBytes] = useState<number | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [typed, setTyped] = useState('')
  const [icon, setIconId] = useState<string>(() => getIcon())
  useFocusEffect(useCallback(() => setIconId(getIcon()), []))

  const refreshSize = useCallback(() => {
    storageBytes(db).then(setBytes).catch(() => setBytes(null))
  }, [db])

  useEffect(() => {
    repos.profile.getSettings().then(setSettings).catch(() => {})
    refreshSize()
  }, [repos, refreshSize])

  async function change<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings((s) => ({ ...s, [key]: value }))
    if (key === 'haptics') setHapticsEnabled(value as boolean)
    await repos.profile.setSetting(key, value)
  }

  async function doImport() {
    setMessage(null)
    setBusy('import')
    try {
      const picked = await pickImportText()
      if (!picked) return
      setReport(await runImport(repos, picked.text))
      refreshSize()
    } catch (e) {
      setMessage(`Could not read that file. ${e instanceof Error ? e.message : ''}`.trim())
    } finally {
      setBusy(null)
    }
  }

  async function doExport(kind: ExportKind) {
    setMessage(null)
    setBusy(kind)
    try {
      const { text, sessions } = await buildExport(repos, kind)
      if (sessions === 0) setMessage('Nothing to export yet. Finish a session first.')
      else if (!(await shareExport(kind, text))) setMessage('Sharing is not available on this device.')
    } catch (e) {
      setMessage(`Export failed. ${e instanceof Error ? e.message : ''}`.trim())
    } finally {
      setBusy(null)
    }
  }

  async function doDelete() {
    setBusy('delete')
    try {
      await deleteAllLocalData(db)
      setSettings(DEFAULT_SETTINGS)
      setConfirming(false)
      setTyped('')
      setMessage('All local data deleted.')
      refreshSize()
    } catch (e) {
      setMessage(`Delete failed. ${e instanceof Error ? e.message : ''}`.trim())
    } finally {
      setBusy(null)
    }
  }

  const size = bytes === null ? null : formatBytes(bytes)
  const version = Constants.expoConfig?.version ?? '2.0.0'

  return (
    <Screen mode="theme" app="repr" scroll>
      <View style={{ paddingTop: space[24] }}>
        <Label>You</Label>
        <Body size="title" style={{ marginTop: space[8] }}>Settings</Body>
      </View>

      {/* Coach and Honk sections */}
      <YouCoachSection />
      <YouHonkSection />

      {isIconSwitchingSupported ? (
        <Section title="Appearance">
          <LinkRow title="App icon" value={iconLabel(icon)} onPress={() => router.push('/app-icon' as never)} />
        </Section>
      ) : null}

      <Section title="Units">
        <Row label="Weight">
          <Segmented options={weightOptions} value={settings.weightUnit} onChange={(v) => change('weightUnit', v)} accessibilityLabel="Weight unit" />
        </Row>
        <Row label="Distance">
          <Segmented options={distanceOptions} value={settings.distanceUnit} onChange={(v) => change('distanceUnit', v)} accessibilityLabel="Distance unit" />
        </Row>
      </Section>

      <Section title="Rest">
        <Row label={`Default rest ${restLabel(settings.defaultRestSec)}`}>
          <Segmented
            options={restOptions}
            value={String(settings.defaultRestSec)}
            onChange={(v) => change('defaultRestSec', Number(v))}
            accessibilityLabel="Default rest"
          />
        </Row>
        <Row label="Haptics">
          <Segmented options={onOffOptions} value={settings.haptics ? 'on' : 'off'} onChange={(v) => change('haptics', v === 'on')} accessibilityLabel="Haptics" />
        </Row>
      </Section>

      <Section title="Import">
        <Body size="secondary" tone="ink2">Strong or Hevy CSV, or a Repr 1 export. The format is detected. Files you have already imported are skipped.</Body>
        <Pill label={busy === 'import' ? 'Importing' : 'Choose file'} height={44} onPress={busy ? undefined : doImport} style={{ alignSelf: 'flex-start' }} />
      </Section>

      <Section title="Export">
        <Body size="secondary" tone="ink2">Every finished session, weights in kg.</Body>
        <View style={{ flexDirection: 'row', gap: space[12] }}>
          <Pill label={busy === 'csv' ? 'Preparing' : 'CSV'} height={44} onPress={busy ? undefined : () => doExport('csv')} />
          <Pill label={busy === 'json' ? 'Preparing' : 'JSON'} height={44} onPress={busy ? undefined : () => doExport('json')} />
        </View>
      </Section>

      <Section title="Sync">
        <View accessibilityState={{ disabled: true }} style={{ opacity: 0.5, gap: space[4] }}>
          <Body strong>Sign in to sync</Body>
          <Body size="secondary" tone="ink2">Sync comes later. Repr works fully offline; an account is only needed for Goosie.</Body>
        </View>
      </Section>

      <Section title="Data">
        <Row label="Stored on this phone">
          {size ? <Figure value={size.value} unit={size.unit} size="list" /> : <Body tone="ink3">Unknown</Body>}
        </Row>
        {confirming ? (
          <View style={{ gap: space[12] }}>
            <Body size="secondary" tone="ink2">This erases sessions, plans, check-ins, your profile and settings from this phone. It cannot be undone. Type {DELETE_PHRASE} to confirm.</Body>
            <TextInput
              value={typed}
              onChangeText={setTyped}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder={DELETE_PHRASE}
              placeholderTextColor={palette.ink3}
              accessibilityLabel="Type DELETE to confirm"
              style={{
                height: 44, borderWidth: 1, borderColor: palette.hair, paddingHorizontal: 12,
                color: palette.ink, fontFamily: fontFamily.wordRegular, fontSize: 17,
              }}
            />
            <View style={{ flexDirection: 'row', gap: space[12] }}>
              <Pill label="Cancel" height={44} onPress={() => { setConfirming(false); setTyped('') }} />
              <Pill
                label={busy === 'delete' ? 'Deleting' : 'Delete everything'}
                height={44}
                inverted={confirmMatches(typed)}
                onPress={confirmMatches(typed) && !busy ? doDelete : undefined}
                style={confirmMatches(typed) ? undefined : { opacity: 0.4 }}
              />
            </View>
          </View>
        ) : (
          <Pill label="Delete all local data" height={44} onPress={() => setConfirming(true)} style={{ alignSelf: 'flex-start' }} />
        )}
      </Section>

      {/* The shared About block. Hidden dev entry (development builds only): long-press it for the coach clock. */}
      <Pressable onLongPress={__DEV__ ? () => router.push('/dev/clock' as never) : undefined} delayLongPress={1200} accessible={false}>
        <FlockAbout app="repr" version={version} />
      </Pressable>

      {message ? <Body size="secondary" tone="ink2" style={{ marginTop: space[24] }} accessibilityLiveRegion="polite">{message}</Body> : null}

      <Modal visible={report !== null} transparent animationType="slide" onRequestClose={() => setReport(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' }} onPress={() => setReport(null)} accessibilityLabel="Close" />
        <View style={{ backgroundColor: palette.ground, borderTopWidth: 1, borderTopColor: palette.hair, maxHeight: '75%', padding: space[20] }}>
          {report ? <ResultSheet report={report} onDone={() => setReport(null)} /> : null}
        </View>
      </Modal>
    </Screen>
  )
}

function ResultSheet({ report, onDone }: { report: ImportReport; onDone: () => void }) {
  return (
    <>
      <Label>Import result</Label>
      <View style={{ flexDirection: 'row', gap: space[32], marginTop: space[16] }}>
        <View><Figure value={String(report.created)} size="row" /><Label style={{ marginTop: space[4] }}>Created</Label></View>
        <View><Figure value={String(report.skipped)} size="row" /><Label style={{ marginTop: space[4] }}>Skipped</Label></View>
        {report.failed > 0 ? <View><Figure value={String(report.failed)} size="row" /><Label tone="warn" style={{ marginTop: space[4] }}>Failed</Label></View> : null}
      </View>
      {report.empty ? <Body size="secondary" tone="ink2" style={{ marginTop: space[16] }}>Nothing was imported. Check the file is a Strong or Hevy CSV or a Repr 1 export.</Body> : null}
      {report.newExercises > 0 ? <Body size="secondary" tone="ink2" style={{ marginTop: space[12] }}>{report.newExercises} new exercise{report.newExercises === 1 ? '' : 's'} added.</Body> : null}
      {report.warnings.length > 0 ? (
        <ScrollView style={{ marginTop: space[16], flexGrow: 0 }}>
          <Label tone="ink3">Warnings</Label>
          {report.warnings.map((w, i) => (
            <Body key={i} size="secondary" tone="ink2" style={{ marginTop: space[8] }}>{w}</Body>
          ))}
          {report.moreWarnings > 0 ? <Body size="secondary" tone="ink3" style={{ marginTop: space[8] }}>and {report.moreWarnings} more</Body> : null}
        </ScrollView>
      ) : null}
      <Pill label="Done" height={44} inverted onPress={onDone} style={{ marginTop: space[24], alignSelf: 'flex-start' }} />
    </>
  )
}
