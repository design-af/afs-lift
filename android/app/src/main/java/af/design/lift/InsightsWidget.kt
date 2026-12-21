package af.design.lift

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

/**
 * Home Screen widget with general insights. The app writes what to show (title + up to four rows,
 * picked in Settings) into shared preferences through WidgetDataPlugin; this only draws it.
 * Tapping it opens the app on your chosen start page.
 */
class InsightsWidget : AppWidgetProvider() {
    companion object {
        const val PREFS = "afs_widget"
        const val KEY = "json"
        private val LABELS = intArrayOf(R.id.label0, R.id.label1, R.id.label2, R.id.label3)
        private val VALUES = intArrayOf(R.id.value0, R.id.value1, R.id.value2, R.id.value3)
        private val ROWS = intArrayOf(R.id.row0, R.id.row1, R.id.row2, R.id.row3)

        fun refreshAll(context: Context) {
            val mgr = AppWidgetManager.getInstance(context)
            val ids = mgr.getAppWidgetIds(ComponentName(context, InsightsWidget::class.java))
            for (id in ids) draw(context, mgr, id)
        }

        fun draw(context: Context, mgr: AppWidgetManager, id: Int) {
            val views = RemoteViews(context.packageName, R.layout.widget_insights)
            val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
            var shown = 0
            if (raw != null) {
                try {
                    val o = JSONObject(raw)
                    views.setTextViewText(R.id.title, o.optString("title", "AFS Lift"))
                    try { views.setTextColor(R.id.title, Color.parseColor(o.optString("accent", "#3d82ff"))) } catch (e: IllegalArgumentException) { }
                    views.setTextViewText(R.id.updated, o.optString("updated", ""))
                    val rows = o.optJSONArray("rows")
                    for (i in 0 until 4) {
                        val r = rows?.optJSONObject(i)
                        if (r != null) {
                            views.setTextViewText(LABELS[i], r.optString("label"))
                            views.setTextViewText(VALUES[i], r.optString("value"))
                            views.setViewVisibility(ROWS[i], View.VISIBLE)
                            shown++
                        } else views.setViewVisibility(ROWS[i], View.GONE)
                    }
                } catch (e: Exception) { /* bad data: show the empty state */ }
            }
            if (shown == 0) for (r in ROWS) views.setViewVisibility(r, View.GONE)
            views.setViewVisibility(R.id.empty, if (shown == 0) View.VISIBLE else View.GONE)
            val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            if (launch != null) {
                launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                launch.putExtra("from", "widget")
                views.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(context, 1, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
            }
            mgr.updateAppWidget(id, views)
        }
    }

    override fun onUpdate(context: Context, mgr: AppWidgetManager, ids: IntArray) {
        for (id in ids) draw(context, mgr, id)
    }
}
