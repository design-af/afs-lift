package af.design.lift

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.BroadcastReceiver
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Live timers in the notification bar while you train: one notification counts up the workout's
 * elapsed time, a separate one counts down the current rest. Android draws the clocks itself
 * (chronometers), so they keep running with the app closed. The "rest is over" alert is still a
 * scheduled local notification (native.js); this one only shows the countdown.
 *
 * Both can carry a "Log 200×6" button for the next planned set. Pressing it queues the set's id
 * (SharedPreferences, so nothing is lost if the app isn't running) and tells the page, which logs it
 * exactly as if you'd tapped its check. If the app was closed, the queue is applied when it next opens.
 */
@CapacitorPlugin(name = "WorkoutTimers")
class WorkoutTimersPlugin : Plugin() {
    companion object {
        const val CHANNEL = "workout_live"
        const val WORKOUT_ID = 4301
        const val REST_ID = 4302
        const val PREFS = "afs_lift_quicklog"
        const val QUEUE = "pending"
        const val ACTION_LOG = "af.design.lift.LOG_SET"
        @Volatile var instance: WorkoutTimersPlugin? = null

        fun enqueue(ctx: Context, setId: String) {
            val sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            synchronized(this) {
                val q = sp.getString(QUEUE, "") ?: ""
                val ids = q.split('\n').filter { it.isNotBlank() }
                if (setId !in ids) sp.edit().putString(QUEUE, (ids + setId).joinToString("\n")).apply()
            }
        }
    }

    override fun load() { instance = this }

    /** The page asks for the queued set ids (and clears the queue). */
    @PluginMethod
    fun takePending(call: PluginCall) {
        val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val ids = synchronized(Companion) {
            val list = (sp.getString(QUEUE, "") ?: "").split('\n').filter { it.isNotBlank() }
            sp.edit().remove(QUEUE).apply()
            list
        }
        val arr = JSArray()
        ids.forEach { arr.put(it) }
        val r = JSObject()
        r.put("ids", arr)
        call.resolve(r)
    }

    fun pendingArrived() { notifyListeners("logSet", JSObject()) }

    // A "Log …" button: a broadcast to LogSetReceiver carrying the set id.
    private fun logAction(b: NotificationCompat.Builder, call: PluginCall) {
        val id = call.getString("actionId") ?: return
        val label = call.getString("actionLabel") ?: "Log set"
        val i = Intent(context, LogSetReceiver::class.java).setAction(ACTION_LOG).putExtra("setId", id)
        val pi = PendingIntent.getBroadcast(context, id.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        b.addAction(R.drawable.ic_stat_lift, label, pi)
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

    private fun base(title: String, text: String): NotificationCompat.Builder =
        NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_lift)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(Widgets.open(context, 9, "sets")) // the set you're on, not just the app
            .setOngoing(true)
            .setLocalOnly(true) // phone only: a paired watch gets just the "Rest is over" alert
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
            .setGroup("afs_workout") // its own group, so Android doesn't bundle it with the rest timer
        logAction(b, call)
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
            .setGroup("afs_rest")
        if (Build.VERSION.SDK_INT >= 24) b.setChronometerCountDown(true)
        val left = end - System.currentTimeMillis()
        if (left > 0) b.setTimeoutAfter(left + 1500)
        logAction(b, call)
        post(REST_ID, b, call)
    }

    /** New text on the "Rest is over" alert if it's still showing: { id, text }. Same alert, so no second buzz. */
    @PluginMethod
    fun restOverText(call: PluginCall) {
        val id = call.getInt("id") ?: return call.reject("id is required")
        val nm = context.getSystemService(NotificationManager::class.java)
        val shown = nm.activeNotifications.firstOrNull { it.id == id }?.notification
        if (shown != null) {
            val b = Notification.Builder.recoverBuilder(context, shown)
            nm.notify(id, b.setContentText(call.getString("text") ?: "").setOnlyAlertOnce(true).build())
        }
        call.resolve()
    }

    /** Keep the screen on while a workout is running (the window flag only applies while the app is open). */
    @PluginMethod
    fun keepScreenOn(call: PluginCall) {
        val on = call.getBoolean("on") ?: false
        activity?.runOnUiThread {
            if (on) activity.window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else activity.window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        call.resolve()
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

/** The notification's "Log …" button lands here, whether or not the app is running. */
class LogSetReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action != WorkoutTimersPlugin.ACTION_LOG) return
        val id = intent.getStringExtra("setId") ?: return
        WorkoutTimersPlugin.enqueue(ctx, id)
        WorkoutTimersPlugin.instance?.pendingArrived()
    }
}
