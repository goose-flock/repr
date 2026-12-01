// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { File, Paths } from 'expo-file-system'
import type { TextFile } from './files'

/** A file in the app's document directory. Not synced; kept out of Android backup by `android.allowBackup: false` in app.json (health data). */
export function documentFile(name: string): TextFile {
  const file = () => new File(Paths.document, name)
  return {
    async read() {
      const f = file()
      return f.exists ? await f.text() : null
    },
    async write(text) {
      const f = file()
      if (!f.exists) f.create({ overwrite: true })
      f.write(text)
    },
    async remove() {
      const f = file()
      if (f.exists) f.delete()
    },
  }
}

export const threadFile = () => documentFile('coach-chat.json')
export const logFile = () => documentFile('honk-log.json')
