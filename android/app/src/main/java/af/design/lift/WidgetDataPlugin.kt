package af.design.lift

import android.content.Context
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/** Receives the widget's content from the app ({ json }) and redraws every placed widget. */
@CapacitorPlugin(name = "WidgetData")
class WidgetDataPlugin : Plugin() {
    @PluginMethod
    fun update(call: PluginCall) {
        val json = call.getString("json") ?: return call.reject("json is required")
        context.getSharedPreferences(InsightsWidget.PREFS, Context.MODE_PRIVATE).edit().putString(InsightsWidget.KEY, json).apply()
        InsightsWidget.refreshAll(context)
        LiftBarWidget.refreshAll(context)
        call.resolve()
    }
}
