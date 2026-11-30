import os
import threading
from datetime import datetime, timedelta, timezone
from typing import Optional

import httpx
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models import Booking, RiderProfile, SystemSetting, User

PKT_TZ = timezone(timedelta(hours=5))
SAFARGO_PUBLIC_URL = "https://safargoride.onrender.com"
SAFARGO_ICON_URL = f"{SAFARGO_PUBLIC_URL}/icon-192.png"

SERVICE_LABELS = {
    "bike_ride": "🏍️ Bike Ride",
    "car_ride": "🚗 AC Car Ride",
    "parcel": "📦 Express Parcel",
    "errand": "🛒 Bazaar Errand",
}


def _get_setting(db: Session, key: str, default: str = "") -> str:
    row = db.query(SystemSetting).filter(SystemSetting.key == key).first()
    return row.value if row and row.value is not None else default


def resolve_discord_config(db: Session) -> dict:
    """Resolve Admin-only Discord webhook URL and enabled flag from DB or environment."""
    webhook_url = (
        _get_setting(db, "admin_discord_webhook_url", "").strip()
        or os.getenv("DISCORD_WEBHOOK_URL", "").strip()
    )
    enabled_raw = _get_setting(db, "admin_discord_enabled", "true").strip().lower()
    enabled = enabled_raw not in ("0", "false", "no", "off") and bool(webhook_url)
    return {
        "webhook_url": webhook_url,
        "configured": bool(webhook_url),
        "enabled": enabled,
    }


def build_discord_booking_payload(
    snapshot: dict,
    event_kind: str = "new_booking",
) -> dict:
    """Build formatted Discord webhook embed payload for SafarGo Admin."""
    is_wait_escalation = event_kind == "waiting_for_rider"
    is_test = event_kind == "test"
    nearest = snapshot.get("nearest_captains") or []

    if is_test:
        title = "✅ SafarGo Discord Test Alert — Connected!"
        color = 0x10B981
        status_note = "Admin Discord booking & signup notifications are active and working."
    elif is_wait_escalation:
        title = f"🚨 URGENT: Customer Waiting for Rider (60s+) · {snapshot['booking_code']}"
        color = 0xF43F5E
        status_note = "Customer ne booking ki hai aur abhi tak koi Captain assign nahi hua!"
    else:
        title = f"🚕 New SafarGo Booking (Waiting for Rider) · {snapshot['booking_code']}"
        color = 0xF59E0B if not nearest else 0x10B981
        status_note = "Customer ne ride book ki hai aur Captain ka wait kar raha hai."

    hist = snapshot.get("customer_history") or {}
    if hist.get("is_repeat_customer"):
        prev_cnt = int(hist.get("previous_bookings_count") or 0)
        rating_txt = f" | Avg ★ {hist['avg_rating']}/5" if hist.get("avg_rating") is not None else ""
        cust_badge = f"Repeat Customer ({prev_cnt} prior rides{rating_txt})"
    else:
        cust_badge = "New Customer (1st Booking)"

    if nearest:
        nearest_txt = "\n".join(
            f"• **{c['full_name']}** ({c['bike_plate']}) — {c['distance_km']} km ({c['zone_name']})"
            for c in nearest[:3]
        )
    else:
        nearest_txt = "No verified online Captain nearby — Admin attention recommended!"

    service_label = SERVICE_LABELS.get(snapshot.get("service_type", ""), snapshot.get("service_type", "Ride"))
    now_utc = datetime.now(timezone.utc)
    now_pkt = now_utc.astimezone(PKT_TZ).strftime("%Y-%m-%d %I:%M:%S %p PKT")

    fields = [
        {"name": "🚘 Service", "value": f"`{service_label}`", "inline": True},
        {"name": "💵 Offer Fare", "value": f"**Rs. {snapshot.get('final_fare', 0)}**", "inline": True},
        {"name": "📏 Distance", "value": f"`{snapshot.get('distance_km', 0)} km`", "inline": True},
        {
            "name": "🙋 Customer",
            "value": f"**{snapshot.get('customer_name') or 'Customer'}** (`{snapshot.get('customer_phone') or '—'}`)\n{cust_badge}",
            "inline": False,
        },
        {
            "name": "📍 Route",
            "value": f"**Pickup:** {snapshot.get('pickup_zone', '')} — {snapshot.get('pickup_address', '')}\n**Drop:** {snapshot.get('drop_zone', '')} — {snapshot.get('drop_address', '')}",
            "inline": False,
        },
        {"name": "🛰️ Nearby Online Captains", "value": nearest_txt, "inline": False},
    ]
    if snapshot.get("customer_notes"):
        fields.append({"name": "📝 Customer Note", "value": str(snapshot["customer_notes"])[:200], "inline": False})

    return {
        "username": "SafarGo Admin Dispatch",
        "avatar_url": SAFARGO_ICON_URL,
        "content": (
            f"@here 🚨 **SafarGo Alert:** `{snapshot.get('booking_code', 'TEST')}` — {status_note}"
            if is_wait_escalation
            else f"🛎️ **SafarGo Booking Alert:** `{snapshot.get('booking_code', 'TEST')}` — {status_note}"
        ),
        "embeds": [
            {
                "author": {
                    "name": "SafarGo Mansehra • Live Dispatch Center",
                    "url": SAFARGO_PUBLIC_URL,
                    "icon_url": SAFARGO_ICON_URL,
                },
                "title": title,
                "url": SAFARGO_PUBLIC_URL,
                "description": status_note,
                "color": color,
                "thumbnail": {"url": SAFARGO_ICON_URL},
                "fields": fields,
                "timestamp": now_utc.isoformat(),
                "footer": {"text": f"SafarGo Mansehra Admin • {now_pkt}", "icon_url": SAFARGO_ICON_URL},
            }
        ],
    }


