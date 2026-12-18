package com.roadsafety.app.service

import android.annotation.SuppressLint
import android.app.*
import android.content.Context
import android.content.Intent
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import com.google.android.gms.location.*
import com.roadsafety.app.ui.CancelAlertActivity
import kotlin.math.sqrt

class CrashDetectionService : Service(), SensorEventListener {

    private lateinit var sensorManager: SensorManager
    private lateinit var fusedLocationClient: FusedLocationProviderClient

    // Thresholds (Hackathon demo ke liye shake test par inhein thoda kam rakh sakte hain)
    private val G_FORCE_THRESHOLD = 3.5f       // ~3.5G sudden impact
    private val GYRO_THRESHOLD = 4.0f          // rad/s sudden tilt/flip
    private val SPEED_DROP_THRESHOLD = 15.0f   // km/h sudden drop

    private var lastGyroMagnitude = 0f
    private var previousSpeedKmph = 0f
    private var latestLatitude = 0.0
    private var latestLongitude = 0.0
    private var isAlertTriggered = false

    private val locationCallback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            val location = result.lastLocation ?: return
            latestLatitude = location.latitude
            latestLongitude = location.longitude

            val currentSpeedKmph = location.speed * 3.6f
            val speedDrop = previousSpeedKmph - currentSpeedKmph
            if (speedDrop >= SPEED_DROP_THRESHOLD && lastGyroMagnitude >= GYRO_THRESHOLD) {
                triggerCancelationScreen()
            }
            previousSpeedKmph = currentSpeedKmph
        }
    }

    override fun onCreate() {
        super.onCreate()
        startForegroundNotification()

        sensorManager = getSystemService(Context.SENSOR_SERVICE) as SensorManager
        val accelerometer = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        val gyroscope = sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE)

        accelerometer?.let {
            sensorManager.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME)
        }
        gyroscope?.let {
            sensorManager.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME)
        }

        fusedLocationClient = LocationServices.getFusedLocationProviderClient(this)
        startLocationUpdates()
    }

    @SuppressLint("MissingPermission")
    private fun startLocationUpdates() {
        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 2000L)
            .setMinUpdateIntervalMillis(1000L)
            .build()
        fusedLocationClient.requestLocationUpdates(request, locationCallback, Looper.getMainLooper())
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (isAlertTriggered) return

        when (event.sensor.type) {
            Sensor.TYPE_GYROSCOPE -> {
                val (gx, gy, gz) = event.values
                lastGyroMagnitude = sqrt(gx * gx + gy * gy + gz * gz)
            }
            Sensor.TYPE_ACCELEROMETER -> {
                val (ax, ay, az) = event.values
                val gForce = sqrt(ax * ax + ay * ay + az * az) / SensorManager.GRAVITY_EARTH

                // Sudden G-force spike + rotation detect hone par alert trigger karein
                if (gForce >= G_FORCE_THRESHOLD && lastGyroMagnitude >= GYRO_THRESHOLD) {
                    triggerCancelationScreen()
                }
            }
        }
    }

    private fun triggerCancelationScreen() {
        if (isAlertTriggered) return
        isAlertTriggered = true

        val intent = Intent(this, CancelAlertActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            putExtra("latitude", latestLatitude)
            putExtra("longitude", latestLongitude)
        }
        startActivity(intent)
    }

    private fun startForegroundNotification() {
        val channelId = "crash_detection_channel"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                channelId,
                "Crash Detection Active",
                NotificationManager.IMPORTANCE_LOW
            )
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }

        val notification = NotificationCompat.Builder(this, channelId)
            .setContentTitle("Road Safety Guard Active")
            .setContentText("Impact aur speed sensors monitor ho rahe hain")
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .build()

        startForeground(101, notification)
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    override fun onDestroy() {
        super.onDestroy()
        sensorManager.unregisterListener(this)
        fusedLocationClient.removeLocationUpdates(locationCallback)
    }

    override fun onBind(intent: Intent?): IBinder? = null
}