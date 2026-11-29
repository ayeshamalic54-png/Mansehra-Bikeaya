import os
import threading
from datetime import datetime, timedelta, timezone
from typing import Optional

import httpx
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models import Booking, SystemSetting

PKT_TZ = timezone(timedelta(hours=5))

SERVICE_LABELS = {
    "bike_ride": "Bike Ride",
    "car_ride": "AC Car Ride",
    "parcel": "Express Parcel",
    "errand": "Bazaar Errand",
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
        title = "SafarGo Discord Test Alert — Connected!"
        color = 0x009E4D
        status_note = "Admin Discord booking notifications are active and working."
    elif is_wait_escalation:
        title = f"URGENT: Customer Waiting for Rider (60s+) · {snapshot['booking_code']}"
        color = 0xE11D48
        status_note = "Customer ne booking ki hai aur abhi tak koi Captain assign nahi hua!"
    else:
        title = f"New SafarGo Booking (Waiting for Rider) · {snapshot['booking_code']}"
        color = 0xF59E0B if not nearest else 0x009E4D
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
    now_pkt = datetime.now(PKT_TZ).strftime("%Y-%m-%d %I:%M:%S %p PKT")

    fields = [
        {"name": "Service", "value": service_label, "inline": True},
        {"name": "Offer Fare", "value": f"Rs. {snapshot.get('final_fare', 0)}", "inline": True},
        {"name": "Distance", "value": f"{snapshot.get('distance_km', 0)} km", "inline": True},
        {
            "name": "Customer",
            "value": f"**{snapshot.get('customer_name') or 'Customer'}** ({snapshot.get('customer_phone') or '—'})\n{cust_badge}",
            "inline": False,
        },
        {
            "name": "Route",
            "value": f"**Pickup:** {snapshot.get('pickup_zone', '')} — {snapshot.get('pickup_address', '')}\n**Drop:** {snapshot.get('drop_zone', '')} — {snapshot.get('drop_address', '')}",
            "inline": False,
        },
        {"name": "Nearby Online Captains", "value": nearest_txt, "inline": False},
    ]
    if snapshot.get("customer_notes"):
        fields.append({"name": "Customer Note", "value": str(snapshot["customer_notes"])[:200], "inline": False})

    return {
        "username": "SafarGo Admin Dispatch",
        "content": (
            f"@here **SafarGo Alert:** `{snapshot.get('booking_code', 'TEST')}` — {status_note}"
            if is_wait_escalation
            else f"**SafarGo Booking Alert:** `{snapshot.get('booking_code', 'TEST')}` — {status_note}"
        ),
        "embeds": [
            {
                "title": title,
                "description": status_note,
                "color": color,
                "fields": fields,
                "footer": {"text": f"SafarGo Mansehra Admin • {now_pkt}"},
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
