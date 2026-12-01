// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The rest alarm: one local notification at the moment the rest ends ("Rest over · Set 3 · 100 × 5"),
 * cancelled on skip, undo, and when the app sees 0:00 itself. Everything is best-effort: a denied
 * permission or a platform without notifications never breaks logging.
 */
import { Alert, Platform } from 'react-native'
import * as Notifications from 'expo-notifications'
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications'
import { createAlarmCore, type Alarm, type AlarmBackend } from './alarmCore'

export type { Alarm }

export const REST_CHANNEL = 'rest'

let ready: Promise<boolean> | null = null

/** One line of context before Android's own prompt, so the ask reads as what it is for. False when the person says not now. */
function explainFirst(): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      'Rest timer alerts',
      'Repr can buzz when your rest is over, even with the screen off. Android asks for notifications next.',
      [
        { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Continue', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    )
  })
}

async function prepare(): Promise<boolean> {
  try {
    // In the foreground the screen itself does the heavy haptic; a banner on top of it would be noise.
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }),
    })
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(REST_CHANNEL, {
        name: 'Rest timer',
        importance: AndroidImportance.HIGH,
        vibrationPattern: [0, 300, 120, 300],
        lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
      })
    }
    let p = await Notifications.getPermissionsAsync()
    if (!p.granted && p.canAskAgain && (await explainFirst())) p = await Notifications.requestPermissionsAsync()
    return p.granted
  } catch {
    return false
  }
}

const backend: AlarmBackend = {
  ready() {
    ready ??= prepare()
    return ready
  },
  schedule(at, title, body) {
    return Notifications.scheduleNotificationAsync({
      content: { title, body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: REST_CHANNEL },
    })
  },
  cancel: (id) => Notifications.cancelScheduledNotificationAsync(id),
  dismiss: (id) => Notifications.dismissNotificationAsync(id),
}

export function createAlarm(): Alarm {
  return createAlarmCore(backend)
}

/** One alarm for the app: only one rest or interval phase runs at a time. */
export const alarm: Alarm = createAlarm()
