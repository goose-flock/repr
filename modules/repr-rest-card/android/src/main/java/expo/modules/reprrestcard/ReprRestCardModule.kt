// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

package expo.modules.reprrestcard

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The live rest card: an ongoing, silent notification whose clock counts down by itself
 * (Notification chronometer, count-down mode), so the shade and the lock screen show the rest
 * running without the app doing anything. It removes itself at 0:00, when the plain "Rest over"
 * notification takes over. Tapping it opens the session.
 */
class ReprRestCardModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("ReprRestCard")

    Function("show") { endsAtMs: Double, title: String, text: String, sessionId: String? ->
      show(endsAtMs.toLong(), title, text, sessionId)
    }

    Function("hide") {
      NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
    }
  }

  private fun show(endsAt: Long, title: String, text: String, sessionId: String?) {
    val ctx = context
    val left = endsAt - System.currentTimeMillis()
    if (left <= 0) {
      NotificationManagerCompat.from(ctx).cancel(NOTIFICATION_ID)
      return
    }
    val manager = NotificationManagerCompat.from(ctx)
    if (!manager.areNotificationsEnabled()) return
    ensureChannel(ctx)

    val open = Intent(Intent.ACTION_VIEW, Uri.parse(if (sessionId != null) "repr://session/$sessionId" else "repr://"))
      .setPackage(ctx.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val tap = PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    // The Log action: the same deep link the app handles, `?log=1` logs the current set. `t` makes each rest's link unique.
    val logPending = sessionId?.let {
      val logIntent = Intent(Intent.ACTION_VIEW, Uri.parse("repr://session/$it?log=1&t=$endsAt"))
        .setPackage(ctx.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      PendingIntent.getActivity(ctx, 1, logIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    val builder = NotificationCompat.Builder(ctx, CHANNEL)
      .setSmallIcon(smallIcon(ctx))
      .setContentTitle(title)
      .setContentText(text)
      .setWhen(endsAt)
      .setShowWhen(true)
      .setUsesChronometer(true)
      .setChronometerCountDown(true)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(tap)
      .setTimeoutAfter(left)
    if (logPending != null) builder.addAction(0, "Log", logPending)
    val n = builder.build()
    try {
      manager.notify(NOTIFICATION_ID, n)
    } catch (_: SecurityException) {
      // permission withdrawn between the check and the post: nothing to show
    }
  }

  /** The flock cutout silhouette (white, written at prebuild by @goose/app-icons); falls back to the app icon if the drawable is missing. */
  private fun smallIcon(ctx: Context): Int {
    val id = ctx.resources.getIdentifier("ic_stat_flock", "drawable", ctx.packageName)
    return if (id != 0) id else ctx.applicationInfo.icon
  }

  private fun ensureChannel(ctx: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(CHANNEL) != null) return
    val ch = NotificationChannel(CHANNEL, "Rest timer (live)", NotificationManager.IMPORTANCE_LOW)
    ch.setShowBadge(false)
    ch.enableVibration(false)
    ch.setSound(null, null)
    ch.lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
    nm.createNotificationChannel(ch)
  }

  private companion object {
    const val CHANNEL = "rest-live"
    const val NOTIFICATION_ID = 4711
  }
}
