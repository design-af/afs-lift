package af.design.lift

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.widget.RemoteViews
import java.time.LocalDate
import java.time.ZoneId
import org.json.JSONObject

/**
 * What the Home Screen widgets share. The app hands over one JSON (WidgetDataPlugin) with a week of days
 * ahead, keyed by date, so the widgets stay right after midnight without the app running.
 */
object Widgets {
    const val PREFS = "afs_widget"
    const val KEY = "json"
    /** Supplement taps the app hasn't logged yet: { "2026-01-31": { "on": true, "min": 480 } }. */
    const val TAPS = "supp_taps"
    const val EXTRA_GO = "go"
    private val ALL = arrayOf(LiftBarWidget::class.java, MacroWidget::class.java)

    fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    fun data(ctx: Context): JSONObject = parse(prefs(ctx).getString(KEY, null))
    fun parse(raw: String?): JSONObject = try { JSONObject(raw ?: "{}") } catch (_: Exception) { JSONObject() }

    fun color(o: JSONObject, key: String, fallback: String): Int =
        try { Color.parseColor(o.optString(key, fallback)) } catch (_: IllegalArgumentException) { Color.parseColor(fallback) }

    /** Today's entry; past the days we were given, the last one. */
    fun dayFor(days: JSONObject?, today: LocalDate): JSONObject? {
        if (days == null) return null
        days.optJSONObject(today.toString())?.let { return it }
        val last = days.keys().asSequence().filter { it <= today.toString() }.maxOrNull() ?: return null
        return days.optJSONObject(last)
    }

    /** Opens the app; go names the page (see openFromWidget in src/ui/widget.js), null just opens it. */
    fun open(ctx: Context, code: Int, go: String?): PendingIntent? {
        val i = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return null
        i.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        if (go != null) i.putExtra(EXTRA_GO, go)
        return PendingIntent.getActivity(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** A widget over copies of its texts, whose shadows add up to a darker one. layer(true) is a copy: texts only. */
    fun stack(ctx: Context, copies: Int, layer: (under: Boolean) -> RemoteViews): RemoteViews {
        val all = RemoteViews(ctx.packageName, R.layout.widget_stack)
        all.removeAllViews(R.id.stack_under)
        all.removeAllViews(R.id.stack_top)
        repeat(copies) { all.addView(R.id.stack_under, layer(true)) }
        all.addView(R.id.stack_top, layer(false))
        return all
    }

    fun refreshAll(ctx: Context) {
        val mgr = AppWidgetManager.getInstance(ctx)
        for (id in mgr.getAppWidgetIds(ComponentName(ctx, LiftBarWidget::class.java))) LiftBarWidget.draw(ctx, mgr, id)
        for (id in mgr.getAppWidgetIds(ComponentName(ctx, MacroWidget::class.java))) MacroWidget.draw(ctx, mgr, id)
    }

    /** Redraws just after midnight (or when the phone next wakes), so a new day starts empty. */
    fun atMidnight(ctx: Context, cls: Class<out AppWidgetProvider>) {
        alarm(ctx, cls, 30, LocalDate.now().plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli() + 1000)
    }
    /** Redraws once more at a time of its own, beside midnight. */
    fun at(ctx: Context, cls: Class<out AppWidgetProvider>, at: Long) = alarm(ctx, cls, 40, at)
    private fun alarm(ctx: Context, cls: Class<out AppWidgetProvider>, code: Int, at: Long) {
        val pi = PendingIntent.getBroadcast(ctx, code + ALL.indexOf(cls), Intent(ctx, cls).setAction(MidnightAction), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        ctx.getSystemService(AlarmManager::class.java)?.set(AlarmManager.RTC, at, pi)
    }
    const val MidnightAction = "af.design.lift.WIDGET_MIDNIGHT"
}
