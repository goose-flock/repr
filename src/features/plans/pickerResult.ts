// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Exercise picker hand-off (route `/picker`). Used by the plans editor and the session screen.
 *
 * CONTRACT
 *   Caller:
 *     const requestId = useRef(newRequestId()).current;           // once per screen
 *     usePickerResult(requestId, (r) => addExercise(r.exerciseId)); // subscribe while mounted
 *     router.push({ pathname: '/picker', params: { requestId } });
 *   Optional params: `muscle` (catalog muscle id, e.g. "quads") preselects a filter chip.
 *   Picker, on a tap or after creating a custom exercise:
 *     setPickerResult({ requestId, exerciseId, name, measurementType }); router.back();
 *   Cancel just calls router.back() and sets nothing.
 *
 * A result is delivered once: the hook (or takePickerResult) removes it. If the caller was not
 * subscribed when it arrived, the hook picks it up on mount. Plain module state, so nothing
 * survives an app restart; that is intended.
 */
import { useEffect, useRef } from 'react';

export interface PickerResult {
  requestId: string;
  exerciseId: string;
  name: string;
  /** MeasurementType of the chosen exercise, so the caller can build defaults without a lookup. */
  measurementType: string;
}

const pending = new Map<string, PickerResult>();
const listeners = new Set<() => void>();
let counter = 0;

export function newRequestId(): string {
  counter += 1;
  return `pick-${Date.now().toString(36)}-${counter}`;
}

export function setPickerResult(r: PickerResult): void {
  pending.set(r.requestId, r);
  for (const l of [...listeners]) l();
}

/** Remove and return the result for this request, if any. */
export function takePickerResult(requestId: string): PickerResult | undefined {
  const r = pending.get(requestId);
  pending.delete(requestId);
  return r;
}

export function subscribePickerResult(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Calls `onPick` once per result for `requestId` while mounted (and for one that arrived earlier). */
export function usePickerResult(requestId: string, onPick: (r: PickerResult) => void): void {
  const cb = useRef(onPick);
  useEffect(() => {
    cb.current = onPick;
  });
  useEffect(() => {
    const check = () => {
      const r = takePickerResult(requestId);
      if (r) cb.current(r);
    };
    check();
    return subscribePickerResult(check);
  }, [requestId]);
}
