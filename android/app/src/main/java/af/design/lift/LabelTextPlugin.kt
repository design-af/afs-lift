package af.design.lift

import android.graphics.BitmapFactory
import android.util.Base64
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions

/**
 * Finds the text in a picture, on the phone (Google's ML Kit, with its model inside the app, so it works offline and
 * the picture goes nowhere). Takes { data: a JPEG in base64 } and resolves { lines: [{ t, p }] }, p being the line's
 * four corners as x, y pairs from its top left. src/labelread.js makes a nutrition label of it.
 */
@CapacitorPlugin(name = "LabelText")
class LabelTextPlugin : Plugin() {
    @PluginMethod
    fun read(call: PluginCall) {
        val bytes = try { Base64.decode(call.getString("data") ?: "", Base64.DEFAULT) } catch (e: IllegalArgumentException) { ByteArray(0) }
        val picture = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return call.reject("That picture could not be opened.")
        val reader = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        reader.process(InputImage.fromBitmap(picture, 0))
            .addOnSuccessListener { found ->
                val lines = JSArray()
                for (block in found.textBlocks) for (line in block.lines) {
                    val corners = line.cornerPoints ?: continue
                    val p = JSArray()
                    for (c in corners) { p.put(c.x); p.put(c.y) }
                    lines.put(JSObject().put("t", line.text).put("p", p))
                }
                call.resolve(JSObject().put("lines", lines))
            }
            .addOnFailureListener { e -> call.reject(e.message ?: "The picture couldn't be read") }
            .addOnCompleteListener { reader.close() }
    }
}
