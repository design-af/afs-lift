package af.design.lift

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import java.time.LocalDate
import kotlin.math.roundToInt

/**
 * One-row Home Screen widget (4×1) that takes the app icon's place: the icon with its name, sized and placed like
 * the icons around it, and today's workout (or what's next) with this week's dots on a card beside it. The icon can
 * sit on either end. Tapping it opens the app; tapping the card opens today's workout.
 */
class LiftBarWidget : AppWidgetProvider() {
    companion object {
        // One UI's 5-column grid at its usual size: a 58 dp icon every 76 dp, and widgets that start and end
        // on the icons' edges
        private const val ICON = 58f
        private const val PITCH = 76f

        fun draw(context: Context, mgr: AppWidgetManager, id: Int) {
            val views = RemoteViews(context.packageName, R.layout.widget_bar)
            val o = Widgets.data(context)
            val accent = Widgets.color(o, "accent", "#3D82FF")
            val right = o.optString("iconSide") == "right"
            views.setViewVisibility(R.id.bar_app_start, if (right) View.GONE else View.VISIBLE)
            views.setViewVisibility(R.id.bar_app_end, if (right) View.VISIBLE else View.GONE)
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
                            "plan" -> "○" to Color.argb(200, 255, 255, 255)
                            "rest" -> "•" to Color.argb(70, 255, 255, 255)
                            else -> "•" to Color.argb(110, 255, 255, 255)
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
            // the card starts where the next icon would
            val width = mgr.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0)
            if (Build.VERSION.SDK_INT >= 31 && width > 0) {
                val steps = ((width - ICON) / PITCH).roundToInt().coerceAtLeast(1)
                val gap = ((width - ICON) / steps - ICON).coerceIn(10f, 32f)
                views.setViewLayoutMargin(R.id.bar_card, RemoteViews.MARGIN_START, if (right) 0f else gap, TypedValue.COMPLEX_UNIT_DIP)
                views.setViewLayoutMargin(R.id.bar_card, RemoteViews.MARGIN_END, if (right) gap else 0f, TypedValue.COMPLEX_UNIT_DIP)
            }
            Widgets.open(context, 2, null)?.let {
                views.setOnClickPendingIntent(R.id.bar_app_start, it)
                views.setOnClickPendingIntent(R.id.bar_app_end, it)
            }
            Widgets.open(context, 3, "workout")?.let { views.setOnClickPendingIntent(R.id.bar_card, it) }
            mgr.updateAppWidget(id, views)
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
