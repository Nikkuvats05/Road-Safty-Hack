package com.roadsafety.app.ui

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Bundle
import android.os.CountDownTimer
import android.telephony.SmsManager
import android.widget.Button
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.google.gson.Gson
import com.roadsafety.app.R
import com.roadsafety.app.network.ApiClient
import com.roadsafety.app.network.CrashAlertPayload
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.*

class CancelAlertActivity : AppCompatActivity() {

    private var countDownTimer: CountDownTimer? = null
    private var alarmPlayer: MediaPlayer? = null
    private var isCanceled = false

    private var latitude: Double = 0.0
    private var longitude: Double = 0.0

    // User profile / SharedPreferences se load karein
    private val userContactNumber = "+919876543210"
    private val emergencyContacts = listOf("108", "+919811111111")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_cancel_alert)

        latitude = intent.getDoubleExtra("latitude", 0.0)
        longitude = intent.getDoubleExtra("longitude", 0.0)

        val tvTimer = findViewById<TextView>(R.id.tvCountdown)
        val btnSafe = findViewById<Button>(R.id.btnIAmSafe)

        startLoudAlarm()

        // Task 2: 20-second cancelation timer
        countDownTimer = object : CountDownTimer(20_000L, 1_000L) {
            override fun onTick(millisUntilFinished: Long) {
                val seconds = (millisUntilFinished / 1000) + 1
                tvTimer.text = "$seconds"
            }

            override fun onFinish() {
                stopLoudAlarm()
                if (!isCanceled) {
                    tvTimer.text = "0"
                    dispatchCrashAlert()
                }
            }
        }.start()

        btnSafe.setOnClickListener {
            isCanceled = true
            countDownTimer?.cancel()
            stopLoudAlarm()
            Toast.makeText(this, "Alert cancel kar diya gaya hai.", Toast.LENGTH_SHORT).show()
            finish()
        }
    }

    private fun startLoudAlarm() {
        val alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)

        alarmPlayer = MediaPlayer().apply {
            setDataSource(applicationContext, alarmUri)
            setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            )
            isLooping = true
            prepare()
            start()
        }
    }

    private fun stopLoudAlarm() {
        alarmPlayer?.let {
            if (it.isPlaying) it.stop()
            it.release()
        }
        alarmPlayer = null
    }

    private fun buildExactContractPayload(): CrashAlertPayload {
        val isoFormatter = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
        val generatedCrashId = "CRASH_${System.currentTimeMillis().toString().takeLast(6)}"

        return CrashAlertPayload(
            crash_id = generatedCrashId,
            latitude = latitude,
            longitude = longitude,
            timestamp = isoFormatter.format(Date()),
            victim_count = 1,
            injury_severity = null,
            vehicle_type = null,
            photo_url = null,
            hospital_status = "pending",
            referral_hospital_id = null,
            contact_number = userContactNumber
        )
    }

    private fun dispatchCrashAlert() {
        val payload = buildExactContractPayload()

        if (isInternetAvailable()) {
            lifecycleScope.launch(Dispatchers.IO) {
                try {
                    val response = ApiClient.service.sendCrashAlert(payload)
                    withContext(Dispatchers.Main) {
                        if (response.isSuccessful) {
                            Toast.makeText(
                                this@CancelAlertActivity,
                                "Emergency Alert bhej diya gaya (${payload.crash_id})",
                                Toast.LENGTH_LONG
                            ).show()
                        } else {
                            // Server error par automatic offline SMS fallback
                            sendOfflineSmsFallback(payload)
                        }
                    }
                } catch (e: Exception) {
                    withContext(Dispatchers.Main) {
                        sendOfflineSmsFallback(payload)
                    }
                }
            }
        } else {
            // Task 3: Offline SMS Fallback
            sendOfflineSmsFallback(payload)
        }
    }

    private fun sendOfflineSmsFallback(payload: CrashAlertPayload) {
        // JSON ko compact plain text string mein format karna (exact contract keys ke saath)
        val jsonPlainText = Gson().toJson(payload)
        val smsBody = "CRASH_ALERT|$jsonPlainText"

        val smsManager = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            getSystemService(SmsManager::class.java)
        } else {
            @Suppress("DEPRECATION")
            SmsManager.getDefault()
        }

        try {
            for (recipient in emergencyContacts) {
                val parts = smsManager.divideMessage(smsBody)
                smsManager.sendMultipartTextMessage(recipient, null, parts, null, null)
            }
            Toast.makeText(
                this,
                "Offline mode: 108 aur emergency contacts ko SMS bhej diya gaya.",
                Toast.LENGTH_LONG
            ).show()
        } catch (e: Exception) {
            Toast.makeText(this, "SMS bhejne mein error: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    private fun isInternetAvailable(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    override fun onDestroy() {
        super.onDestroy()
        countDownTimer?.cancel()
        stopLoudAlarm()
    }
}