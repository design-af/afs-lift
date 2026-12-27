package af.design.lift

import android.content.Intent
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Between the app and its widgets: takes the widgets' content ({ json }) and redraws them, hands over supplement
 * ticks made on the Home Screen, and says which page a widget button asked for.
 */
@CapacitorPlugin(name = "WidgetData")
class WidgetDataPlugin : Plugin() {
    companion object {
        @Volatile var instance: WidgetDataPlugin? = null
    }

    private var go: String? = null

    override fun load() {
        instance = this
        read(activity?.intent)
    }

    override fun handleOnNewIntent(intent: Intent?) {
        super.handleOnNewIntent(intent)
        read(intent)
        if (go != null) notifyListeners("go", JSObject())
    }

    // opening the app from Recents repeats the last intent; only a fresh tap counts
    private fun read(intent: Intent?) {
        if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        go = intent.getStringExtra(Widgets.EXTRA_GO) ?: return
        intent.removeExtra(Widgets.EXTRA_GO)
    }

    fun tapped() { notifyListeners("supps", JSObject()) }

    @PluginMethod
    fun update(call: PluginCall) {
        val json = call.getString("json") ?: return call.reject("json is required")
        Widgets.prefs(context).edit().putString(Widgets.KEY, json).apply()
        Widgets.refreshAll(context)
        call.resolve()
    }

    @PluginMethod
    fun takeGo(call: PluginCall) {
        call.resolve(JSObject().put("go", go ?: ""))
        go = null
    }

    /** { taps: "{ date: { on, min } }" } */
    @PluginMethod
    fun taps(call: PluginCall) {
        call.resolve(JSObject().put("taps", Widgets.prefs(context).getString(Widgets.TAPS, "{}")))
    }

    /** Called with the same text once those are logged; a day tapped again since then stays. */
    @PluginMethod
    fun clearTaps(call: PluginCall) {
        val done = Widgets.parse(call.getString("taps"))
        synchronized(Widgets) {
            val now = Widgets.parse(Widgets.prefs(context).getString(Widgets.TAPS, null))
            for (d in done.keys()) if (now.optJSONObject(d)?.toString() == done.optJSONObject(d)?.toString()) now.remove(d)
            Widgets.prefs(context).edit().putString(Widgets.TAPS, now.toString()).commit()
        }
        Widgets.refreshAll(context)
        call.resolve()
    }
}
