// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Small JSON files in the document directory (the chat thread, "What Goosie saw"). The phone only: nothing here syncs.
// The native implementation lives in nativeFiles.ts so tests and tsc never load expo-file-system.

export interface TextFile {
  read(): Promise<string | null>
  write(text: string): Promise<void>
  remove(): Promise<void>
}

export function memoryFile(initial: string | null = null): TextFile & { text: string | null } {
  const f = {
    text: initial,
    async read() { return f.text },
    async write(t: string) { f.text = t },
    async remove() { f.text = null },
  }
  return f
}

export async function readJson<T>(file: TextFile, fallback: T): Promise<T> {
  try {
    const raw = await file.read()
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}
