package af.design.lift

import android.content.Intent
import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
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
 * Writes finished AFS Lift workouts to Health Connect as strength-training sessions, and reads what a
 * watch recorded during a workout (active and total calories, heart rate) for the calorie comparison.
 * (Body weight sync goes through @capgo/capacitor-health; it can't write workouts.)
 */
@CapacitorPlugin(name = "WorkoutHealth")
class WorkoutHealthPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val writePerm = HealthPermission.getWritePermission(ExerciseSessionRecord::class)
    private val sessionPerm = HealthPermission.getReadPermission(ExerciseSessionRecord::class)
    private val activePerm = HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class)
    private val totalPerm = HealthPermission.getReadPermission(TotalCaloriesBurnedRecord::class)
    private val heartPerm = HealthPermission.getReadPermission(HeartRateRecord::class)
    private val allPerms = setOf(writePerm, sessionPerm, activePerm, totalPerm, heartPerm)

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
                call.resolve(JSObject()
                    .put("granted", granted.contains(writePerm))
                    .put("calories", granted.contains(activePerm) || granted.contains(totalPerm))
                    .put("exercise", granted.contains(sessionPerm))
                    .put("heart", granted.contains(heartPerm)))
            } catch (e: Exception) {
                call.reject(e.message ?: "Couldn't check Health Connect permissions")
            }
        }
    }

    @PluginMethod
    fun requestPermission(call: PluginCall) {
        client(call) ?: return
        val intent: Intent = PermissionController.createRequestPermissionResultContract()
            .createIntent(context, allPerms)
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

    // What Health Connect has for a time window (a workout): each total read separately, so a missing
    // permission or no data for one doesn't hide the others. Null = nothing recorded.
    // `sessions` is each exercise another app logged then, with that app's calories for the part inside the
    // window, so lifting can be told from walking. Left out when reading exercise isn't allowed.
    @PluginMethod
    fun readStats(call: PluginCall) {
        val c = client(call) ?: return
        val start = call.getLong("start")
        val end = call.getLong("end")
        if (start == null || end == null || end <= start) {
            call.reject("start and end (epoch ms) are required")
            return
        }
        val range = TimeRangeFilter.between(Instant.ofEpochMilli(start), Instant.ofEpochMilli(end))
        scope.launch {
            val out = JSObject()
            val origins = mutableSetOf<String>()
            suspend fun <T : Any> one(metric: androidx.health.connect.client.aggregate.AggregateMetric<T>, put: (T) -> Unit) {
                try {
                    val r = c.aggregate(AggregateRequest(setOf(metric), range))
                    r[metric]?.let(put)
                    r.dataOrigins.forEach { origins.add(it.packageName) }
                } catch (_: Exception) { }
            }
            one(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL) { out.put("active", it.inKilocalories) }
            one(TotalCaloriesBurnedRecord.ENERGY_TOTAL) { out.put("total", it.inKilocalories) }
            one(HeartRateRecord.BPM_AVG) { out.put("hrAvg", it) }
            one(HeartRateRecord.BPM_MAX) { out.put("hrMax", it) }
            try {
                // without this check Health Connect may answer with only the app's own workouts
                if (c.permissionController.getGrantedPermissions().contains(sessionPerm)) {
                    val list = com.getcapacitor.JSArray()
                    // asked from earlier on: a session can begin before the workout does here
                    val wide = TimeRangeFilter.between(Instant.ofEpochMilli(start - 6 * 3600_000L), Instant.ofEpochMilli(end))
                    for (x in c.readRecords(ReadRecordsRequest(ExerciseSessionRecord::class, wide)).records) {
                        val from = maxOf(x.startTime.toEpochMilli(), start)
                        val to = minOf(x.endTime.toEpochMilli(), end)
                        val pkg = x.metadata.dataOrigin.packageName
                        if (to <= from || pkg == context.packageName) continue
                        val o = JSObject().put("type", x.exerciseType).put("start", from).put("end", to).put("source", pkg)
                        val part = TimeRangeFilter.between(Instant.ofEpochMilli(from), Instant.ofEpochMilli(to))
                        for ((key, metric) in listOf("active" to ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL, "total" to TotalCaloriesBurnedRecord.ENERGY_TOTAL)) {
                            try {
                                c.aggregate(AggregateRequest(setOf(metric), part, setOf(DataOrigin(pkg))))[metric]?.let { o.put(key, it.inKilocalories) }
                            } catch (_: Exception) { }
                        }
                        list.put(o)
                    }
                    out.put("sessions", list)
                }
            } catch (_: Exception) { }
            origins.remove(context.packageName)
            out.put("sources", com.getcapacitor.JSArray(origins.toList()))
            call.resolve(out)
        }
    }

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
    }
}