def post_discord_webhook(webhook_url: str, payload: dict) -> tuple[bool, Optional[str]]:
    """POST JSON payload to Discord webhook synchronously; return (ok, error_detail)."""
    if not webhook_url:
        return False, "Discord webhook URL is not configured"
    try:
        resp = httpx.post(webhook_url, json=payload, timeout=10.0)
        if 200 <= resp.status_code < 300:
            return True, None
        return False, f"Discord HTTP {resp.status_code}: {resp.text[:160]}"
    except Exception as exc:
        return False, str(exc)[:180]


def _snapshot_booking(booking: Booking, nearest_captains: list[dict], customer_history: Optional[dict]) -> dict:
    return {
        "id": booking.id,
        "booking_code": booking.booking_code,
        "service_type": booking.service_type,
        "pickup_zone": booking.pickup_zone,
        "pickup_address": booking.pickup_address,
        "drop_zone": booking.drop_zone,
        "drop_address": booking.drop_address,
        "distance_km": round(float(booking.distance_km or 0.0), 2),
        "final_fare": round(float(booking.final_fare or 0.0), 2),
        "payment_method": booking.payment_method,
        "customer_notes": booking.customer_notes,
        "customer_name": booking.customer.full_name if booking.customer else "Customer",
        "customer_phone": booking.customer.phone if booking.customer else "",
        "nearest_captains": nearest_captains or [],
        "customer_history": customer_history,
    }


def _waiting_escalation_worker(booking_id: int, webhook_url: str, snapshot: dict) -> None:
    """After wait threshold, re-check DB and alert Admin on Discord if booking still has no Captain."""
    db = SessionLocal()
    try:
        row = db.query(Booking).filter(Booking.id == booking_id).first()
        if not row or row.status != "pending" or row.rider_id is not None:
            return
        payload = build_discord_booking_payload(snapshot, event_kind="waiting_for_rider")
        post_discord_webhook(webhook_url, payload)
    except Exception:
        pass
    finally:
        db.close()


