package af.design.lift

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.os.Build
import android.text.SpannableString
import android.text.Spanned
import android.text.format.DateFormat
import android.text.style.RelativeSizeSpan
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
 * away, and logged by the app the moment it runs, at the time you tapped. Once they're all taken it opens the log,
 * where each can be removed, like the Daily button on the Macros tab.
 *
 * The app sends each day as { t: targets, s: { due }, now / on: { n: eaten, k: ticked } }, where on is the day
 * with every supplement ticked, so a tap can move the numbers too.
 *
 * fast is the stretches ahead, [{ k: open or fast, from, to }] in ms, so the top moves from the eating window to
 * the fast by itself; without it (fasting is off) the calories left are there. closed is { from, to } once the day is closed as
 * complete: when the eating window opens again (to) and the way there, or "Done" until midnight when there's no fast
 * to time (no from), over how that day went, day: { date, n: eaten, t: targets }.
 */
class MacroWidget : AppWidgetProvider() {
    companion object {
        const val ACTION_SUPPS = "af.design.lift.WIDGET_SUPPS"
        private val OVER = Color.parseColor("#FFB340")
        private val TAKEN = Color.parseColor("#2FBF71")
        private val DAY = arrayOf("kcal" to R.id.mac_d_kcal, "p" to R.id.mac_d_p, "c" to R.id.mac_d_c, "f" to R.id.mac_d_f, "fi" to R.id.mac_d_fi)
        private val BARS = arrayOf("kcal" to R.id.mac_d_kcal_bar, "p" to R.id.mac_d_p_bar, "c" to R.id.mac_d_c_bar, "f" to R.id.mac_d_f_bar, "fi" to R.id.mac_d_fi_bar)
        private class Cell(val key: String, val name: String, val value: Int, val label: Int, val bar: Int)
        private val CELLS = arrayOf(
            Cell("p", "Protein", R.id.mac_p, R.id.mac_p_label, R.id.mac_p_bar),
            Cell("c", "Carbs", R.id.mac_c, R.id.mac_c_label, R.id.mac_c_bar),
            Cell("f", "Fat", R.id.mac_f, R.id.mac_f_label, R.id.mac_f_bar),
            Cell("fi", "Fiber", R.id.mac_fi, R.id.mac_fi_label, R.id.mac_fi_bar),
        )

        private fun taps(ctx: Context) = Widgets.parse(Widgets.prefs(ctx).getString(Widgets.TAPS, null))
        private fun shown(ctx: Context, day: JSONObject?, date: String): JSONObject? {
            val tapped = taps(ctx).optJSONObject(date)?.optBoolean("on") == true
            return day?.optJSONObject(if (tapped) "on" else "now")
        }

        fun draw(context: Context, mgr: AppWidgetManager, id: Int) = mgr.updateAppWidget(id, Widgets.stack(context) { layer(context, it) })

        private fun layer(context: Context, under: Boolean): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_macros)
            val o = Widgets.data(context)
            val accent = Widgets.color(o, "accent", "#3D82FF")
            val onAccent = Widgets.color(o, "accentFg", "#FFFFFF")
            val today = LocalDate.now()
            val day = Widgets.dayFor(o.optJSONObject("food"), today)
            val now = shown(context, day, today.toString())
            val eaten = now?.optJSONObject("n") ?: JSONObject()
            val target = day?.optJSONObject("t") ?: JSONObject()
            // carbs and fat share a pool, so ticking supplements can move what's left of them
            val moved = now?.optJSONObject("t")
            val targets = JSONObject()
            for ((key, _) in DAY) targets.put(key, (moved?.optDouble(key) ?: Double.NaN).let { if (it.isNaN()) target.optDouble(key, 0.0) else it })
            val plan = day?.optJSONObject("plan") ?: JSONObject() // food planned and not eaten yet: only the bars show it

