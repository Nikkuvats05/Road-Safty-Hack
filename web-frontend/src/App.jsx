import React, { useEffect, useRef, useState } from "react";

// Live FastAPI Backend Base URL (trailing slash ke bina)
const BASE_URL = "https://road-safty-hack.onrender.com";
const POLL_INTERVAL_MS = 3000;

const MAJOR_HOSPITALS = [
  { id: "HOSP_TRAUMA_01", name: "District Trauma Centre (Level 1 — ICU & Neuro)" },
  { id: "HOSP_CIVIL_02", name: "Civil Hospital Emergency Wing (24x7 Trauma)" },
  { id: "HOSP_CITY_03", name: "City Multi-Specialty Hospital (Ortho & Surgery)" },
  { id: "HOSP_HIGHWAY_04", name: "Highway Trauma Care Unit (Blood Bank)" },
];

const INJURY_META = {
  bleeding: { icon: "🩸", label: "Bleeding", badge: "bg-red-900/60 text-red-200 border-red-500" },
  unconscious: { icon: "😵", label: "Unconscious", badge: "bg-purple-900/60 text-purple-200 border-purple-500" },
  trapped: { icon: "🚧", label: "Trapped", badge: "bg-orange-900/60 text-orange-200 border-orange-500" },
  minor: { icon: "🩹", label: "Minor", badge: "bg-emerald-900/60 text-emerald-200 border-emerald-500" },
};

const VEHICLE_META = {
  two_wheeler: { icon: "🏍️", label: "Two Wheeler" },
  car: { icon: "🚗", label: "Car" },
  truck: { icon: "🚚", label: "Truck" },
  pedestrian: { icon: "🚶", label: "Pedestrian" },
};

const STATUS_BADGE = {
  pending: "bg-yellow-500/20 text-yellow-300 border-yellow-500/60",
  accepted: "bg-emerald-500/20 text-emerald-300 border-emerald-500/60",
  referred: "bg-blue-500/20 text-blue-300 border-blue-500/60",
};

// Web Audio API Beep Alarm Helper (koi external mp3 file nahi)
function useBeepAlarm() {
  const audioCtxRef = useRef(null);
  const beepIntervalRef = useRef(null);

  const playSingleBeep = () => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!audioCtxRef.current) audioCtxRef.current = new AudioCtx();
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") ctx.resume();

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(880, ctx.currentTime); // high-urgency siren pitch
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch {
      // Browser autoplay restriction fallback
    }
  };

  const startAlarm = () => {
    stopAlarm();
    playSingleBeep();
    beepIntervalRef.current = setInterval(playSingleBeep, 600);
  };

  const stopAlarm = () => {
    if (beepIntervalRef.current) {
      clearInterval(beepIntervalRef.current);
      beepIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  };

  return { startAlarm, stopAlarm };
}

