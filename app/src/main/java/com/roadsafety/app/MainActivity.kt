package com.roadsafety.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.roadsafety.app.service.CrashDetectionService
import com.roadsafety.app.ui.CancelAlertActivity

class MainActivity : AppCompatActivity() {

    companion object {
        const val PREFS_NAME = "road_safety_prefs"
        const val KEY_CONTACT_NUMBER = "contact_number"
        const val KEY_EMERGENCY_CONTACTS = "emergency_contacts"
    }

    private lateinit var etContactNumber: EditText
    private lateinit var etEmergencyContacts: EditText
    private lateinit var tvServiceStatus: TextView
    private lateinit var btnToggleService: Button

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val fineLocationGranted = results[Manifest.permission.ACCESS_FINE_LOCATION] == true
        if (fineLocationGranted) {
            startCrashService()
        } else {
            Toast.makeText(
                this,
                "Location permission zaroori hai crash detection ke liye.",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        etContactNumber = findViewById(R.id.etContactNumber)
        etEmergencyContacts = findViewById(R.id.etEmergencyContacts)
        tvServiceStatus = findViewById(R.id.tvServiceStatus)
        btnToggleService = findViewById(R.id.btnToggleService)
        val btnSaveSettings = findViewById<Button>(R.id.btnSaveSettings)
        val btnSimulateCrash = findViewById<Button>(R.id.btnSimulateCrash)

        loadSavedSettings()
        updateServiceUi()

        btnSaveSettings.setOnClickListener {
            saveSettings()
        }

        btnToggleService.setOnClickListener {
            if (CrashDetectionService.isServiceRunning) {
                stopCrashService()
            } else {
                saveSettings(showToast = false)
                requestPermissionsAndStart()
            }
        }

        // Hackathon demo aur integration test ke liye
        btnSimulateCrash.setOnClickListener {
            saveSettings(showToast = false)
            CrashDetectionService.isAlertTriggered = true
            val intent = Intent(this, CancelAlertActivity::class.java).apply {
                putExtra("latitude", CrashDetectionService.latestLatitude)
                putExtra("longitude", CrashDetectionService.latestLongitude)
            }
            startActivity(intent)
        }
    }

    override fun onResume() {
        super.onResume()
        updateServiceUi()
    }

    private fun loadSavedSettings() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        etContactNumber.setText(prefs.getString(KEY_CONTACT_NUMBER, "+919876543210"))
        // Testing ke waqt apna ya teammate ka number rakhein; final demo/production mein 108 add karein
        etEmergencyContacts.setText(prefs.getString(KEY_EMERGENCY_CONTACTS, "+919811111111"))
    }

    private fun saveSettings(showToast: Boolean = true) {
        val userNumber = etContactNumber.text.toString().trim()
        val emergencyNumbers = etEmergencyContacts.text.toString().trim()

        if (userNumber.isEmpty()) {
            etContactNumber.error = "Apna phone number daalein"
            return
        }

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString(KEY_CONTACT_NUMBER, userNumber)
            .putString(KEY_EMERGENCY_CONTACTS, emergencyNumbers)
            .apply()

        if (showToast) {
            Toast.makeText(this, "Settings save ho gayi hain.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun requiredPermissions(): Array<String> {
        val list = mutableListOf(
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.SEND_SMS
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            list.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        return list.toTypedArray()
    }

    private fun requestPermissionsAndStart() {
        val missing = requiredPermissions().filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isEmpty()) {
            startCrashService()
        } else {
            permissionLauncher.launch(missing.toTypedArray())
        }
    }

    private fun startCrashService() {
        val serviceIntent = Intent(this, CrashDetectionService::class.java)
        ContextCompat.startForegroundService(this, serviceIntent)
        CrashDetectionService.isServiceRunning = true
        updateServiceUi()
        Toast.makeText(this, "Crash Detection Guard chalu ho gaya hai.", Toast.LENGTH_SHORT).show()
    }

    private fun stopCrashService() {
        val serviceIntent = Intent(this, CrashDetectionService::class.java)
        stopService(serviceIntent)
        CrashDetectionService.isServiceRunning = false
        updateServiceUi()
        Toast.makeText(this, "Crash Detection Guard band kar diya gaya hai.", Toast.LENGTH_SHORT).show()
    }

    private fun updateServiceUi() {
        if (CrashDetectionService.isServiceRunning) {
            tvServiceStatus.text = "Status: ACTIVE (Sensors monitor ho rahe hain)"
            btnToggleService.text = "Stop Crash Detection"
        } else {
            tvServiceStatus.text = "Status: INACTIVE"
            btnToggleService.text = "Start Crash Detection"
        }
    }
}