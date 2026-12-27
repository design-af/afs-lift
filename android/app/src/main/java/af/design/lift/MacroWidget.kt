package af.design.lift

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.os.Build
import android.text.format.DateFormat
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalTime
import java.util.Date
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Calories and macros (2×2): what's left today, with buttons to log food, log from a picture, and tick today's
 * supplements. The supplement button works without opening the app: the tap is kept (Widgets.TAPS), shown straight
 * away, and logged by the app the moment it runs, at the time you tapped.
 *
 * The app sends each day as { t: targets, s: { due }, now / on / off: { n: eaten, k: ticked } }, where on and off are
 * the day with every supplement ticked and unticked, so a tap can move the numbers too. A day closed as complete has done: true,
 * which fades the numbers under a big check until midnight.
 *
 * fast is the stretches ahead, [{ k: open or fast, from, to }] in ms, so the tall bar moves from the eating window to
 * the fast by itself. Without it (fasting is off) the bar shows fiber.
 */
class MacroWidget : AppWidgetProvider() {
    companion object {
        const val ACTION_SUPPS = "af.design.lift.WIDGET_SUPPS"
        private val OVER = Color.parseColor("#FFB340")
        private val TAKEN = Color.parseColor("#2FBF71")
        private val EATING = Color.argb(77, 255, 255, 255)
        private class Cell(val key: String, val name: String, val value: Int, val label: Int, val bar: Int)
        private val CELLS = arrayOf(
            Cell("p", "Protein", R.id.mac_p, R.id.mac_p_label, R.id.mac_p_bar),
            Cell("c", "Carbs", R.id.mac_c, R.id.mac_c_label, R.id.mac_c_bar),
            Cell("f", "Fat", R.id.mac_f, R.id.mac_f_label, R.id.mac_f_bar),
        )

        private fun taps(ctx: Context) = Widgets.parse(Widgets.prefs(ctx).getString(Widgets.TAPS, null))
        private fun shown(ctx: Context, day: JSONObject?, date: String): JSONObject? {
            val tap = taps(ctx).optJSONObject(date) ?: return day?.optJSONObject("now")
            return day?.optJSONObject(if (tap.optBoolean("on")) "on" else "off")
        }

        fun draw(context: Context, mgr: AppWidgetManager, id: Int) {
            val views = RemoteViews(context.packageName, R.layout.widget_macros)
            val o = Widgets.data(context)
            val accent = Widgets.color(o, "accent", "#3D82FF")
            val onAccent = Widgets.color(o, "accentFg", "#FFFFFF")
            val today = LocalDate.now()
            val day = Widgets.dayFor(o.optJSONObject("food"), today)
            val now = shown(context, day, today.toString())
            val eaten = now?.optJSONObject("n") ?: JSONObject()
            val target = day?.optJSONObject("t") ?: JSONObject()

            // the same rules as the Macros tab: an exercise buffer softens going over, and protein and fiber
            // are goals to reach, so past them is a check and not a warning
            val kcal = eaten.optDouble("kcal", 0.0).roundToInt()
            val goal = target.optDouble("kcal", 0.0).roundToInt()
            val spare = target.optDouble("spare", 0.0).roundToInt()
            val left = goal - kcal
            val buffered = left < 0 && -left <= spare
            views.setTextViewText(R.id.mac_kcal, (if (goal <= 0) kcal else if (buffered) left + spare else abs(left)).toString())
            views.setTextViewText(R.id.mac_kcal_label, if (goal <= 0) "kcal eaten" else if (buffered) "buffer left" else if (left >= 0) "kcal left" else "kcal over")
            views.setTextColor(R.id.mac_kcal, if (goal > 0 && left < 0 && !buffered) OVER else Color.WHITE)
            bar(views, R.id.mac_kcal_bar, kcal, if (buffered) goal + spare else goal, if (left < 0 && !buffered) OVER else accent)
            for (c in CELLS) {
                val v = eaten.optDouble(c.key, 0.0).roundToInt()
                // carbs and fat share a pool, so ticking supplements can move what's left of them
                val t = (now?.optJSONObject("t")?.optDouble(c.key) ?: Double.NaN).let { if (it.isNaN()) target.optDouble(c.key, 0.0) else it }.roundToInt()
                val floor = c.key == "p"
                val over = t in 1 until v && !floor
                views.setTextViewText(c.value, if (t <= 0) "$v" else if (over) "+${v - t}" else if (v >= t) "✓" else "${t - v}")
                views.setTextViewText(c.label, c.name)
                views.setTextColor(c.value, if (over) OVER else if (t in 1..v) accent else Color.WHITE)
                bar(views, c.bar, v, t, if (over) OVER else accent)
            }

            val done = o.optJSONObject("food")?.optJSONObject(today.toString())?.optBoolean("done") == true
            views.setViewVisibility(R.id.mac_done, if (done) View.VISIBLE else View.GONE)
            views.setInt(R.id.mac_done, "setColorFilter", accent)
            fade(views, R.id.mac_body, done)
            val fast = o.optJSONArray("fast")
            if (fast != null) fasting(context, views, fast, accent)
            else {
                val v = eaten.optDouble("fi", 0.0).roundToInt()
                val t = target.optDouble("fi", 0.0).roundToInt()
                views.setTextViewText(R.id.mac_long_text, if (t <= 0) "$v g fiber" else if (v >= t) "Fiber ✓" else "${t - v} g fiber left")
                bar(views, R.id.mac_long_bar, v, t, soft(accent))
            }
            fade(views, R.id.mac_long, done && fast == null)

            views.setInt(R.id.mac_add_bg, "setColorFilter", accent)
            views.setInt(R.id.mac_add, "setColorFilter", onAccent)
            val due = day?.optJSONObject("s")?.optInt("due") ?: 0
            val ticked = now?.optInt("k") ?: 0
            val all = due > 0 && ticked >= due
            views.setImageViewResource(R.id.mac_supp_bg, if (all) R.drawable.widget_btn else R.drawable.widget_btn_idle)
            views.setInt(R.id.mac_supp_bg, "setColorFilter", if (all) TAKEN else Color.TRANSPARENT)
            views.setImageViewResource(R.id.mac_supp, if (all) R.drawable.ic_w_check else R.drawable.ic_w_pill)
            views.setTextViewText(R.id.mac_supp_count, "$ticked/$due")
            views.setViewVisibility(R.id.mac_supp_count, if (ticked in 1 until due) View.VISIBLE else View.GONE)
            views.setContentDescription(R.id.mac_supp_btn, if (all) "Supplements taken" else "Take today's supplements")

            Widgets.open(context, 4, "food")?.let { views.setOnClickPendingIntent(R.id.mac_root, it) }
            Widgets.open(context, 5, "log")?.let { views.setOnClickPendingIntent(R.id.mac_add_btn, it) }
            Widgets.open(context, 6, "camera")?.let { views.setOnClickPendingIntent(R.id.mac_cam_btn, it) }
            // nothing to tick yet: the button leads to setting them up
            val tap = if (due > 0) PendingIntent.getBroadcast(context, 7, Intent(context, MacroWidget::class.java).setAction(ACTION_SUPPS), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
                else Widgets.open(context, 8, "supps")
            if (tap != null) views.setOnClickPendingIntent(R.id.mac_supp_btn, tap)
            mgr.updateAppWidget(id, views)
        }

        /** The stretch we're in now, how far through it, and when it ends. */
        private fun fasting(ctx: Context, views: RemoteViews, list: JSONArray, accent: Int) {
            val now = System.currentTimeMillis()
            val spans = (0 until list.length()).mapNotNull { list.optJSONObject(it) }
            val s = spans.firstOrNull { now >= it.optLong("from") && now < it.optLong("to") }
            if (s == null) {
                val over = spans.isNotEmpty() && now >= spans.last().optLong("to")
                views.setTextViewText(R.id.mac_long_text, if (over) "Fast done ✓" else "Starts with first food")
                bar(views, R.id.mac_long_bar, if (over) 1 else 0, 1, soft(accent))
                return
            }
            val from = s.optLong("from")
            val to = s.optLong("to")
            val fast = s.optString("k") == "fast"
            val at = DateFormat.getTimeFormat(ctx).format(Date(to))
            views.setTextViewText(R.id.mac_long_text, if (fast) "Fast ends $at" else "Eat until $at")
            bar(views, R.id.mac_long_bar, ((now - from) / 1000).toInt(), ((to - from) / 1000).toInt(), if (fast) soft(accent) else EATING)
            Widgets.at(ctx, MacroWidget::class.java, to + 1000)
        }
        // see-through, so white text reads on any accent colour
        private fun soft(c: Int) = Color.argb(166, Color.red(c), Color.green(c), Color.blue(c))
        private fun fade(views: RemoteViews, id: Int, on: Boolean) {
            if (Build.VERSION.SDK_INT >= 31) views.setFloat(id, "setAlpha", if (on) 0.16f else 1f)
        }

        private fun bar(views: RemoteViews, id: Int, v: Int, t: Int, color: Int) {
            views.setProgressBar(id, 1000, if (t > 0) (v.toLong() * 1000 / t).toInt().coerceIn(0, 1000) else 0, false)
            if (Build.VERSION.SDK_INT >= 31) views.setColorStateList(id, "setProgressTintList", ColorStateList.valueOf(color))
        }

        /** A second tap before the app has logged the first takes it back. */
        private fun toggle(ctx: Context) {
            val date = LocalDate.now().toString()
            synchronized(Widgets) {
                val taps = taps(ctx)
                if (taps.has(date)) taps.remove(date)
                else {
                    val day = Widgets.dayFor(Widgets.data(ctx).optJSONObject("food"), LocalDate.now()) ?: return
                    val due = day.optJSONObject("s")?.optInt("due") ?: 0
                    val ticked = day.optJSONObject("now")?.optInt("k") ?: 0
                    val t = LocalTime.now()
                    taps.put(date, JSONObject().put("on", ticked < due).put("min", t.hour * 60 + t.minute))
                }
                Widgets.prefs(ctx).edit().putString(Widgets.TAPS, taps.toString()).commit()
            }
        }
    }

    override fun onUpdate(context: Context, mgr: AppWidgetManager, ids: IntArray) {
        for (id in ids) draw(context, mgr, id)
        Widgets.atMidnight(context, MacroWidget::class.java)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        when (intent.action) {
            ACTION_SUPPS -> {
                toggle(context)
                Widgets.refreshAll(context)
                WidgetDataPlugin.instance?.tapped()
            }
            Widgets.MidnightAction -> {
                Widgets.refreshAll(context)
                Widgets.atMidnight(context, MacroWidget::class.java)
            }
        }
    }
}
