package af.design.lift

import android.content.Intent
import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.metadata.Metadata
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId

/**
 * Writes finished AFS Lift workouts to Health Connect as strength-training sessions.
 * (Body weight sync goes through @capgo/capacitor-health; it can't write workouts.)
 */
@CapacitorPlugin(name = "WorkoutHealth")
class WorkoutHealthPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val writePerm = HealthPermission.getWritePermission(ExerciseSessionRecord::class)

    private fun client(call: PluginCall): HealthConnectClient? {
        if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
            call.reject("Health Connect isn't available on this phone")
            return null
        }
        return HealthConnectClient.getOrCreate(context)
    }

    @PluginMethod
    fun hasPermission(call: PluginCall) {
        val c = client(call) ?: return
        scope.launch {
            try {
                val granted = c.permissionController.getGrantedPermissions()
                call.resolve(JSObject().put("granted", granted.contains(writePerm)))
            } catch (e: Exception) {
                call.reject(e.message ?: "Couldn't check Health Connect permissions")
            }
        }
    }

    @PluginMethod
    fun requestPermission(call: PluginCall) {
        client(call) ?: return
        val intent: Intent = PermissionController.createRequestPermissionResultContract()
            .createIntent(context, setOf(writePerm))
        startActivityForResult(call, intent, "permissionResult")
    }

    @ActivityCallback
    private fun permissionResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        hasPermission(call)
    }

    @PluginMethod
    fun saveWorkout(call: PluginCall) {
        val c = client(call) ?: return
        val start = call.getLong("start")
        val end = call.getLong("end")
        if (start == null || end == null || end <= start) {
            call.reject("start and end (epoch ms) are required")
            return
        }
        val zone = ZoneId.systemDefault()
        val startI = Instant.ofEpochMilli(start)
        val endI = Instant.ofEpochMilli(end)
        val record = ExerciseSessionRecord(
            startTime = startI,
            startZoneOffset = zone.rules.getOffset(startI),
            endTime = endI,
            endZoneOffset = zone.rules.getOffset(endI),
            metadata = Metadata.manualEntry(),
            exerciseType = ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING,
            title = call.getString("title"),
            notes = call.getString("notes"),
        )
        scope.launch {
            try {
                c.insertRecords(listOf(record))
                call.resolve()
            } catch (e: Exception) {
                call.reject(e.message ?: "Couldn't save the workout to Health Connect")
            }
        }
    }

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
    }
}
