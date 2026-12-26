package af.design.lift

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning

/**
 * Scans a food's barcode with Google's own scanner screen (part of Google Play services), so the app
 * never needs the camera permission. Resolves { code }, or { code: "" } when you back out.
 */
@CapacitorPlugin(name = "Barcode")
class BarcodePlugin : Plugin() {
    @PluginMethod
    fun scan(call: PluginCall) {
        val host = activity ?: return call.reject("The app isn't open")
        val options = GmsBarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_EAN_13, Barcode.FORMAT_EAN_8, Barcode.FORMAT_UPC_A, Barcode.FORMAT_UPC_E)
            .enableAutoZoom()
            .build()
        GmsBarcodeScanning.getClient(host, options).startScan()
            .addOnSuccessListener { barcode -> call.resolve(JSObject().put("code", barcode.rawValue ?: "")) }
            .addOnCanceledListener { call.resolve(JSObject().put("code", "")) }
            .addOnFailureListener { e -> call.reject(e.message ?: "The scanner didn't open") }
    }
}
