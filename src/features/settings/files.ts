// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Native file glue: picker in, cache file + share sheet out. Kept thin; the work is in store.ts. */
import * as DocumentPicker from 'expo-document-picker'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { type ExportKind, exportFileName, exportMime } from './logic'

/** Let the person pick a CSV or JSON file and read it as text. null = cancelled. */
export async function pickImportText(): Promise<{ name: string; text: string } | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: ['text/csv', 'text/comma-separated-values', 'application/json', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  })
  if (res.canceled || !res.assets?.[0]) return null
  const asset = res.assets[0]
  const text = await new File(asset.uri).text()
  return { name: asset.name, text }
}

/** Write text to the cache and open the share sheet. Returns false when sharing is unavailable. */
export async function shareExport(kind: ExportKind, text: string): Promise<boolean> {
  const file = new File(Paths.cache, exportFileName(kind))
  file.create({ overwrite: true })
  file.write(text)
  if (!(await Sharing.isAvailableAsync())) return false
  await Sharing.shareAsync(file.uri, { mimeType: exportMime[kind], dialogTitle: 'Export from Repr', UTI: kind === 'csv' ? 'public.comma-separated-values-text' : 'public.json' })
  return true
}
