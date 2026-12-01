// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { requireOptionalNativeModule } from 'expo';

interface Native {
  show(endsAtMs: number, title: string, text: string, sessionId: string | null): void;
  hide(): void;
}

/** The native live rest card, or null where there is none (web, tests, a build without the module). */
export const nativeRestCard: Native | null = requireOptionalNativeModule<Native>('ReprRestCard');
