package com.roadsafety.app.ui

import android.content.ClipData
import android.content.ClipboardManager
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
import android.view.View
import android.widget.Button
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.google.gson.Gson
import com.roadsafety.app.MainActivity
import com.roadsafety.app.R
import com.roadsafety.app.network.ApiClient
import com.roadsafety.app.network.CrashAlertPayload
import com.roadsafety.app.service.CrashDetectionService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.*

class CancelAlertActivity : AppCompatActivity() {

    private var countDownTimer: CountDownTimer? = null
    private var alarmPlayer: MediaPlayer? = null
    private var isCanceled = false

    private var latitude: Double = 28.6304
    private var longitude: Double = 77.2177

    private lateinit var tvTitle: TextView
    private lateinit var tvCountdown: TextView
    private lateinit var tvStatus: TextView
    private lateinit var tvCrashId: TextView
    private lateinit var btnIAmSafe: Button
    private lateinit var btnClose: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_cancel_alert)

        latitude = intent.getDoubleExtra("latitude", 28.6304)
        longitude = intent.getDoubleExtra("longitude", 77.2177)

        tvTitle = findViewById(R.id.tvTitle)
        tvCountdown = findViewById(R.id.tvCountdown)
        tvStatus = findViewById(R.id.tvStatus)
        tvCrashId = findViewById(R.id.tvCrashId)
        btnIAmSafe = findViewById(R.id.btnIAmSafe)
        btnClose = findViewById(R.id.btnClose)

        startLoudAlarm()

        // 20-second cancelation timer
        countDownTimer = object : CountDownTimer(20_000L, 1_000L) {
            override fun onTick(millisUntilFinished: Long) {
                val seconds = (millisUntilFinished / 1000) + 1
                tvCountdown.text = "$seconds"
            }

            override fun onFinish() {
                stopLoudAlarm()
                if (!isCanceled) {
                    tvCountdown.text = "0"
                    btnIAmSafe.visibility = View.GONE
                    tvStatus.text = "Emergency alert bheja ja raha hai..."
                    dispatchCrashAlert()
                }
            }
        }.start()

        btnIAmSafe.setOnClickListener {
            isCanceled = true
            countDownTimer?.cancel()
            stopLoudAlarm()
            Toast.makeText(this, "Alert cancel kar diya gaya hai.", Toast.LENGTH_SHORT).show()
            finish()
        }

        btnClose.setOnClickListener {
            finish()
        }
    }

    private fun startLoudAlarm() {
        try {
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
        } catch (_: Exception) {
            // Device par default alarm tone missing hone par app crash na ho
        }
    }

    private fun stopLoudAlarm() {
        alarmPlayer?.let {
            if (it.isPlaying) it.stop()
            it.release()
        }
        alarmPlayer = null
    }

    private fun getSavedContactNumber(): String {
        val prefs = getSharedPreferences(MainActivity.PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(MainActivity.KEY_CONTACT_NUMBER, "+919876543210") ?: "+919876543210"
    }

    private fun getSavedEmergencyContacts(): List<String> {
        val prefs = getSharedPreferences(MainActivity.PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(MainActivity.KEY_EMERGENCY_CONTACTS, "+919811111111") ?: ""
        return raw.split(",").map { it.trim() }.filter { it.isNotEmpty() }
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
            contact_number = getSavedContactNumber()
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
                            showAlertResult(
                                title = "ALERT SENT (ONLINE)",
                                status = "Ambulance aur Hospital ko live alert bhej diya gaya hai.",
                                crashId = payload.crash_id
                            )
                        } else {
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
            sendOfflineSmsFallback(payload)
        }
    }

    private fun sendOfflineSmsFallback(payload: CrashAlertPayload) {
        val jsonPlainText = Gson().toJson(payload)
        val smsBody = "CRASH_ALERT|$jsonPlainText"
        val recipients = getSavedEmergencyContacts()

        val smsManager = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            getSystemService(SmsManager::class.java)
        } else {
            @Suppress("DEPRECATION")
            SmsManager.getDefault()
        }

        try {
            for (recipient in recipients) {
                val parts = smsManager.divideMessage(smsBody)
                smsManager.sendMultipartTextMessage(recipient, null, parts, null, null)
            }
            showAlertResult(
                title = "OFFLINE SMS SENT",
                status = "Internet nahi tha. Emergency contacts (${recipients.joinToString()}) ko SMS bhej diya gaya hai.",
                crashId = payload.crash_id
            )
        } catch (e: Exception) {
            showAlertResult(
                title = "DISPATCH ERROR",
                status = "SMS bhejne mein error: ${e.message}",
                crashId = payload.crash_id
            )
        }
    }

    private fun showAlertResult(title: String, status: String, crashId: String) {
        tvTitle.text = title
        tvStatus.text = status
        tvCrashId.visibility = View.VISIBLE
        tvCrashId.text = "crash_id: $crashId (Tap to copy)"
        tvCrashId.setOnClickListener {
            val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            clipboard.setPrimaryClip(ClipData.newPlainText("crash_id", crashId))
            Toast.makeText(this, "crash_id copy ho gaya: $crashId", Toast.LENGTH_SHORT).show()
        }
        btnClose.visibility = View.VISIBLE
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
        // Service ko reset karein taaki agli baar naya crash detect ho sake
        CrashDetectionService.isAlertTriggered = false
    }
}