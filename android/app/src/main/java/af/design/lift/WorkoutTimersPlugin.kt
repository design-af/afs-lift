package af.design.lift

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Live timers in the notification bar while you train: one notification counts up the workout's
 * elapsed time, a separate one counts down the current rest. Android draws the clocks itself
 * (chronometers), so they keep running with the app closed. The "rest is over" alert is still a
 * scheduled local notification (native.js); this one only shows the countdown.
 */
@CapacitorPlugin(name = "WorkoutTimers")
class WorkoutTimersPlugin : Plugin() {
    companion object {
        const val CHANNEL = "workout_live"
        const val WORKOUT_ID = 4301
        const val REST_ID = 4302
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = context.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) == null) {
            val ch = NotificationChannel(CHANNEL, "Workout timers", NotificationManager.IMPORTANCE_LOW)
            ch.description = "Workout time and rest timer while you train"
            ch.setShowBadge(false)
            nm.createNotificationChannel(ch)
        }
    }

    private fun openApp(): PendingIntent? {
        val i = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        i.flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        return PendingIntent.getActivity(context, 0, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun base(title: String, text: String): NotificationCompat.Builder =
        NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_lift)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(openApp())
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)

    private fun post(id: Int, b: NotificationCompat.Builder, call: PluginCall) {
        val nm = NotificationManagerCompat.from(context)
        if (!nm.areNotificationsEnabled()) { call.reject("Notifications are off for AFS Lift"); return }
        try {
            nm.notify(id, b.build())
            call.resolve()
        } catch (e: SecurityException) {
            call.reject("Notification permission not granted")
        }
    }

    /** Workout elapsed time: { start: epoch ms, title, text } */
    @PluginMethod
    fun showWorkout(call: PluginCall) {
        ensureChannel()
        val start = call.getLong("start") ?: System.currentTimeMillis()
        val b = base(call.getString("title") ?: "Workout", call.getString("text") ?: "")
            .setWhen(start)
            .setSortKey("a")
        post(WORKOUT_ID, b, call)
    }

    /** Rest countdown: { end: epoch ms, title, text } */
    @PluginMethod
    fun showRest(call: PluginCall) {
        ensureChannel()
        val end = call.getLong("end") ?: System.currentTimeMillis()
        val b = base(call.getString("title") ?: "Rest", call.getString("text") ?: "")
            .setWhen(end)
            .setSortKey("b")
        if (Build.VERSION.SDK_INT >= 24) b.setChronometerCountDown(true)
        val left = end - System.currentTimeMillis()
        if (left > 0) b.setTimeoutAfter(left + 1500)
        post(REST_ID, b, call)
    }

    @PluginMethod
    fun clearWorkout(call: PluginCall) {
        NotificationManagerCompat.from(context).cancel(WORKOUT_ID)
        call.resolve()
    }

    @PluginMethod
    fun clearRest(call: PluginCall) {
        NotificationManagerCompat.from(context).cancel(REST_ID)
        call.resolve()
    }
}
