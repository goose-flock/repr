// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useLocalSearchParams } from 'expo-router';
import SessionScreen from '@/features/session/SessionScreen';

/**
 * repr://session/<id> opens a session; repr://session/<id>?log=1 also logs its current set (the shade
 * card's Log action). `t` only makes each Log tap a different link.
 */
export default function SessionRoute() {
  const { id, log, t } = useLocalSearchParams<{ id: string; log?: string; t?: string }>();
  return <SessionScreen sessionId={String(id)} autoLog={log === '1' ? String(t ?? '1') : undefined} />;
}
