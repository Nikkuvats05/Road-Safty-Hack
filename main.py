import asyncio
import math
import os
from contextlib import asynccontextmanager
from typing import Literal, Optional

import aiosqlite
import httpx
from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

DB_PATH = os.getenv("DB_PATH", "crashes.db")
OSRM_BASE_URL = os.getenv("OSRM_BASE_URL", "https://router.project-osrm.org")
GOOGLE_MAPS_API_KEY = os.getenv("GOOGLE_MAPS_API_KEY", "")
TWILIO_ACCOUNT_SID = os.getenv("TWILIO_ACCOUNT_SID", "")
TWILIO_AUTH_TOKEN = os.getenv("TWILIO_AUTH_TOKEN", "")
TWILIO_FROM_NUMBER = os.getenv("TWILIO_FROM_NUMBER", "")

# Lock taaki 50+ simultaneous crashes par SQLite lock error na aaye
db_write_lock = asyncio.Lock()

AMBULANCE_STATIONS = [
    {
        "dispatch_station_id": "AMB_CTRL_01",
        "name": "Central 108 Control Room",
        "latitude": 28.6139,
        "longitude": 77.2090,
        "phone": "+911080000001",
    },
    {
        "dispatch_station_id": "AMB_CTRL_02",
        "name": "Highway Trauma Unit North",
        "latitude": 28.7041,
        "longitude": 77.1025,
        "phone": "+911080000002",
    },
]

# --- Exact Master_API_Contract Types ---
InjurySeverity = Literal["bleeding", "unconscious", "trapped", "minor"]
VehicleType = Literal["two_wheeler", "car", "truck", "pedestrian"]
HospitalStatus = Literal["pending", "accepted", "referred"]


class CrashAlertPayload(BaseModel):
    crash_id: str = Field(..., examples=["CRASH_001"])
    latitude: float = Field(..., examples=[28.6304])
    longitude: float = Field(..., examples=[77.2177])
    timestamp: str = Field(..., examples=["2026-12-18T10:30:00Z"])
    victim_count: Optional[int] = Field(default=1, ge=1)
    injury_severity: Optional[InjurySeverity] = None
    vehicle_type: Optional[VehicleType] = None
    photo_url: Optional[str] = None
    hospital_status: HospitalStatus = "pending"
    referral_hospital_id: Optional[str] = None
    contact_number: str = Field(..., examples=["+919876543210"])


class TriageUpdatePayload(BaseModel):
    crash_id: Optional[str] = None
    victim_count: int = Field(..., ge=1)
    injury_severity: InjurySeverity
    vehicle_type: VehicleType
    photo_url: Optional[str] = None


class HospitalStatusUpdatePayload(BaseModel):
    crash_id: Optional[str] = None
    hospital_status: HospitalStatus
    referral_hospital_id: Optional[str] = None