            // the same rules as the Macros tab: an exercise buffer softens going over, and protein and fiber
            // are goals to reach, so past them is a check and not a warning
            val kcal = eaten.optDouble("kcal", 0.0).roundToInt()
            val goal = target.optDouble("kcal", 0.0).roundToInt()
            val spare = target.optDouble("spare", 0.0).roundToInt()
            val left = goal - kcal
            val buffered = left < 0 && -left <= spare
            views.setTextViewText(R.id.mac_kcal, (if (goal <= 0) kcal else if (buffered) left + spare else abs(left)).toString())
            views.setTextViewText(R.id.mac_kcal_label, if (goal <= 0) "kcal eaten" else if (buffered) "buffer left" else if (left >= 0) "kcal left" else "kcal over")
            views.setContentDescription(R.id.mac_kcal, null)
            views.setTextColor(R.id.mac_kcal, if (goal > 0 && left < 0 && !buffered) OVER else Color.WHITE)
            bar(views, R.id.mac_kcal_bar, kcal, if (buffered) goal + spare else goal, if (left < 0 && !buffered) OVER else accent, plan.optInt("kcal"))
            for (c in CELLS) {
                val v = eaten.optDouble(c.key, 0.0).roundToInt()
                val t = targets.optDouble(c.key, 0.0).roundToInt()
                val floor = c.key == "p" || c.key == "fi"
                val over = t in 1 until v && !floor
                views.setTextViewText(c.value, if (t <= 0) "$v g" else if (over) "+${v - t} g" else if (v >= t) "✓" else "${t - v} g")
                views.setTextViewText(c.label, c.name)
                views.setTextColor(c.value, if (over) OVER else if (t in 1..v) accent else Color.WHITE)
                bar(views, c.bar, v, t, if (over) OVER else accent, plan.optInt(c.key))
            }

            val fast = o.optJSONArray("fast")
            val closed = o.optJSONObject("closed")?.takeIf { System.currentTimeMillis() < it.optLong("to") }
            val grid = fast != null || closed != null
            views.setViewVisibility(R.id.mac_grid, if (grid) View.GONE else View.VISIBLE)
            views.setViewVisibility(R.id.mac_day, if (grid) View.VISIBLE else View.GONE)
            for (b in BARS) views.setViewVisibility(b.second, if (closed == null) View.VISIBLE else View.GONE)
            if (closed != null) {
                if (closed.optLong("from") > 0) time(context, views, closed, "✓ Done", accent) else top(views, "Done", "for today", 1, 1, accent)
                // supplements ticked here since the app last ran count too, while it's still that day
                val d = closed.optJSONObject("day") ?: JSONObject()
                val off = how(views, if (d.optString("date") == today.toString()) eaten else d.optJSONObject("n") ?: JSONObject(), d.optJSONObject("t") ?: JSONObject())
                views.setTextViewText(R.id.mac_d_off_label, if (off == null) "" else if (off > 0) "Over target" else "Under target")
            } else if (fast != null) {
                val s = running(fast)
                // fasted long enough, or nothing to count from yet: the next food opens the window
                if (s == null) top(views, "Ready", "to eat", if (fast.length() > 0) 1 else 0, 1, accent)
                else time(context, views, s, if (s.optString("k") == "fast") "Fasting" else "Eating", accent)
                how(views, eaten, targets)
                views.setTextViewText(R.id.mac_d_off_label, if (goal <= 0) "" else if (buffered) "Buffer left" else if (left >= 0) "Left" else "Over target")
                if (buffered) views.setTextViewText(R.id.mac_d_off, small(left + spare, " kcal"))
                for ((key, id) in BARS) {
                    val v = eaten.optDouble(key, 0.0).roundToInt()
                    val t = targets.optDouble(key, 0.0).roundToInt()
                    val over = if (key == "kcal") left < 0 && !buffered && goal > 0 else t in 1 until v && key != "p" && key != "fi"
                    views.setTextColor(if (key == "kcal") R.id.mac_d_off else DAY.first { it.first == key }.second, if (over) OVER else Color.WHITE)
                    bar(views, id, v, if (key == "kcal" && buffered) goal + spare else t, if (over) OVER else accent, plan.optInt(key))
                }
            }
            if (closed != null) for ((_, id) in DAY + ("" to R.id.mac_d_off)) views.setTextColor(id, Color.WHITE)
            if (under) {
                views.setViewVisibility(R.id.mac_btns, View.INVISIBLE)
                views.setViewVisibility(R.id.mac_kcal_bar, View.INVISIBLE)
                for (c in CELLS) views.setViewVisibility(c.bar, View.INVISIBLE)
                if (closed == null) for ((_, b) in BARS) views.setViewVisibility(b, View.INVISIBLE)
                return views
            }
            redraw(context, fast, closed)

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
            // Nothing to tick yet: the button leads to setting them up. All taken: to the log. Enough calories in them to
            // start a running fast over: the app asks first
            val ask = day?.optJSONObject("s")?.optBoolean("ask") == true && fast != null && running(fast)?.optString("k") == "fast"
            val tap = if (all) Widgets.open(context, 4, "food")
                else if (ask) Widgets.open(context, 10, "daily")
                else if (due > 0) PendingIntent.getBroadcast(context, 7, Intent(context, MacroWidget::class.java).setAction(ACTION_SUPPS), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
                else Widgets.open(context, 8, "supps")
            if (tap != null) views.setOnClickPendingIntent(R.id.mac_supp_btn, tap)
            return views
        }