def schedule_admin_discord_booking_alerts(
    db: Session,
    booking: Booking,
    nearest_captains: list[dict],
    customer_history: Optional[dict] = None,
    wait_reminder_seconds: float = 60.0,
) -> bool:
    """Fire immediate Admin-only Discord alert on new pending booking + 60s waiting-for-rider check."""
    cfg = resolve_discord_config(db)
    if not cfg["enabled"]:
        return False

    snapshot = _snapshot_booking(booking, nearest_captains, customer_history)
    payload = build_discord_booking_payload(snapshot, event_kind="new_booking")

    # Never hit real external Discord HTTP endpoints during automated pytest runs
    if os.getenv("PYTEST_CURRENT_TEST"):
        return True

    t_now = threading.Thread(
        target=post_discord_webhook,
        args=(cfg["webhook_url"], payload),
        daemon=True,
    )
    t_now.start()

    if wait_reminder_seconds > 0 and booking.status == "pending" and booking.rider_id is None:
        timer = threading.Timer(
            wait_reminder_seconds,
            _waiting_escalation_worker,
            args=(booking.id, cfg["webhook_url"], snapshot),
        )
        timer.daemon = True
        timer.start()
    return True


def build_discord_signup_payload(snapshot: dict) -> dict:
    """Build a vibrant, colorful multi-field Discord embed for new Customer / Bike / AC Car Captain signups."""
    role = (snapshot.get("role") or "customer").lower()
    vehicle_type = (snapshot.get("vehicle_type") or "bike").lower()
    is_rider = role == "rider"
    is_car = is_rider and vehicle_type == "car"

    if is_car:
        color = 0x0EA5E9  # Electric Sky Cyan/Blue
        title = f"🚗 NEW AC CAR CAPTAIN JOINED! · {snapshot.get('full_name') or 'Captain'}"
        role_badge = "🚗 AC Car Captain"
        banner_note = "Naya AC Car Captain SafarGo fleet mein shamil hua hai — Admin verification check karein."
    elif is_rider:
        color = 0x10B981  # Vivid Emerald Green
        title = f"🏍️ NEW BIKE CAPTAIN JOINED! · {snapshot.get('full_name') or 'Captain'}"
        role_badge = "🏍️ Motorbike Captain"
        banner_note = "Naya Bike Captain SafarGo fleet mein shamil hua hai — Admin verification check karein."
    else:
        color = 0x8B5CF6  # Vibrant Royal Violet
        title = f"🌟 NEW CUSTOMER JOINED SAFARGO! · {snapshot.get('full_name') or 'Customer'}"
        role_badge = "🛍️ Passenger Customer"
        banner_note = "Naya SafarGo Customer account ban gaya hai — booking ke liye ready!"

    source_txt = "🛡️ Added via Admin Panel" if snapshot.get("added_by_admin") else "📱 Online App / Web Signup"
    now_utc = datetime.now(timezone.utc)
    now_pkt = now_utc.astimezone(PKT_TZ).strftime("%Y-%m-%d %I:%M:%S %p PKT")

    fields = [
        {"name": "🏷️ Category", "value": f"**{role_badge}**", "inline": True},
        {"name": "👤 Full Name", "value": f"**{snapshot.get('full_name') or 'SafarGo User'}**", "inline": True},
        {"name": "📞 Mobile #", "value": f"`{snapshot.get('phone') or '—'}`", "inline": True},
    ]
    if snapshot.get("email"):
        fields.append({"name": "📧 Email", "value": f"`{snapshot['email']}`", "inline": True})

    if is_rider:
        model_str = snapshot.get("bike_model") or ("AC Car" if is_car else "Motorbike")
        plate_str = snapshot.get("bike_plate") or "—"
        docs_count = int(snapshot.get("docs_count") or 0)
        is_verified = bool(snapshot.get("is_verified"))
        ver_status = (
            "🟢 Verified & Approved ✓"
            if is_verified
            else (f"🟡 Docs Ready ({docs_count}/4) — Pending Verify" if docs_count >= 4 else f"🟠 {docs_count}/4 Docs Uploaded — Needs Review")
        )
        fields.extend(
            [
                {"name": "🚘 Vehicle & Plate", "value": f"**{model_str}** (`{plate_str}`)", "inline": True},
                {"name": "📍 Primary Hub / Zone", "value": snapshot.get("zone_name") or "Mansehra", "inline": True},
                {"name": "🪪 CNIC / License", "value": f"{snapshot.get('cnic_number') or '—'} · {snapshot.get('license_no') or '—'}", "inline": True},
                {"name": "📋 Verification Status", "value": ver_status, "inline": False},
            ]
        )

    if snapshot.get("referral_code_used"):
        fields.append({"name": "🎁 Invited Via Code", "value": f"`{snapshot['referral_code_used']}`", "inline": True})
    if snapshot.get("own_referral_code"):
        fields.append({"name": "🔗 User Referral Code", "value": f"`{snapshot['own_referral_code']}`", "inline": True})
    fields.append({"name": "🌐 Source", "value": source_txt, "inline": True})

    return {
        "username": "SafarGo Live Signups",
        "avatar_url": SAFARGO_ICON_URL,
        "content": f"✨ **{role_badge} Alert:** **{snapshot.get('full_name') or 'User'}** (`{snapshot.get('phone') or ''}`) just joined SafarGo!",
        "embeds": [
            {
                "author": {
                    "name": "SafarGo Mansehra • New Account Radar",
                    "url": SAFARGO_PUBLIC_URL,
                    "icon_url": SAFARGO_ICON_URL,
                },
                "title": title,
                "url": SAFARGO_PUBLIC_URL,
                "description": banner_note,
                "color": color,
                "thumbnail": {"url": SAFARGO_ICON_URL},
                "fields": fields,
                "timestamp": now_utc.isoformat(),
                "footer": {"text": f"SafarGo Admin Notification • {now_pkt}", "icon_url": SAFARGO_ICON_URL},
            }
        ],
    }