async def init_db():
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("PRAGMA journal_mode=WAL;")
        await db.execute("PRAGMA busy_timeout=15000;")
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS crashes (
                crash_id TEXT PRIMARY KEY,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                timestamp TEXT NOT NULL,
                victim_count INTEGER,
                injury_severity TEXT,
                vehicle_type TEXT,
                photo_url TEXT,
                hospital_status TEXT NOT NULL,
                referral_hospital_id TEXT,
                contact_number TEXT NOT NULL
            )
            """
        )
        await db.commit()


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    yield


app = FastAPI(title="Road Safety Hackathon 2027 - Backend API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lon / 2) ** 2
    )
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def find_nearest_station(latitude: float, longitude: float) -> dict:
    return min(
        AMBULANCE_STATIONS,
        key=lambda s: haversine_km(latitude, longitude, s["latitude"], s["longitude"]),
    )


async def send_ambulance_sms(station: dict, payload: CrashAlertPayload, route_info: dict):
    eta_mins = round((route_info.get("route_duration_seconds") or 0) / 60, 1)
    sms_body = (
        f"EMERGENCY CRASH ALERT [{payload.crash_id}]\n"
        f"Location: https://maps.google.com/?q={payload.latitude},{payload.longitude}\n"
        f"Contact: {payload.contact_number} | Victims: {payload.victim_count}\n"
        f"Severity: {payload.injury_severity or 'unknown'} | ETA: {eta_mins} min"
    )

    if TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER:
        url = f"https://api.twilio.com/2010-04-01/Accounts/{TWILIO_ACCOUNT_SID}/Messages.json"
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.post(
                    url,
                    auth=(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN),
                    data={
                        "From": TWILIO_FROM_NUMBER,
                        "To": station["phone"],
                        "Body": sms_body,
                    },
                )
                print(f"[SMS SENT] {station['dispatch_station_id']} -> HTTP {resp.status_code}")
        except Exception as exc:
            print(f"[SMS ERROR] {exc}")
    else:
        print(f"[MOCK SMS -> {station['name']} ({station['phone']})]\n{sms_body}")


async def calculate_fastest_route(
    origin_lat: float, origin_lon: float, dest_lat: float, dest_lon: float
) -> dict:
    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            if GOOGLE_MAPS_API_KEY:
                resp = await client.get(
                    "https://maps.googleapis.com/maps/api/directions/json",
                    params={
                        "origin": f"{origin_lat},{origin_lon}",
                        "destination": f"{dest_lat},{dest_lon}",
                        "departure_time": "now",
                        "key": GOOGLE_MAPS_API_KEY,
                    },
                )
                data = resp.json()
                if data.get("routes"):
                    route = data["routes"][0]
                    leg = route["legs"][0]
                    duration = leg.get("duration_in_traffic", leg["duration"])["value"]
                    return {
                        "provider": "google_maps",
                        "route_distance_meters": float(leg["distance"]["value"]),
                        "route_duration_seconds": float(duration),
                        "route_polyline": route["overview_polyline"]["points"],
                    }

            osrm_url = (
                f"{OSRM_BASE_URL}/route/v1/driving/"
                f"{origin_lon},{origin_lat};{dest_lon},{dest_lat}"
            )
            resp = await client.get(osrm_url, params={"overview": "simplified"})
            data = resp.json()
            if data.get("code") == "Ok" and data.get("routes"):
                route = data["routes"][0]
                return {
                    "provider": "osrm",
                    "route_distance_meters": float(route["distance"]),
                    "route_duration_seconds": float(route["duration"]),
                    "route_polyline": route["geometry"],
                }
    except Exception as exc:
        print(f"[ROUTING FALLBACK] {exc}")

    straight_km = haversine_km(origin_lat, origin_lon, dest_lat, dest_lon)
    return {
        "provider": "fallback_estimate",
        "route_distance_meters": round(straight_km * 1000, 1),
        "route_duration_seconds": round((straight_km / 40.0) * 3600, 1),
        "route_polyline": "",
    }


def row_to_contract_dict(row: aiosqlite.Row) -> dict:
    return {
        "crash_id": row["crash_id"],
        "latitude": row["latitude"],
        "longitude": row["longitude"],
        "timestamp": row["timestamp"],
        "victim_count": row["victim_count"],
        "injury_severity": row["injury_severity"],
        "vehicle_type": row["vehicle_type"],
        "photo_url": row["photo_url"],
        "hospital_status": row["hospital_status"],
        "referral_hospital_id": row["referral_hospital_id"],
        "contact_number": row["contact_number"],
    }


@app.get("/")
async def health_check():
    return {
        "status": "online",
        "message": "Road Safety Hackathon 2027 Backend is running!",
        "docs_url": "/docs",
    }


@app.post("/crash/alert", status_code=201)
async def receive_crash_alert(
    payload: CrashAlertPayload, background_tasks: BackgroundTasks
):
    async with db_write_lock:
        async with aiosqlite.connect(DB_PATH) as db:
            await db.execute("PRAGMA busy_timeout=15000;")
            await db.execute(
                """
                INSERT OR REPLACE INTO crashes (
                    crash_id, latitude, longitude, timestamp, victim_count,
                    injury_severity, vehicle_type, photo_url, hospital_status,
                    referral_hospital_id, contact_number
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.crash_id,
                    payload.latitude,
                    payload.longitude,
                    payload.timestamp,
                    payload.victim_count,
                    payload.injury_severity,
                    payload.vehicle_type,
                    payload.photo_url,
                    payload.hospital_status,
                    payload.referral_hospital_id,
                    payload.contact_number,
                ),
            )
            await db.commit()

    nearest_station = find_nearest_station(payload.latitude, payload.longitude)
    route_info = await calculate_fastest_route(
        nearest_station["latitude"],
        nearest_station["longitude"],
        payload.latitude,
        payload.longitude,
    )
    background_tasks.add_task(send_ambulance_sms, nearest_station, payload, route_info)

    return {
        "crash": payload.model_dump(),
        "dispatch": {
            "dispatch_station_id": nearest_station["dispatch_station_id"],
            "alert_dispatched": True,
            **route_info,
        },
    }


@app.get("/crashes")
async def list_crashes():
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cursor = await db.execute("SELECT * FROM crashes ORDER BY timestamp DESC")
        rows = await cursor.fetchall()
        return [row_to_contract_dict(r) for r in rows]


@app.get("/crash/{crash_id}")
async def get_crash(crash_id: str):
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cursor = await db.execute("SELECT * FROM crashes WHERE crash_id = ?", (crash_id,))
        row = await cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="crash_id not found")
        return row_to_contract_dict(row)


@app.patch("/crash/{crash_id}/triage")
async def update_triage(crash_id: str, update: TriageUpdatePayload):
    async with db_write_lock:
        async with aiosqlite.connect(DB_PATH) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                """
                UPDATE crashes
                SET victim_count = ?, injury_severity = ?, vehicle_type = ?,
                    photo_url = COALESCE(?, photo_url)
                WHERE crash_id = ?
                """,
                (
                    update.victim_count,
                    update.injury_severity,
                    update.vehicle_type,
                    update.photo_url,
                    crash_id,
                ),
            )
            await db.commit()
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="crash_id not found")
            row = await (
                await db.execute("SELECT * FROM crashes WHERE crash_id = ?", (crash_id,))
            ).fetchone()
            return row_to_contract_dict(row)


@app.patch("/crash/{crash_id}/status")
async def update_hospital_status(crash_id: str, update: HospitalStatusUpdatePayload):
    async with db_write_lock:
        async with aiosqlite.connect(DB_PATH) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                """
                UPDATE crashes
                SET hospital_status = ?, referral_hospital_id = ?
                WHERE crash_id = ?
                """,
                (update.hospital_status, update.referral_hospital_id, crash_id),
            )
            await db.commit()
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="crash_id not found")
            row = await (
                await db.execute("SELECT * FROM crashes WHERE crash_id = ?", (crash_id,))
            ).fetchone()
            return row_to_contract_dict(row)