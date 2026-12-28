package af.design.lift

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.view.View
import android.widget.RemoteViews
import java.time.LocalDate

/**
 * One-row Home Screen widget (4×1) that takes the app icon's place: the icon with its name, sized and placed like
 * the icons around it, and today's workout (or what's next) with this week's dots beside it, straight on the
 * wallpaper. The icon can sit on either end. Tapping it opens the app; tapping the rest opens today's workout.
 */
class LiftBarWidget : AppWidgetProvider() {
    companion object {
        fun draw(context: Context, mgr: AppWidgetManager, id: Int) = mgr.updateAppWidget(id, Widgets.stack(context, 4) { layer(context, it) })

        private fun layer(context: Context, under: Boolean): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_bar)
            val o = Widgets.data(context)
            val accent = Widgets.color(o, "accent", "#3D82FF")
            val right = o.optString("iconSide") == "right"
            val icon = if (under) View.INVISIBLE else View.VISIBLE // its name has the launcher's own lighter shadow
            views.setViewVisibility(R.id.bar_app_start, if (right) View.GONE else icon)
            views.setViewVisibility(R.id.bar_app_end, if (right) icon else View.GONE)
            views.setViewVisibility(R.id.bar_gap_start, if (right) View.GONE else View.INVISIBLE)
            views.setViewVisibility(R.id.bar_gap_end, if (right) View.INVISIBLE else View.GONE)
            try {
                val bar = o.optJSONObject("bar")
                val today = LocalDate.now()
                Widgets.dayFor(bar?.optJSONObject("days"), today)?.let { day ->
                    views.setTextViewText(R.id.bar_kind, day.optString("k", "AFS LIFT"))
                    views.setTextViewText(R.id.bar_title, day.optString("t", "AFS Lift"))
                    views.setTextViewText(R.id.bar_sub, day.optString("s", ""))
                    views.setViewVisibility(R.id.bar_sub, if (day.optString("s", "").isEmpty()) View.GONE else View.VISIBLE)
                }
                views.setTextColor(R.id.bar_kind, accent)
                // this week: ● logged, ○ planned, • nothing; today a little bigger
                val dots = bar?.optJSONObject("dots")
                if (dots != null) {
                    val ws = bar.optInt("weekStart", 0) // 0 = Sunday
                    val back = ((today.dayOfWeek.value % 7) - ws + 7) % 7
                    val start = today.minusDays(back.toLong())
                    val sb = SpannableStringBuilder()
                    for (i in 0 until 7) {
                        val d = start.plusDays(i.toLong())
                        val (ch, col) = when (dots.optString(d.toString(), "")) {
                            "done" -> "●" to accent
                            "plan" -> "○" to Color.WHITE
                            "rest" -> "•" to Color.argb(140, 255, 255, 255)
                            else -> "•" to Color.argb(180, 255, 255, 255)
                        }
                        val at = sb.length
                        sb.append(ch)
                        sb.setSpan(ForegroundColorSpan(col), at, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                        if (d == today) sb.setSpan(RelativeSizeSpan(1.3f), at, sb.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    }
                    views.setTextViewText(R.id.bar_week, sb)
                    views.setViewVisibility(R.id.bar_week, View.VISIBLE)
                } else views.setViewVisibility(R.id.bar_week, View.GONE)
            } catch (_: Exception) { /* bad data: leave the defaults */ }
            if (under) return views
            Widgets.open(context, 2, null)?.let {
                views.setOnClickPendingIntent(R.id.bar_app_start, it)
                views.setOnClickPendingIntent(R.id.bar_app_end, it)
            }
            Widgets.open(context, 3, "workout")?.let { views.setOnClickPendingIntent(R.id.bar_card, it) }
            return views
        }
    }

    override fun onUpdate(context: Context, mgr: AppWidgetManager, ids: IntArray) {
        for (id in ids) draw(context, mgr, id)
        Widgets.atMidnight(context, LiftBarWidget::class.java)
    }

    override fun onAppWidgetOptionsChanged(context: Context, mgr: AppWidgetManager, id: Int, options: Bundle) = draw(context, mgr, id)

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == Widgets.MidnightAction) {
            Widgets.refreshAll(context)
            Widgets.atMidnight(context, LiftBarWidget::class.java)
        }
    }
}