        private fun running(list: JSONArray): JSONObject? {
            val now = System.currentTimeMillis()
            return (0 until list.length()).mapNotNull { list.optJSONObject(it) }.firstOrNull { now >= it.optLong("from") && now < it.optLong("to") }
        }
        /** The top line and its bar, in the calories' place. */
        private fun top(views: RemoteViews, big: CharSequence, label: String, v: Int, t: Int, accent: Int) {
            views.setTextViewText(R.id.mac_kcal, big)
            views.setTextViewText(R.id.mac_kcal_label, label)
            views.setTextColor(R.id.mac_kcal, Color.WHITE)
            bar(views, R.id.mac_kcal_bar, v, t, accent)
        }
        /** The same for a stretch, { from, to }: when it ends, what it is, and how far through it we are. */
        private fun time(ctx: Context, views: RemoteViews, s: JSONObject, label: String, accent: Int) {
            val from = s.optLong("from")
            val to = s.optLong("to")
            val at = DateFormat.getTimeFormat(ctx).format(Date(to))
            val big = SpannableString(at)
            // AM or PM, on either side of the time, is small, like the words after the number
            Regex("[^0-9:.]+").findAll(at).forEach { big.setSpan(RelativeSizeSpan(0.53f), it.range.first, it.range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
            top(views, big, label, ((System.currentTimeMillis() - from) / 1000).toInt(), ((to - from) / 1000).toInt(), accent)
            views.setContentDescription(R.id.mac_kcal, (if (label == "Eating") "Eat until " else "Fast ends ") + at)
        }

        /** Eaten, with the target small beside it, and how far off the calories are: over 0 is past the target. */
        private fun how(views: RemoteViews, n: JSONObject, t: JSONObject): Int? {
            for ((key, id) in DAY) {
                val goal = t.optDouble(key, 0.0).roundToInt()
                views.setTextViewText(id, small(n.optDouble(key, 0.0).roundToInt(), (if (goal > 0) " / $goal" else "") + if (key != "kcal") " g" else if (goal > 0) "" else " kcal"))
            }
            val goal = t.optDouble("kcal", 0.0).roundToInt()
            val off = n.optDouble("kcal", 0.0).roundToInt() - goal
            views.setTextViewText(R.id.mac_d_off, if (goal > 0) small(abs(off), " kcal") else "")
            return if (goal > 0) off else null
        }
        // spaces that don't break, so nothing wraps out of sight
        private fun small(v: Int, rest: String) = SpannableString("$v" + rest.replace(' ', '\u00A0')).apply {
            setSpan(RelativeSizeSpan(0.5f), "$v".length, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }

        /** Next look: every ten minutes while something is running, and right as it ends. */
        private fun redraw(ctx: Context, fast: JSONArray?, closed: JSONObject?) {
            val now = System.currentTimeMillis()
            val ends = (0 until (fast?.length() ?: 0)).mapNotNull { fast?.optJSONObject(it)?.optLong("to") } + listOfNotNull(closed?.optLong("to"))
            val next = ends.filter { it > now }.minOrNull() ?: return
            Widgets.at(ctx, MacroWidget::class.java, minOf(next + 1000, now + 600_000))
        }

        /** The solid part, then stripes for what's planned on top of it (Android 12 and up, like the colours). */
        private fun bar(views: RemoteViews, id: Int, v: Int, t: Int, color: Int, plan: Int = 0) {
            fun part(x: Int) = if (t > 0) (x.toLong() * 1000 / t).toInt().coerceIn(0, 1000) else 0
            views.setProgressBar(id, 1000, part(v), false)
            if (Build.VERSION.SDK_INT < 31) return
            views.setColorStateList(id, "setProgressTintList", ColorStateList.valueOf(color))
            views.setInt(id, "setSecondaryProgress", if (plan > 0) part(v + plan) else 0)
            views.setColorStateList(id, "setSecondaryProgressTintList", ColorStateList.valueOf(Color.argb(191, Color.red(color), Color.green(color), Color.blue(color))))
        }

        /** Keeps the tap for the app to log; one already waiting keeps its time. */
        private fun take(ctx: Context) {
            val date = LocalDate.now().toString()
            synchronized(Widgets) {
                val taps = taps(ctx)
                if (taps.optJSONObject(date)?.optBoolean("on") == true) return
                val t = LocalTime.now()
                taps.put(date, JSONObject().put("on", true).put("min", t.hour * 60 + t.minute))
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
                take(context)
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