def _snapshot_user_signup(
    user: User,
    rider_profile: Optional[RiderProfile] = None,
    added_by_admin: bool = False,
    referral_code_used: Optional[str] = None,
) -> dict:
    rp = rider_profile or getattr(user, "rider_profile", None)
    docs_count = 0
    if rp:
        docs_count = sum(
            1
            for attr in ("rider_photo", "vehicle_photo", "cnic_front_photo", "cnic_back_photo")
            if (getattr(rp, attr, None) or "").strip()
        )
    return {
        "id": user.id,
        "full_name": user.full_name,
        "phone": user.phone,
        "email": user.email,
        "role": user.role,
        "vehicle_type": getattr(rp, "vehicle_type", None) if rp else None,
        "bike_model": getattr(rp, "bike_model", None) if rp else None,
        "bike_plate": getattr(rp, "bike_plate", None) if rp else None,
        "cnic_number": getattr(rp, "cnic_number", None) if rp else None,
        "license_no": getattr(rp, "license_no", None) if rp else None,
        "zone_name": getattr(rp, "zone_name", None) if rp else None,
        "is_verified": bool(getattr(rp, "is_verified", False)) if rp else False,
        "docs_count": docs_count,
        "own_referral_code": getattr(user, "referral_code", None),
        "referral_code_used": referral_code_used,
        "added_by_admin": added_by_admin,
    }


def notify_admin_discord_new_signup(
    db: Session,
    user: User,
    rider_profile: Optional[RiderProfile] = None,
    added_by_admin: bool = False,
    referral_code_used: Optional[str] = None,
) -> bool:
    """Fire an async colorful Discord embed to Admin when a Customer, Bike Captain, or AC Car Captain joins."""
    cfg = resolve_discord_config(db)
    if not cfg["enabled"]:
        return False

    snapshot = _snapshot_user_signup(
        user,
        rider_profile=rider_profile,
        added_by_admin=added_by_admin,
        referral_code_used=referral_code_used,
    )
    payload = build_discord_signup_payload(snapshot)

    if os.getenv("PYTEST_CURRENT_TEST"):
        return True

    t_now = threading.Thread(
        target=post_discord_webhook,
        args=(cfg["webhook_url"], payload),
        daemon=True,
    )
    t_now.start()
    return True
