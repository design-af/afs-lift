package af.design.lift

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.time.LocalDate

/**
 * One-row Home Screen widget (4×1) that stands in for the app icon: the icon on the left, today's
 * workout (or what's next) on the right, and this week as dots. The app hands over a few days ahead
 * ("bar" in the widget JSON, keyed by date), so it stays right after midnight; it redraws every 30
 * minutes and whenever the app changes something. Tapping anywhere opens the app.
 */
class LiftBarWidget : AppWidgetProvider() {
    companion object {
        fun refreshAll(context: Context) {
            val mgr = AppWidgetManager.getInstance(context)
            val ids = mgr.getAppWidgetIds(ComponentName(context, LiftBarWidget::class.java))
            for (id in ids) draw(context, mgr, id)
        }

        fun draw(context: Context, mgr: AppWidgetManager, id: Int) {
            val views = RemoteViews(context.packageName, R.layout.widget_bar)
            val raw = context.getSharedPreferences(InsightsWidget.PREFS, Context.MODE_PRIVATE).getString(InsightsWidget.KEY, null)
            var accent = Color.parseColor("#3D82FF")
            try {
                val o = JSONObject(raw ?: "{}")
                try { accent = Color.parseColor(o.optString("accent", "#3d82ff")) } catch (_: IllegalArgumentException) { }
                val bar = o.optJSONObject("bar")
                val today = LocalDate.now()
                val day = bar?.optJSONObject("days")?.let { days ->
                    days.optJSONObject(today.toString()) ?: run {
                        // past the days we were given: the last one that isn't in the future
                        var best: JSONObject? = null
                        val keys = days.keys().asSequence().sorted().toList()
                        for (k in keys) if (k <= today.toString()) best = days.optJSONObject(k)
                        best
                    }
                }
                if (day != null) {
                    views.setTextViewText(R.id.bar_kind, day.optString("k", "AFS LIFT"))
                    views.setTextViewText(R.id.bar_title, day.optString("t", "AFS Lift"))
                    views.setTextViewText(R.id.bar_sub, day.optString("s", ""))
                    views.setViewVisibility(R.id.bar_sub, if (day.optString("s", "").isEmpty()) View.GONE else View.VISIBLE)
                }
                views.setTextColor(R.id.bar_kind, accent)
                // this week: ● logged, ○ planned, · nothing; today a little bigger
                val dots = bar?.optJSONObject("dots")
                if (dots != null) {
                    val ws = bar?.optInt("weekStart", 0) ?: 0 // 0 = Sunday
                    val back = ((today.dayOfWeek.value % 7) - ws + 7) % 7
                    val start = today.minusDays(back.toLong())
                    val sb = SpannableStringBuilder()
                    val letters = StringBuilder()
                    val names = arrayOf("S", "M", "T", "W", "T", "F", "S")
                    for (i in 0 until 7) {
                        val d = start.plusDays(i.toLong())
                        val st = dots.optString(d.toString(), "")
                        val (ch, col) = when (st) {
                            "done" -> "●" to accent
                            "plan" -> "○" to Color.argb(200, 255, 255, 255)
                            "rest" -> "•" to Color.argb(70, 255, 255, 255)
                            else -> "•" to Color.argb(110, 255, 255, 255)
                        }
                        val at = sb.length
                        sb.append(ch)
                        sb.setSpan(ForegroundColorSpan(col), at, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                        if (d == today) sb.setSpan(RelativeSizeSpan(1.3f), at, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                        letters.append(names[(ws + i) % 7])
                    }
                    views.setTextViewText(R.id.bar_week, sb)
                    views.setTextViewText(R.id.bar_days, letters.toString())
                    views.setViewVisibility(R.id.bar_weekbox, View.VISIBLE)
                } else views.setViewVisibility(R.id.bar_weekbox, View.GONE)
            } catch (_: Exception) { /* bad data: leave the defaults */ }
            val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            if (launch != null) {
                launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                launch.putExtra("from", "widget")
                views.setOnClickPendingIntent(R.id.bar_root, PendingIntent.getActivity(context, 2, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
            }
            mgr.updateAppWidget(id, views)
        }
    }

    override fun onUpdate(context: Context, mgr: AppWidgetManager, ids: IntArray) {
        for (id in ids) draw(context, mgr, id)
    }
}