export default function App() {
  const [activeTab, setActiveTab] = useState("detect"); // detect | triage | doctor | dashboard

  // Global crash list & active crash_id
  const [crashes, setCrashes] = useState([]);
  const [activeCrashId, setActiveCrashId] = useState("");
  const [lastSynced, setLastSynced] = useState(null);
  const [networkError, setNetworkError] = useState("");

  // --- TAB 1: Crash Detection & 20s Timer State ---
  const [isAlertActive, setIsAlertActive] = useState(false);
  const [countdown, setCountdown] = useState(20);
  const [dispatching, setDispatching] = useState(false);
  const [detectMsg, setDetectMsg] = useState("");
  const [contact_number, setContactNumber] = useState("+919876543210");
  const { startAlarm, stopAlarm } = useBeepAlarm();

  // --- TAB 2: Bystander Triage State ---
  const [victim_count, setVictimCount] = useState(1);
  const [injury_severity, setInjurySeverity] = useState("bleeding");
  const [vehicle_type, setVehicleType] = useState("two_wheeler");
  const [photo_url, setPhotoUrl] = useState("");
  const [triageSaving, setTriageSaving] = useState(false);
  const [triageStatusMsg, setTriageStatusMsg] = useState("");

  // --- TAB 3: ER Doctor Referral State ---
  const [referral_hospital_id, setReferralHospitalId] = useState("");
  const [doctorSaving, setDoctorSaving] = useState(false);
  const [doctorStatusMsg, setDoctorStatusMsg] = useState("");

  // --- TAB 4: Hospital Dashboard Filter ---
  const [statusFilter, setStatusFilter] = useState("all");

  // Fetch all crashes (GET /crashes)
  const fetchCrashes = async () => {
    try {
      const res = await fetch(`${BASE_URL}/crashes`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list = Array.isArray(data) ? data : [];
      setCrashes(list);
      setLastSynced(new Date().toLocaleTimeString());
      setNetworkError("");
      setActiveCrashId((prev) => prev || (list[0]?.crash_id ?? ""));
    } catch (err) {
      setNetworkError(
        `Backend unreachable ya Render free server wake up ho raha hai (30–40 sec wait karein). Error: ${err.message}`
      );
    }
  };

  // Poll GET /crashes every 3 seconds
  useEffect(() => {
    fetchCrashes();
    const timer = setInterval(fetchCrashes, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  // Cleanup alarm on unmount
  useEffect(() => () => stopAlarm(), []);

  // 20-Second Countdown Logic
  useEffect(() => {
    if (!isAlertActive) return;

    if (countdown <= 0) {
      stopAlarm();
      setIsAlertActive(false);
      triggerPostCrashAlert();
      return;
    }

    const t = setTimeout(() => setCountdown((prev) => prev - 1), 1000);
    return () => clearTimeout(t);
  }, [isAlertActive, countdown]);

  const handleSimulateCrash = () => {
    setDetectMsg("");
    setCountdown(20);
    setIsAlertActive(true);
    startAlarm();
  };

  const handleCancelAlert = () => {
    stopAlarm();
    setIsAlertActive(false);
    setCountdown(20);
    setDetectMsg("Alert cancel kar diya gaya. Aap safe hain.");
  };

  // POST /crash/alert (exact 11 Master_API_Contract fields)
  const triggerPostCrashAlert = async () => {
    setDispatching(true);
    setDetectMsg("Emergency Alert live backend par bhej rahe hain...");

    const generatedCrashId = `CRASH_${String(Date.now()).slice(-6)}`;
    const payload = {
      crash_id: generatedCrashId,
      latitude: 28.6304,
      longitude: 77.2177,
      timestamp: new Date().toISOString(),
      victim_count: 1,
      injury_severity: null,
      vehicle_type: null,
      photo_url: null,
      hospital_status: "pending",
      referral_hospital_id: null,
      contact_number: contact_number.trim() || "+919876543210",
    };

    try {
      const res = await fetch(`${BASE_URL}/crash/alert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      setActiveCrashId(generatedCrashId);
      await fetchCrashes();
      setDetectMsg(`Dispatched! Case ID: ${generatedCrashId}`);
      setTriageStatusMsg("");
      setActiveTab("triage"); // automatically navigate to Triage page
    } catch (err) {
      setDetectMsg(
        `API / CORS Error: ${err.message}. Render backend wake hone ke liye 30 sec wait karke dobara try karein.`
      );
    } finally {
      setDispatching(false);
    }
  };

  // PATCH /crash/{crash_id}/triage
  const handleTriageSubmit = async (e) => {
    e.preventDefault();
    if (!activeCrashId) {
      setTriageStatusMsg("Pehle active crash_id select karein ya Simulate Crash dabayein.");
      return;
    }

    setTriageSaving(true);
    setTriageStatusMsg("");

    const payload = {
      victim_count: Number(victim_count),
      injury_severity,
      vehicle_type,
      photo_url: photo_url.trim() || null,
    };

    try {
      const res = await fetch(`${BASE_URL}/crash/${encodeURIComponent(activeCrashId)}/triage`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      await fetchCrashes();
      setTriageStatusMsg(`✅ Triage update save ho gaya (${activeCrashId}).`);
    } catch (err) {
      setTriageStatusMsg(
        `❌ Triage submit failed (${err.message}). Check karein ki crash_id server par exist karta hai aur CORS enabled hai.`
      );
    } finally {
      setTriageSaving(false);
    }
  };

  // PATCH /crash/{crash_id}/status
  const handleDoctorAction = async (newStatus) => {
    if (!activeCrashId) {
      setDoctorStatusMsg("Pehle koi crash case select karein.");
      return;
    }
    if (newStatus === "referred" && !referral_hospital_id) {
      setDoctorStatusMsg("Refer karne ke liye major hospital select karein.");
      return;
    }

    setDoctorSaving(true);
    setDoctorStatusMsg("");

    const payload = {
      hospital_status: newStatus,
      referral_hospital_id: newStatus === "referred" ? referral_hospital_id : null,
    };

    try {
      const res = await fetch(`${BASE_URL}/crash/${encodeURIComponent(activeCrashId)}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      await fetchCrashes();
      setDoctorStatusMsg(
        `✅ Status updated to "${newStatus.toUpperCase()}"${
          newStatus === "referred" ? ` → ${referral_hospital_id}` : ""
        }.`
      );
    } catch (err) {
      setDoctorStatusMsg(`❌ Status update failed: ${err.message}`);
    } finally {
      setDoctorSaving(false);
    }
  };

  const selectedCrash = crashes.find((c) => c.crash_id === activeCrashId) || null;
  const filteredCrashes =
    statusFilter === "all"
      ? crashes
      : crashes.filter((c) => c.hospital_status === statusFilter);
  const totalVictims = crashes.reduce((sum, c) => sum + (Number(c.victim_count) || 0), 0);
  const countByStatus = (st) => crashes.filter((c) => c.hospital_status === st).length;

  // FULL-SCREEN RED FLASHING EMERGENCY OVERLAY (20s Timer)
  if (isAlertActive) {
    return (
      <div className="min-h-screen w-full bg-red-700 animate-pulse flex flex-col items-center justify-between p-6 text-white text-center select-none">
        <div className="mt-8">
          <span className="inline-block bg-black/40 border border-white/40 px-4 py-1.5 rounded-full text-xs font-extrabold tracking-widest uppercase">
            Emergency Alert Triggered
          </span>
          <h1 className="text-4xl md:text-5xl font-black mt-4 tracking-tight">
            CRASH DETECTED!
          </h1>
        </div>

        <div className="w-56 h-56 rounded-full border-8 border-yellow-300 bg-red-900/70 flex flex-col items-center justify-center shadow-2xl">
          <span className="text-8xl font-black text-yellow-300 leading-none">
            {countdown}
          </span>
          <span className="text-xs font-bold tracking-widest mt-1 text-red-100">
            SECONDS LEFT
          </span>
        </div>

        <div className="w-full max-w-md mb-6">
          <p className="text-sm md:text-base font-medium mb-6 text-red-100">
            20 second mein ambulance dispatch alert bhej diya jayega. Agar aap safe hain to neeche green button dabayein.
          </p>
          <button
            onClick={handleCancelAlert}
            className="w-full py-5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-xl font-black shadow-2xl border-2 border-emerald-300 transition"
          >
            I AM SAFE — CANCEL ALERT
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans">
      {/* Top Navbar */}
      <header className="bg-slate-900 border-b border-slate-800 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="bg-red-600 text-white text-xs font-black px-2.5 py-1 rounded">
              LIVE
            </span>
            <div>
              <h1 className="text-lg font-bold leading-tight">
                Golden Hour Emergency Response
              </h1>
              <p className="text-xs text-slate-400">
                Road Safety Hackathon 2027 · Master API Contract
              </p>
            </div>
          </div>

          <nav className="flex flex-wrap gap-2">
            {[
              { id: "detect", label: "🚨 20s Alert" },
              { id: "triage", label: "🩹 Bystander Triage" },
              { id: "doctor", label: "🩺 ER Doctor" },
              { id: "dashboard", label: "🏥 Dashboard" },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-lg text-sm font-semibold transition ${
                  activeTab === tab.id
                    ? "bg-red-600 text-white shadow"
                    : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      {/* Global Network Warning */}
      {networkError && (
        <div className="max-w-7xl mx-auto px-4 mt-4">
          <div className="bg-amber-950/70 border border-amber-500/60 text-amber-200 px-4 py-2.5 rounded-lg text-xs">
            ⚠️ {networkError}
          </div>
        </div>
      )}

      {/* Case Selector (Triage & Doctor Tabs) */}
      {(activeTab === "triage" || activeTab === "doctor") && (
        <div className="max-w-3xl mx-auto px-4 mt-5">
          <div className="bg-slate-900 border border-slate-800 p-3 rounded-xl flex flex-wrap items-center gap-3">
            <label className="text-xs font-bold uppercase text-slate-400">
              Active crash_id:
            </label>
            <select
              value={activeCrashId}
              onChange={(e) => setActiveCrashId(e.target.value)}
              className="flex-1 min-w-[200px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-white"
            >
              {crashes.length === 0 ? (
                <option value="">Koi crash record nahi hai</option>
              ) : (
                crashes.map((c) => (
                  <option key={c.crash_id} value={c.crash_id}>
                    {c.crash_id} — {c.hospital_status.toUpperCase()} (Victims: {c.victim_count ?? 1})
                  </option>
                ))
              )}
            </select>
            <button
              onClick={fetchCrashes}
              className="px-3 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-xs font-bold"
            >
              ↻ Refresh
            </button>
          </div>
        </div>
      )}

      <main className="max-w-7xl mx-auto px-4 py-6">
        {/* ================= TAB 1: CRASH DETECTION & 20s TIMER ================= */}
        {activeTab === "detect" && (
          <div className="max-w-md mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
            <h2 className="text-2xl font-bold text-red-400 mb-2">
              Crash Detection Demo
            </h2>
            <p className="text-sm text-slate-400 mb-5">
              Impact simulate karein. Poori screen red flash hogi aur 20-second loud beep alarm bajega. Cancel na karne par automatically <code className="text-slate-200">POST /crash/alert</code> fire hoga.
            </p>

            <div className="mb-5">
              <label className="block text-xs font-bold uppercase text-slate-400 mb-1.5">
                Victim / Emergency contact_number
              </label>
              <input
                type="tel"
                value={contact_number}
                onChange={(e) => setContactNumber(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-3 text-sm font-mono text-white"
              />
            </div>

            <button
              onClick={handleSimulateCrash}
              disabled={dispatching}
              className="w-full py-4 rounded-xl bg-red-600 hover:bg-red-500 active:scale-95 text-white text-lg font-black shadow-lg transition disabled:opacity-50"
            >
              {dispatching ? "Dispatching..." : "🚨 Simulate Crash Impact"}
            </button>

            {detectMsg && (
              <div className="mt-4 p-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-slate-200">
                {detectMsg}
              </div>
            )}
          </div>
        )}

        {/* ================= TAB 2: BYSTANDER ONE-TAP TRIAGE ================= */}
        {activeTab === "triage" && (
          <form
            onSubmit={handleTriageSubmit}
            className="max-w-md mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl"
          >
            <h2 className="text-xl font-bold text-white mb-1">
              Bystander One-Tap Triage
            </h2>
            <p className="text-xs text-slate-400 mb-5 font-mono">
              PATCH /crash/{activeCrashId || "{crash_id}"}/triage
            </p>

            {/* victim_count */}
            <div className="mb-5">
              <p className="text-sm font-semibold mb-2">1. victim_count</p>
              <div className="grid grid-cols-3 gap-3">
                {[1, 2, 3].map((num) => (
                  <button
                    type="button"
                    key={num}
                    onClick={() => setVictimCount(num)}
                    className={`py-4 rounded-xl text-xl font-black border-2 transition ${
                      victim_count === num
                        ? "bg-red-600 border-red-400 text-white"
                        : "bg-slate-950 border-slate-700 text-slate-300"
                    }`}
                  >
                    {num === 3 ? "3+" : num}
                  </button>
                ))}
              </div>
            </div>

            {/* injury_severity */}
            <div className="mb-5">
              <p className="text-sm font-semibold mb-2">2. injury_severity</p>
              <div className="grid grid-cols-2 gap-3">
                {Object.entries(INJURY_META).map(([key, meta]) => (
                  <button
                    type="button"
                    key={key}
                    onClick={() => setInjurySeverity(key)}
                    className={`p-4 rounded-xl border-2 flex flex-col items-center transition ${
                      injury_severity === key
                        ? "bg-red-600 border-red-400 text-white"
                        : "bg-slate-950 border-slate-700 text-slate-300"
                    }`}
                  >
                    <span className="text-3xl mb-1">{meta.icon}</span>
                    <span className="text-sm font-bold">{meta.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* vehicle_type */}
            <div className="mb-5">
              <p className="text-sm font-semibold mb-2">3. vehicle_type</p>
              <div className="grid grid-cols-2 gap-3">
                {Object.entries(VEHICLE_META).map(([key, meta]) => (
                  <button
                    type="button"
                    key={key}
                    onClick={() => setVehicleType(key)}
                    className={`p-4 rounded-xl border-2 flex flex-col items-center transition ${
                      vehicle_type === key
                        ? "bg-blue-600 border-blue-400 text-white"
                        : "bg-slate-950 border-slate-700 text-slate-300"
                    }`}
                  >
                    <span className="text-3xl mb-1">{meta.icon}</span>
                    <span className="text-sm font-bold">{meta.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* photo_url */}
            <div className="mb-5">
              <label className="block text-sm font-semibold mb-1.5">
                4. photo_url (optional)
              </label>
              <input
                type="url"
                placeholder="https://example.com/crash-scene.jpg"
                value={photo_url}
                onChange={(e) => setPhotoUrl(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
              />
            </div>

            <button
              type="submit"
              disabled={triageSaving}
              className="w-full py-4 rounded-xl bg-red-600 hover:bg-red-500 text-white font-black text-base shadow-lg disabled:opacity-50"
            >
              {triageSaving ? "Submitting..." : "Send Triage Update"}
            </button>

            {triageStatusMsg && (
              <div className="mt-4 p-3 rounded-xl bg-slate-950 border border-slate-700 text-sm">
                {triageStatusMsg}
              </div>
            )}
          </form>
        )}

        {/* ================= TAB 3: ER DOCTOR REFERRAL ================= */}
        {activeTab === "doctor" && (
          <div className="max-w-lg mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
            {!selectedCrash ? (
              <p className="text-center text-slate-400 py-8">
                Koi crash case select nahi hai.
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-xl font-bold font-mono">
                      {selectedCrash.crash_id}
                    </h2>
                    <p className="text-xs text-slate-400">ER Doctor Referral Interface</p>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold uppercase border ${
                      STATUS_BADGE[selectedCrash.hospital_status] ||
                      "bg-slate-800 text-slate-300 border-slate-600"
                    }`}
                  >
                    {selectedCrash.hospital_status}
                  </span>
                </div>

                {selectedCrash.photo_url ? (
                  <img
                    src={selectedCrash.photo_url}
                    alt="Crash scene"
                    className="w-full h-52 object-cover rounded-xl mb-4 border border-slate-700"
                  />
                ) : (
                  <div className="w-full h-32 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center text-slate-500 text-sm mb-4">
                    No photo_url uploaded
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 text-xs bg-slate-950 p-4 rounded-xl border border-slate-800 mb-5">
                  <div>
                    <span className="text-slate-400 block">victim_count</span>
                    <strong className="text-sm">{selectedCrash.victim_count ?? "-"}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">injury_severity</span>
                    <strong className="text-sm">
                      {selectedCrash.injury_severity || "pending"}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">vehicle_type</span>
                    <strong className="text-sm">
                      {selectedCrash.vehicle_type || "pending"}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">contact_number</span>
                    <strong className="text-sm font-mono">
                      {selectedCrash.contact_number}
                    </strong>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-400 block">latitude, longitude</span>
                    <a
                      href={`https://maps.google.com/?q=${selectedCrash.latitude},${selectedCrash.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-400 hover:underline font-mono"
                    >
                      {Number(selectedCrash.latitude).toFixed(4)},{" "}
                      {Number(selectedCrash.longitude).toFixed(4)} ↗
                    </a>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-400 block">timestamp</span>
                    <span className="font-mono">{selectedCrash.timestamp}</span>
                  </div>
                </div>

                <div className="mb-4">
                  <label className="block text-xs font-bold uppercase text-slate-400 mb-1.5">
                    referral_hospital_id (refer karne par)
                  </label>
                  <select
                    value={referral_hospital_id}
                    onChange={(e) => setReferralHospitalId(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
                  >
                    <option value="">-- Major Hospital select karein --</option>
                    {MAJOR_HOSPITALS.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name} ({h.id})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    disabled={doctorSaving}
                    onClick={() => handleDoctorAction("accepted")}
                    className="py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm disabled:opacity-50"
                  >
                    ✅ Keep / Handle
                  </button>
                  <button
                    disabled={doctorSaving}
                    onClick={() => handleDoctorAction("referred")}
                    className="py-3.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-sm disabled:opacity-50"
                  >
                    🚑 Refer to Major Hospital
                  </button>
                </div>

                {doctorStatusMsg && (
                  <div className="mt-4 p-3 rounded-xl bg-slate-950 border border-slate-700 text-sm">
                    {doctorStatusMsg}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ================= TAB 4: HOSPITAL ALERT DASHBOARD ================= */}
        {activeTab === "dashboard" && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h2 className="text-2xl font-bold">Hospital Alert Dashboard</h2>
                <p className="text-xs text-slate-400">
                  Polling <code className="text-slate-300">GET /crashes</code> every 3s
                  {lastSynced ? ` · Last synced: ${lastSynced}` : ""}
                </p>
              </div>
              <div className="flex gap-2">
                {["all", "pending", "accepted", "referred"].map((st) => (
                  <button
                    key={st}
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase border ${
                      statusFilter === st
                        ? "bg-red-600 border-red-400 text-white"
                        : "bg-slate-900 border-slate-700 text-slate-300"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {/* Summary KPI Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <p className="text-xs uppercase text-slate-400 font-bold">Total Crashes</p>
                <p className="text-3xl font-black mt-1">{crashes.length}</p>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <p className="text-xs uppercase text-slate-400 font-bold">Total Victims</p>
                <p className="text-3xl font-black mt-1 text-red-400">{totalVictims}</p>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <p className="text-xs uppercase text-slate-400 font-bold">Pending</p>
                <p className="text-3xl font-black mt-1 text-yellow-400">
                  {countByStatus("pending")}
                </p>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <p className="text-xs uppercase text-slate-400 font-bold">
                  Accepted / Referred
                </p>
                <p className="text-3xl font-black mt-1 text-emerald-400">
                  {countByStatus("accepted") + countByStatus("referred")}
                </p>
              </div>
            </div>

            {/* Live Contract Table */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 uppercase">
                  <tr>
                    <th className="p-3">crash_id</th>
                    <th className="p-3">victim_count</th>
                    <th className="p-3">injury_severity</th>
                    <th className="p-3">vehicle_type</th>
                    <th className="p-3">hospital_status</th>
                    <th className="p-3">referral_hospital_id</th>
                    <th className="p-3">latitude, longitude</th>
                    <th className="p-3">contact_number</th>
                    <th className="p-3">photo_url</th>
                    <th className="p-3">timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCrashes.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="p-6 text-center text-slate-500">
                        Koi crash alerts nahi mile.
                      </td>
                    </tr>
                  ) : (
                    filteredCrashes.map((row) => {
                      const injury = INJURY_META[row.injury_severity];
                      const vehicle = VEHICLE_META[row.vehicle_type];
                      return (
                        <tr
                          key={row.crash_id}
                          onClick={() => setActiveCrashId(row.crash_id)}
                          className="border-b border-slate-800 hover:bg-slate-800/50 cursor-pointer"
                        >
                          <td className="p-3 font-mono font-bold text-white">
                            {row.crash_id}
                          </td>
                          <td className="p-3 font-bold text-center">
                            {row.victim_count ?? "-"}
                          </td>
                          <td className="p-3">
                            {injury ? (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${injury.badge}`}
                              >
                                {injury.icon} {injury.label}
                              </span>
                            ) : (
                              <span className="text-slate-500">null</span>
                            )}
                          </td>
                          <td className="p-3">
                            {vehicle ? `${vehicle.icon} ${row.vehicle_type}` : "-"}
                          </td>
                          <td className="p-3">
                            <span
                              className={`px-2 py-0.5 rounded-full uppercase font-bold border ${
                                STATUS_BADGE[row.hospital_status] ||
                                "bg-slate-800 text-slate-300 border-slate-600"
                              }`}
                            >
                              {row.hospital_status}
                            </span>
                          </td>
                          <td className="p-3 font-mono">
                            {row.referral_hospital_id || "-"}
                          </td>
                          <td className="p-3 font-mono">
                            <a
                              href={`https://maps.google.com/?q=${row.latitude},${row.longitude}`}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="text-blue-400 hover:underline"
                            >
                              {Number(row.latitude).toFixed(4)},{" "}
                              {Number(row.longitude).toFixed(4)}
                            </a>
                          </td>
                          <td className="p-3 font-mono">{row.contact_number}</td>
                          <td className="p-3">
                            {row.photo_url ? (
                              <a
                                href={row.photo_url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="text-emerald-400 hover:underline"
                              >
                                View ↗
                              </a>
                            ) : (
                              <span className="text-slate-500">-</span>
                            )}
                          </td>
                          <td className="p-3 text-slate-400 whitespace-nowrap">
                            {new Date(row.timestamp).toLocaleString()}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}