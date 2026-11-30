from datetime import datetime, time, timedelta, timezone
from typing import Optional
from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import case, func
from sqlalchemy.orm import Session, defer, joinedload
from app.auth import hash_password, require_roles
from app.database import get_db
from app.models import (
    AdminExpense,
    AppRelease,
    Booking,
    DatabaseBackup,
    EmergencySosAlert,
    LedgerEntry,
    MansehraZone,
    PricingRule,
    PromoCode,
    ReferralRecord,
    RideOffer,
    RiderProfile,
    RiderSettlementRequest,
    RiderTopupRequest,
    SupportTicket,
    SystemSetting,
    User,
)
from app.routers.bookings_router import (
    booking_query_with_relations,
    build_customer_history_map,
    generate_booking_code,
    process_booking_cancellation,
    serialize_booking,
)
from app.routers.sos_router import serialize_sos_alert
from app.schemas import (
    AdminBookingUpdate,
    AdminCreateRider,
    AdminCustomerCreate,
    AdminCustomerUpdate,
    AdminManualBookingCreate,
    AdminPasswordReset,
    AdminSelfUpdate,
    BookingAssignRider,
    BookingStatusUpdate,
    PricingRuleUpdate,
    PromoCreate,
    PromoUpdate,
    ReleaseCreate,
    ReleaseUpdate,
    RiderConfigUpdate,
    SupportTicketReply,
    SystemSettingUpdate,
    ZoneCreate,
    ZoneUpdate,
)
from app.services.finance import (
    apply_wait_charge_to_booking,
    can_captain_work,
    complete_booking_and_post_ledger,
    compute_commission,
    estimate_booking_fare,
    find_nearest_captains_for_booking,
    recalculate_rider_ledger_balances,
    utcnow,
)
from app.services.backup import (
    BACKUP_DIR,
    BACKUP_HOUR_PKT,
    create_full_database_backup,
    get_backup_gz_bytes,
    parse_backup_bytes,
    pkt_now,
    resolve_backup_email_config,
    restore_database_from_payload,
    retry_send_backup_email,
    serialize_backup_summary,
)
from app.services.discord_notify import (
    build_discord_booking_payload,
    notify_admin_discord_new_signup,
    post_discord_webhook,
    resolve_discord_config,
    schedule_admin_discord_booking_alerts,
)
from app.services.media import clean_image_data_uri, get_missing_captain_docs, has_complete_captain_docs

router = APIRouter(prefix="/api/admin", tags=["Admin Command Center"])


def _as_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _serialize_recent_trip(b: Booking) -> dict:
    return {
        "id": b.id,
        "booking_code": b.booking_code,
        "service_type": b.service_type,
        "pickup_zone": b.pickup_zone,
        "drop_zone": b.drop_zone,
        "distance_km": b.distance_km,
        "final_fare": b.final_fare,
        "rider_earning": b.rider_earning,
        "commission_amount": b.commission_amount,
        "status": b.status,
        "created_at": b.created_at,
    }


def _rider_doc_flags(rp: Optional[RiderProfile]) -> tuple[bool, bool, bool, bool]:
    if not rp:
        return (False, False, False, False)
    return (
        bool((getattr(rp, "rider_photo", None) or "").strip()),
        bool((getattr(rp, "vehicle_photo", None) or "").strip()),
        bool((getattr(rp, "cnic_front_photo", None) or "").strip()),
        bool((getattr(rp, "cnic_back_photo", None) or "").strip()),
    )


@router.get("/overview")
def admin_overview(
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    now_pkt = pkt_now()
    today_pkt = now_pkt.date()
    today_start = datetime.combine(today_pkt, time.min, tzinfo=now_pkt.tzinfo).astimezone(timezone.utc)

    booking_stats = (
        db.query(
            Booking.status,
            Booking.distance_km,
            Booking.final_fare,
            Booking.commission_amount,
            Booking.created_at,
            Booking.completed_at,
        )
        .all()
    )
    today_bookings = [b for b in booking_stats if _as_utc(b.created_at) >= today_start]
    completed_all = [b for b in booking_stats if b.status == "completed"]
    completed_today = [
        b for b in completed_all if _as_utc(b.completed_at or b.created_at) >= today_start
    ]

    pending_count = sum(1 for b in booking_stats if b.status == "pending")
    active_count = sum(1 for b in booking_stats if b.status in ("assigned", "arrived", "in_progress"))

    riders = (
        db.query(RiderProfile)
        .options(
            joinedload(RiderProfile.user),
            defer(RiderProfile.rider_photo),
            defer(RiderProfile.vehicle_photo),
            defer(RiderProfile.cnic_front_photo),
            defer(RiderProfile.cnic_back_photo),
        )
        .all()
    )
    online_riders = sum(1 for r in riders if r.is_online and r.is_verified)
    pending_verification = sum(1 for r in riders if not r.is_verified)

    receivable_from_riders = round(sum(max(r.balance_due_to_admin, 0.0) for r in riders), 2)
    payable_to_riders = round(sum(abs(min(r.balance_due_to_admin, 0.0)) for r in riders), 2)
    over_limit_riders = [
        {
            "rider_id": r.user_id,
            "full_name": r.user.full_name if r.user else "",
            "bike_plate": r.bike_plate,
            "balance_due": r.balance_due_to_admin,
            "credit_limit": r.credit_limit,
        }
        for r in riders
        if r.balance_due_to_admin > r.credit_limit
    ]

    total_exp_raw, today_exp_raw = db.query(
        func.coalesce(func.sum(AdminExpense.amount), 0.0),
        func.coalesce(
            func.sum(case((AdminExpense.expense_date == today_pkt, AdminExpense.amount), else_=0.0)),
            0.0,
        ),
    ).one()
    total_expenses = round(float(total_exp_raw or 0.0), 2)
    today_expenses = round(float(today_exp_raw or 0.0), 2)
    total_commission = round(sum(b.commission_amount for b in completed_all), 2)

    topup_rows = (
        db.query(
            RiderTopupRequest.status,
            RiderTopupRequest.amount,
            RiderTopupRequest.created_at,
            RiderTopupRequest.reviewed_at,
        )
        .filter(RiderTopupRequest.status.in_(["approved", "pending"]))
        .all()
    )
    approved_topups = [t for t in topup_rows if t.status == "approved"]
    pending_topup_count = sum(1 for t in topup_rows if t.status == "pending")
    all_time_topups = round(sum(t.amount for t in approved_topups), 2)
    today_topups = round(
        sum(
            t.amount
            for t in approved_topups
            if _as_utc(t.reviewed_at or t.created_at) >= today_start
        ),
        2,
    )
    total_gross = round(sum(b.final_fare for b in completed_all), 2)
    today_gross = round(sum(b.final_fare for b in completed_today), 2)
    today_commission = round(sum(b.commission_amount for b in completed_today), 2)
    today_distance_km = round(sum(float(b.distance_km or 0.0) for b in completed_today), 2)
    today_net_profit = round(today_commission + today_topups - today_expenses, 2)
    net_profit = round(total_commission + all_time_topups - total_expenses, 2)

    recent_rows = (
        booking_query_with_relations(db, include_photos=False)
        .order_by(Booking.created_at.desc())
        .limit(10)
        .all()
    )

    recent_history_map = build_customer_history_map(db, recent_rows)
    has_pending_recent = any(b.status == "pending" and b.rider_id is None for b in recent_rows)
    zone_coords_cache = (
        {z.name: (z.lat, z.lng) for z in db.query(MansehraZone).all()}
        if has_pending_recent
        else {}
    )
    topup_required_cache = True
    if has_pending_recent:
        topup_setting = db.query(SystemSetting).filter(SystemSetting.key == "rider_topup_required").first()
        if topup_setting and (topup_setting.value or "").strip().lower() in ("false", "0", "no", "off"):
            topup_required_cache = False
    active_rider_profiles = (
        [rp for rp in riders if rp.user and rp.user.role == "rider" and rp.user.is_active]
        if has_pending_recent
        else []
    )

    recent_serialized = []
    for b in recent_rows:
        row = serialize_booking(b, customer_history_map=recent_history_map, include_rider_photos=False)
        if b.status == "pending" and b.rider_id is None:
            row["nearest_captains"] = find_nearest_captains_for_booking(
                db,
                b.service_type,
                b.pickup_lat,
                b.pickup_lng,
                b.pickup_zone,
                limit=3,
                include_phone=True,
                preloaded_zones=zone_coords_cache,
                preloaded_topup_required=topup_required_cache,
                preloaded_rider_profiles=active_rider_profiles,
            )
        else:
            row["nearest_captains"] = []
        recent_serialized.append(row)

    active_sos_rows = (
        db.query(EmergencySosAlert)
        .options(
            joinedload(EmergencySosAlert.user)
            .joinedload(User.rider_profile)
            .defer(RiderProfile.rider_photo)
            .defer(RiderProfile.vehicle_photo)
            .defer(RiderProfile.cnic_front_photo)
            .defer(RiderProfile.cnic_back_photo),
            joinedload(EmergencySosAlert.booking).joinedload(Booking.customer),
        )
        .filter(EmergencySosAlert.status.in_(["active", "acknowledged"]))
        .order_by(EmergencySosAlert.created_at.desc())
        .all()
    )

    recent_user_rows = (
        db.query(User)
        .options(
            joinedload(User.rider_profile)
            .defer(RiderProfile.rider_photo)
            .defer(RiderProfile.vehicle_photo)
            .defer(RiderProfile.cnic_front_photo)
            .defer(RiderProfile.cnic_back_photo),
        )
        .filter(User.role.in_(["customer", "rider"]))
        .order_by(User.created_at.desc(), User.id.desc())
        .limit(12)
        .all()
    )
    reg_rider_user_ids = [u.id for u in recent_user_rows if u.role == "rider"]
    reg_doc_counts = {}
    if reg_rider_user_ids:
        flag_rows = (
            db.query(
                RiderProfile.user_id,
                case((func.length(func.coalesce(RiderProfile.rider_photo, "")) > 0, 1), else_=0),
                case((func.length(func.coalesce(RiderProfile.vehicle_photo, "")) > 0, 1), else_=0),
                case((func.length(func.coalesce(RiderProfile.cnic_front_photo, "")) > 0, 1), else_=0),
                case((func.length(func.coalesce(RiderProfile.cnic_back_photo, "")) > 0, 1), else_=0),
            )
            .filter(RiderProfile.user_id.in_(reg_rider_user_ids))
            .all()
        )
        reg_doc_counts = {uid: int(f1 + f2 + f3 + f4) for uid, f1, f2, f3, f4 in flag_rows}

    recent_registrations = []
    for u in recent_user_rows:
        rp_u = u.rider_profile if u.role == "rider" else None
        recent_registrations.append(
            {
                "id": u.id,
                "full_name": u.full_name,
                "phone": u.phone,
                "email": u.email,
                "role": u.role,
                "vehicle_type": rp_u.vehicle_type if rp_u else None,
                "bike_model": rp_u.bike_model if rp_u else None,
                "bike_plate": rp_u.bike_plate if rp_u else None,
                "zone_name": rp_u.zone_name if rp_u else None,
                "is_verified": bool(rp_u.is_verified) if rp_u else True,
                "verification_status": rp_u.verification_status if rp_u else "verified",
                "docs_count": reg_doc_counts.get(u.id, 0) if rp_u else 0,
                "created_at": u.created_at,
            }
        )

    today_new_users = (
        db.query(User.role, User.created_at)
        .filter(User.role.in_(["customer", "rider"]), User.created_at >= today_start)
        .all()
    )
    today_new_customers = sum(1 for role_val, dt in today_new_users if role_val == "customer" and _as_utc(dt) >= today_start)
    today_new_captains = sum(1 for role_val, dt in today_new_users if role_val == "rider" and _as_utc(dt) >= today_start)

    return {
        "kpis": {
            "today_total_rides": len(today_bookings),
            "today_completed_rides": len(completed_today),
            "today_gross_fare": today_gross,
            "today_distance_km": today_distance_km,
            "today_admin_commission": today_commission,
            "today_topup_fees": today_topups,
            "today_expenses": today_expenses,
            "today_admin_profit": today_net_profit,
            "today_new_customers": today_new_customers,
            "today_new_captains": today_new_captains,
            "all_time_completed_rides": len(completed_all),
            "all_time_gross_fare": total_gross,
            "all_time_admin_commission": total_commission,
            "all_time_topup_fees": all_time_topups,
            "all_time_expenses": total_expenses,
            "all_time_net_profit": net_profit,
            "pending_dispatch_count": pending_count,
            "active_rides_count": active_count,
            "online_riders_count": online_riders,
            "total_riders_count": len(riders),
            "pending_verification_count": pending_verification,
            "pending_topup_count": pending_topup_count,
            "pending_settlement_count": db.query(RiderSettlementRequest).filter(RiderSettlementRequest.status == "pending").count(),
            "receivable_from_riders": receivable_from_riders,
            "payable_to_riders": payable_to_riders,
            "active_sos_count": len(active_sos_rows),
        },
        "over_limit_riders": over_limit_riders,
        "recent_bookings": recent_serialized,
        "recent_registrations": recent_registrations,
        "active_sos_alerts": [serialize_sos_alert(a) for a in active_sos_rows],
    }


@router.get("/bookings")
def list_all_bookings(
    status_filter: Optional[str] = Query(None, alias="status"),
    service_type: Optional[str] = None,
    search: Optional[str] = None,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    q = booking_query_with_relations(db, include_photos=False)
    if status_filter:
        q = q.filter(Booking.status == status_filter)
    if service_type:
        q = q.filter(Booking.service_type == service_type)
    if search:
        s = f"%{search.strip()}%"
        q = q.filter(
            (Booking.booking_code.ilike(s))
            | (Booking.pickup_address.ilike(s))
            | (Booking.drop_address.ilike(s))
        )
    rows = q.order_by(Booking.created_at.desc()).limit(200).all()
    history_map = build_customer_history_map(db, rows)
    return [serialize_booking(b, customer_history_map=history_map, include_rider_photos=False) for b in rows]


@router.post("/bookings/manual", status_code=status.HTTP_201_CREATED)
def create_manual_booking(
    payload: AdminManualBookingCreate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    clean_phone = payload.customer_phone.strip()
    customer = db.query(User).filter(User.phone == clean_phone).first()
    if not customer:
        customer = User(
            full_name=(payload.customer_name or "Walk-in Customer").strip(),
            phone=clean_phone,
            password_hash=hash_password("user123"),
            role="customer",
            is_active=True,
        )
        db.add(customer)
        db.commit()
        db.refresh(customer)

    est = estimate_booking_fare(
        db=db,
        service_type=payload.service_type,
        pickup_zone_name=payload.pickup_zone,
        drop_zone_name=payload.drop_zone,
        distance_km=payload.distance_km,
        promo_code=payload.promo_code,
        wait_minutes=payload.wait_minutes,
    )
    base_before_discount = float(round(payload.custom_fare)) if payload.custom_fare else round(est["estimated_fare"] + est["discount_amount"], 2)
    manual_discount = float(payload.discount_amount or 0.0)
    total_discount = round(manual_discount + float(est["discount_amount"] or 0.0), 2)
    fare = float(round(max(10.0, base_before_discount - total_discount)))

    rider_rp = None
    initial_status = "pending"
    assigned_at = None
    if payload.rider_id:
        rider = db.query(User).filter(User.id == payload.rider_id, User.role == "rider").first()
        if not rider or not rider.rider_profile:
            raise HTTPException(status_code=404, detail="Selected rider not found")
        rider_rp = rider.rider_profile
        initial_status = "assigned"
        assigned_at = utcnow()

    rule = db.query(PricingRule).filter(PricingRule.service_type == payload.service_type).first()
    c_type, c_val, comm, net = compute_commission(fare, rule, rider_rp)
    p_zone_row = db.query(MansehraZone).filter(MansehraZone.name == payload.pickup_zone).first()
    d_zone_row = db.query(MansehraZone).filter(MansehraZone.name == payload.drop_zone).first()

    booking = Booking(
        booking_code=generate_booking_code(db),
        customer_id=customer.id,
        rider_id=payload.rider_id,
        service_type=payload.service_type,
        pickup_zone=payload.pickup_zone,
        pickup_address=payload.pickup_address.strip(),
        pickup_lat=payload.pickup_lat if payload.pickup_lat is not None else (p_zone_row.lat if p_zone_row else None),
        pickup_lng=payload.pickup_lng if payload.pickup_lng is not None else (p_zone_row.lng if p_zone_row else None),
        drop_zone=payload.drop_zone,
        drop_address=payload.drop_address.strip(),
        drop_lat=payload.drop_lat if payload.drop_lat is not None else (d_zone_row.lat if d_zone_row else None),
        drop_lng=payload.drop_lng if payload.drop_lng is not None else (d_zone_row.lng if d_zone_row else None),
        distance_km=payload.distance_km,
        estimated_fare=fare,
        discount_amount=total_discount,
        promo_code=est["applied_promo"],
        wait_minutes=est["wait_minutes"],
        wait_charge=est["wait_charge"],
        final_fare=fare,
        commission_type_snapshot=c_type,
        commission_rate_snapshot=c_val,
        commission_amount=comm,
        rider_earning=net,
        payment_method=payload.payment_method,
        payment_collector="rider" if payload.payment_method == "cash" else "admin",
        payment_status="submitted" if (payload.payment_method != "cash" and payload.payment_reference) else "pending",
        payment_reference=payload.payment_reference.strip() if payload.payment_reference else None,
        status=initial_status,
        receiver_name=payload.receiver_name,
        receiver_phone=payload.receiver_phone,
        cod_amount=payload.cod_amount,
        customer_notes=payload.customer_notes,
        created_by_admin=True,
        assigned_at=assigned_at,
    )
    db.add(booking)
    db.commit()
    booking = booking_query_with_relations(db).filter(Booking.id == booking.id).first()
    res = serialize_booking(booking, db=db)
    if initial_status == "pending":
        nearest = find_nearest_captains_for_booking(
            db,
            booking.service_type,
            booking.pickup_lat,
            booking.pickup_lng,
            booking.pickup_zone,
            limit=3,
            include_phone=True,
        )
        schedule_admin_discord_booking_alerts(
            db=db,
            booking=booking,
            nearest_captains=nearest,
            customer_history=res.get("customer_history"),
        )
    return res


@router.post("/bookings/{booking_id}/assign")
def assign_rider_to_booking(
    booking_id: int,
    payload: BookingAssignRider,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    booking = db.query(Booking).filter(Booking.id == booking_id).first()
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.status in ("completed", "cancelled"):
        raise HTTPException(status_code=400, detail="Cannot assign rider to completed/cancelled ride")

    rider = db.query(User).filter(User.id == payload.rider_id, User.role == "rider").first()
    if not rider or not rider.rider_profile:
        raise HTTPException(status_code=404, detail="Rider not found")

    rule = db.query(PricingRule).filter(PricingRule.service_type == booking.service_type).first()
    if rule:
        c_type, c_val, comm, net = compute_commission(booking.final_fare, rule, rider.rider_profile)
        booking.commission_type_snapshot = c_type
        booking.commission_rate_snapshot = c_val
        booking.commission_amount = comm
        booking.rider_earning = net

    booking.rider_id = rider.id
    booking.status = "assigned"
    booking.assigned_at = utcnow()
    db.commit()
    booking = booking_query_with_relations(db).filter(Booking.id == booking.id).first()
    return serialize_booking(booking, db=db)


@router.post("/bookings/{booking_id}/status")
def admin_update_booking_status(
    booking_id: int,
    payload: BookingStatusUpdate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    booking = (
        db.query(Booking)
        .options(joinedload(Booking.customer), joinedload(Booking.rider).joinedload(User.rider_profile))
        .filter(Booking.id == booking_id)
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")

    if payload.status == "cancelled":
        if booking.status == "completed":
            raise HTTPException(status_code=400, detail="Completed ride cannot be cancelled")
        process_booking_cancellation(
            db,
            booking,
            by_customer=False,
            reason=payload.cancelled_reason or "Cancelled by Admin",
        )
        db.commit()
    elif payload.status == "completed":
        booking = complete_booking_and_post_ledger(
            db=db,
            booking=booking,
            actor=current_user,
            final_fare_override=payload.final_fare_override,
            payment_collector_override=payload.payment_collector,
            wait_minutes_override=payload.wait_minutes,
            stop_minutes_override=payload.stop_minutes,
        )
    else:
        booking.status = payload.status
        if payload.status == "arrived" and not booking.arrived_at:
            booking.arrived_at = utcnow()
        if payload.status == "in_progress":
            if not booking.started_at:
                booking.started_at = utcnow()
            rule = db.query(PricingRule).filter(PricingRule.service_type == booking.service_type).first()
            rp = booking.rider.rider_profile if booking.rider else None
            apply_wait_charge_to_booking(booking, rule, wait_minutes_override=payload.wait_minutes)
            if rule:
                c_type, c_val, comm, net = compute_commission(booking.final_fare, rule, rp)
                booking.commission_type_snapshot = c_type
                booking.commission_rate_snapshot = c_val
                booking.commission_amount = comm
                booking.rider_earning = net
        db.commit()

    booking = booking_query_with_relations(db).filter(Booking.id == booking.id).first()
    return serialize_booking(booking, db=db)


@router.patch("/bookings/{booking_id}")
def admin_edit_booking(
    booking_id: int,
    payload: AdminBookingUpdate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    booking = (
        db.query(Booking)
        .options(joinedload(Booking.customer), joinedload(Booking.rider).joinedload(User.rider_profile))
        .filter(Booking.id == booking_id)
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")

    old_discount = float(booking.discount_amount or 0.0)
    old_final = float(booking.final_fare or 0.0)
    updates = payload.model_dump(exclude_unset=True)
    for field, val in updates.items():
        setattr(booking, field, val)

    if "discount_amount" in updates and "final_fare" not in updates:
        gross_before = old_final + old_discount
        booking.final_fare = float(round(max(10.0, gross_before - float(booking.discount_amount or 0.0))))

    # Recompute commission & ledger entry if fare or payment collector changed
    rule = db.query(PricingRule).filter(PricingRule.service_type == booking.service_type).first()
    rp = booking.rider.rider_profile if booking.rider else None
    if rule:
        c_type, c_val, comm, net = compute_commission(booking.final_fare, rule, rp)
        booking.commission_type_snapshot = c_type
        booking.commission_rate_snapshot = c_val
        booking.commission_amount = comm
        booking.rider_earning = net

    if booking.status == "completed" and booking.rider_id:
        ledger = db.query(LedgerEntry).filter(LedgerEntry.booking_id == booking.id).first()
        if ledger:
            ledger.payment_channel = booking.payment_method
            if booking.payment_collector == "rider":
                ledger.entry_type = "commission_due"
                ledger.amount = booking.commission_amount
                ledger.signed_delta = booking.commission_amount
                ledger.note = f"Ride {booking.booking_code} (Edited): Cash Rs.{booking.final_fare:.0f}, SafarGo comm Rs.{booking.commission_amount:.2f}"
            else:
                ledger.entry_type = "digital_payout_credit"
                ledger.amount = booking.rider_earning
                ledger.signed_delta = -booking.rider_earning
                ledger.note = f"Ride {booking.booking_code} (Edited): Digital to SafarGo Rs.{booking.final_fare:.0f}, Captain credit Rs.{booking.rider_earning:.2f}"
        db.commit()
        recalculate_rider_ledger_balances(db, booking.rider_id)
    else:
        db.commit()

    booking = booking_query_with_relations(db).filter(Booking.id == booking.id).first()
    return serialize_booking(booking, db=db)


@router.post("/bookings/{booking_id}/mark-paid")
def admin_mark_booking_paid(
    booking_id: int,
    payload: Optional[AdminBookingUpdate] = None,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    booking = (
        db.query(Booking)
        .options(joinedload(Booking.customer), joinedload(Booking.rider).joinedload(User.rider_profile))
        .filter(Booking.id == booking_id)
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    if payload and payload.payment_method:
        booking.payment_method = payload.payment_method
    if payload and payload.payment_reference is not None:
        booking.payment_reference = payload.payment_reference
    booking.payment_status = "paid"
    db.commit()
    booking = booking_query_with_relations(db).filter(Booking.id == booking.id).first()
    return serialize_booking(booking, db=db)


@router.delete("/bookings/{booking_id}")
def admin_delete_booking(
    booking_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    booking = db.query(Booking).filter(Booking.id == booking_id).first()
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    affected_rider_id = booking.rider_id
    db.query(SupportTicket).filter(SupportTicket.booking_id == booking.id).update({"booking_id": None})
    db.query(EmergencySosAlert).filter(EmergencySosAlert.booking_id == booking.id).update({"booking_id": None})
    db.query(LedgerEntry).filter(LedgerEntry.booking_id == booking.id).delete()
    db.delete(booking)
    db.commit()
    if affected_rider_id:
        recalculate_rider_ledger_balances(db, affected_rider_id)
    return {"deleted": booking_id}


@router.patch("/users/{user_id}/password")
def admin_change_any_password(
    user_id: int,
    payload: AdminPasswordReset,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    user.password_hash = hash_password(payload.new_password)
    db.commit()
    return {"status": "password_updated", "user_id": user.id, "role": user.role}


@router.patch("/profile")
def admin_update_self(
    payload: AdminSelfUpdate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    if payload.phone and payload.phone.strip() != current_user.phone:
        if db.query(User).filter(User.phone == payload.phone.strip(), User.id != current_user.id).first():
            raise HTTPException(status_code=400, detail="Phone number already in use")
        current_user.phone = payload.phone.strip()
    if payload.email and payload.email.strip() != current_user.email:
        if db.query(User).filter(User.email == payload.email.strip(), User.id != current_user.id).first():
            raise HTTPException(status_code=400, detail="Email already in use")
        current_user.email = payload.email.strip()
    if payload.full_name:
        current_user.full_name = payload.full_name.strip()
    db.commit()
    db.refresh(current_user)
    return {
        "id": current_user.id,
        "full_name": current_user.full_name,
        "phone": current_user.phone,
        "email": current_user.email,
    }


@router.get("/riders")
def list_riders(
    include_photos: bool = Query(True),
    include_trips: bool = Query(True),
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    profile_loader = joinedload(User.rider_profile)
    rider_opts = (
        [
            profile_loader.defer(RiderProfile.rider_photo),
            profile_loader.defer(RiderProfile.vehicle_photo),
            profile_loader.defer(RiderProfile.cnic_front_photo),
            profile_loader.defer(RiderProfile.cnic_back_photo),
        ]
        if not include_photos
        else [profile_loader]
    )
    riders = (
        db.query(User)
        .options(*rider_opts)
        .filter(User.role == "rider")
        .order_by(User.created_at.desc())
        .all()
    )
    rider_ids = [u.id for u in riders]
    trips_by_rider: dict[int, list[Booking]] = {}
    km_by_rider: dict[int, float] = {}
    photo_flags_map: dict[int, tuple[bool, bool, bool, bool]] = {}
    if rider_ids:
        if include_trips:
            all_rider_trips = (
                db.query(Booking)
                .filter(Booking.rider_id.in_(rider_ids))
                .order_by(Booking.created_at.desc())
                .all()
            )
            for bk in all_rider_trips:
                trips_by_rider.setdefault(bk.rider_id, []).append(bk)
        else:
            km_rows = (
                db.query(
                    Booking.rider_id,
                    func.coalesce(
                        func.sum(case((Booking.status == "completed", Booking.distance_km), else_=0.0)),
                        0.0,
                    ),
                )
                .filter(Booking.rider_id.in_(rider_ids))
                .group_by(Booking.rider_id)
                .all()
            )
            for rid, total_km in km_rows:
                km_by_rider[int(rid)] = round(float(total_km or 0.0), 1)

        if not include_photos:
            flag_rows = (
                db.query(
                    RiderProfile.user_id,
                    func.length(func.coalesce(RiderProfile.rider_photo, "")) > 0,
                    func.length(func.coalesce(RiderProfile.vehicle_photo, "")) > 0,
                    func.length(func.coalesce(RiderProfile.cnic_front_photo, "")) > 0,
                    func.length(func.coalesce(RiderProfile.cnic_back_photo, "")) > 0,
                )
                .filter(RiderProfile.user_id.in_(rider_ids))
                .all()
            )
            for uid, has_rp, has_vp, has_cf, has_cb in flag_rows:
                photo_flags_map[int(uid)] = (bool(has_rp), bool(has_vp), bool(has_cf), bool(has_cb))

    out = []
    for u in riders:
        rp = u.rider_profile
        r_trips = trips_by_rider.get(u.id, [])
        completed_km = (
            round(sum(float(b.distance_km or 0.0) for b in r_trips if b.status == "completed"), 1)
            if include_trips
            else km_by_rider.get(u.id, 0.0)
        )
        doc_flags = _rider_doc_flags(rp) if include_photos else photo_flags_map.get(u.id, (False, False, False, False))
        missing_docs = get_missing_captain_docs(rp, photo_flags=doc_flags)
        has_docs = len(missing_docs) == 0
        docs_count = sum(1 for flag in doc_flags if flag)
        is_verified = bool(rp and rp.is_verified)
        v_status = (getattr(rp, "verification_status", None) if rp else None) or (
            "verified" if is_verified else ("pending" if has_docs else "incomplete")
        )
        if is_verified:
            v_status = "verified"
        elif not has_docs and v_status != "rejected":
            v_status = "incomplete"
        out.append(
            {
                "id": u.id,
                "full_name": u.full_name,
                "phone": u.phone,
                "email": u.email,
                "is_active": u.is_active,
                "created_at": u.created_at,
                "cnic_number": rp.cnic_number if rp else None,
                "vehicle_type": rp.vehicle_type if rp else "bike",
                "bike_model": rp.bike_model if rp else None,
                "bike_plate": rp.bike_plate if rp else None,
                "license_no": rp.license_no if rp else None,
                "zone_name": rp.zone_name if rp else None,
                "current_lat": rp.current_lat if rp else None,
                "current_lng": rp.current_lng if rp else None,
                "location_updated_at": rp.location_updated_at if rp else None,
                "is_verified": is_verified,
                "verification_status": v_status,
                "verification_note": getattr(rp, "verification_note", None) if rp else None,
                "docs_submitted_at": getattr(rp, "docs_submitted_at", None) if rp else None,
                "has_required_docs": has_docs,
                "missing_required_docs": missing_docs,
                "docs_count": docs_count,
                "has_rider_photo": doc_flags[0],
                "has_vehicle_photo": doc_flags[1],
                "has_cnic_front_photo": doc_flags[2],
                "has_cnic_back_photo": doc_flags[3],
                "photos_loaded": include_photos,
                "trips_loaded": include_trips,
                "rider_photo": getattr(rp, "rider_photo", None) if (rp and include_photos) else None,
                "vehicle_photo": getattr(rp, "vehicle_photo", None) if (rp and include_photos) else None,
                "cnic_front_photo": getattr(rp, "cnic_front_photo", None) if (rp and include_photos) else None,
                "cnic_back_photo": getattr(rp, "cnic_back_photo", None) if (rp and include_photos) else None,
                "is_online": rp.is_online if rp else False,
                "credit_limit": rp.credit_limit if rp else 1500.0,
                "balance_due_to_admin": rp.balance_due_to_admin if rp else 0.0,
                "topup_wallet_balance": round(float(rp.topup_wallet_balance or 0.0), 2) if rp else 0.0,
                "remaining_paid_rides": int(rp.remaining_paid_rides or 0) if rp else 0,
                "topup_per_ride_fee": round(float(rp.topup_per_ride_fee or 0.0), 2) if rp else 0.0,
                "total_topups_paid": round(float(rp.total_topups_paid or 0.0), 2) if rp else 0.0,
                "is_topup_exempt": bool(getattr(rp, "is_topup_exempt", False)) if rp else False,
                "custom_commission_type": rp.custom_commission_type if rp else None,
                "custom_commission_value": rp.custom_commission_value if rp else None,
                "total_trips": rp.total_trips if rp else 0,
                "total_distance_km": completed_km,
                "recent_trips": [_serialize_recent_trip(b) for b in r_trips[:20]] if include_trips else [],
                "total_gross_collected": rp.total_gross_collected if rp else 0.0,
                "total_net_earned": rp.total_net_earned if rp else 0.0,
                "total_commission_generated": rp.total_commission_generated if rp else 0.0,
                "total_settled_to_admin": rp.total_settled_to_admin if rp else 0.0,
                "rating_avg": rp.rating_avg if rp else 5.0,
            }
        )
    return out


@router.get("/riders/{rider_id}/docs")
def get_rider_docs_and_trips(
    rider_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    """Fetch a single Captain's verification photos and recent trips on demand."""
    u = (
        db.query(User)
        .options(joinedload(User.rider_profile))
        .filter(User.id == rider_id, User.role == "rider")
        .first()
    )
    if not u:
        raise HTTPException(status_code=404, detail="Rider not found")
    rp = u.rider_profile
    doc_flags = _rider_doc_flags(rp)
    missing_docs = get_missing_captain_docs(rp, photo_flags=doc_flags)
    trips = (
        db.query(Booking)
        .filter(Booking.rider_id == u.id)
        .order_by(Booking.created_at.desc())
        .all()
    )
    completed_km = round(sum(float(b.distance_km or 0.0) for b in trips if b.status == "completed"), 1)
    return {
        "id": u.id,
        "rider_photo": getattr(rp, "rider_photo", None) if rp else None,
        "vehicle_photo": getattr(rp, "vehicle_photo", None) if rp else None,
        "cnic_front_photo": getattr(rp, "cnic_front_photo", None) if rp else None,
        "cnic_back_photo": getattr(rp, "cnic_back_photo", None) if rp else None,
        "has_required_docs": len(missing_docs) == 0,
        "missing_required_docs": missing_docs,
        "docs_count": sum(1 for f in doc_flags if f),
        "has_rider_photo": doc_flags[0],
        "has_vehicle_photo": doc_flags[1],
        "has_cnic_front_photo": doc_flags[2],
        "has_cnic_back_photo": doc_flags[3],
        "photos_loaded": True,
        "trips_loaded": True,
        "total_distance_km": completed_km,
        "recent_trips": [_serialize_recent_trip(b) for b in trips[:20]],
    }


@router.post("/riders", status_code=status.HTTP_201_CREATED)
def admin_create_rider(
    payload: AdminCreateRider,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    clean_phone = payload.phone.strip()
    if db.query(User).filter(User.phone == clean_phone).first():
        raise HTTPException(status_code=400, detail="Phone number already registered")

    from app.services.referral import generate_unique_referral_code

    user = User(
        full_name=payload.full_name.strip(),
        phone=clean_phone,
        password_hash=hash_password(payload.password),
        role="rider",
        is_active=True,
        referral_code=generate_unique_referral_code(db, payload.full_name),
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    rider_photo = clean_image_data_uri(payload.rider_photo) or None
    vehicle_photo = clean_image_data_uri(payload.vehicle_photo) or None
    cnic_front_photo = clean_image_data_uri(payload.cnic_front_photo) or None
    cnic_back_photo = clean_image_data_uri(payload.cnic_back_photo) or None

    z = db.query(MansehraZone).filter(MansehraZone.name == payload.zone_name).first()
    rp = RiderProfile(
        user_id=user.id,
        cnic_number=payload.cnic_number,
        vehicle_type=payload.vehicle_type,
        bike_model=payload.bike_model,
        bike_plate=payload.bike_plate.strip().upper(),
        license_no=payload.license_no,
        zone_name=payload.zone_name,
        current_lat=z.lat if z else 34.3335,
        current_lng=z.lng if z else 73.1995,
        rider_photo=rider_photo,
        vehicle_photo=vehicle_photo,
        cnic_front_photo=cnic_front_photo,
        cnic_back_photo=cnic_back_photo,
        credit_limit=payload.credit_limit,
        remaining_paid_rides=max(0, int(payload.remaining_paid_rides or 0)),
        topup_wallet_balance=round(max(0.0, float(payload.topup_wallet_balance or 0.0)), 2),
        custom_commission_type=payload.custom_commission_type,
        custom_commission_value=payload.custom_commission_value,
        is_verified=bool(payload.is_verified),
        is_topup_exempt=bool(payload.is_topup_exempt),
        verification_status="verified" if payload.is_verified else "incomplete",
        is_online=False,
    )
    missing_docs = get_missing_captain_docs(rp)
    if not missing_docs:
        rp.docs_submitted_at = utcnow()
        if not payload.is_verified:
            rp.verification_status = "pending"
    db.add(rp)
    db.commit()
    try:
        notify_admin_discord_new_signup(db, user, rider_profile=rp, added_by_admin=True)
    except Exception:
        pass
    return {"id": user.id, "full_name": user.full_name, "phone": user.phone, "bike_plate": rp.bike_plate}


@router.patch("/riders/{rider_user_id}")
def update_rider_config(
    rider_user_id: int,
    payload: RiderConfigUpdate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == rider_user_id, User.role == "rider").first()
    if not user or not user.rider_profile:
        raise HTTPException(status_code=404, detail="Rider not found")
    rp = user.rider_profile

    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
    if payload.phone is not None and payload.phone.strip() != user.phone:
        if db.query(User).filter(User.phone == payload.phone.strip(), User.id != user.id).first():
            raise HTTPException(status_code=400, detail="Phone already registered to another user")
        user.phone = payload.phone.strip()
    if payload.email is not None:
        clean_email = payload.email.strip() or None
        if clean_email and db.query(User).filter(User.email == clean_email, User.id != user.id).first():
            raise HTTPException(status_code=400, detail="Email already registered to another user")
        user.email = clean_email
    if payload.password and payload.password.strip():
        user.password_hash = hash_password(payload.password.strip())
    if payload.cnic_number is not None:
        rp.cnic_number = payload.cnic_number.strip() or None
    if payload.vehicle_type is not None:
        rp.vehicle_type = payload.vehicle_type
    if payload.bike_model is not None:
        rp.bike_model = payload.bike_model.strip()
    if payload.bike_plate is not None:
        rp.bike_plate = payload.bike_plate.strip().upper()
    if payload.license_no is not None:
        rp.license_no = payload.license_no.strip() or None
    if payload.verification_note is not None:
        rp.verification_note = payload.verification_note.strip() or None
    for p_field in ("rider_photo", "vehicle_photo", "cnic_front_photo", "cnic_back_photo"):
        pval = getattr(payload, p_field, None)
        if pval is not None:
            cleaned = clean_image_data_uri(pval)
            setattr(rp, p_field, cleaned or None)

    missing_docs = get_missing_captain_docs(rp)
    wants_verify = (payload.verification_status == "verified") or (payload.is_verified is True)
    wants_reject = payload.verification_status == "rejected"

    if wants_verify:
        # Admin can always manually verify/approve a Captain even while documents remain pending.
        rp.is_verified = True
        rp.verification_status = "verified"
        rp.verification_note = None
    elif wants_reject:
        rp.is_verified = False
        rp.is_online = False
        rp.verification_status = "rejected"
    elif payload.is_verified is False:
        rp.is_verified = False
        rp.is_online = False
        rp.verification_status = "rejected" if payload.verification_note else ("pending" if not missing_docs else "incomplete")
    else:
        if missing_docs and not rp.is_verified and rp.verification_status != "rejected":
            rp.verification_status = "incomplete"
        elif not missing_docs and not rp.is_verified and rp.verification_status != "rejected":
            rp.docs_submitted_at = rp.docs_submitted_at or utcnow()
            rp.verification_status = "pending"
    if payload.is_active is not None:
        user.is_active = payload.is_active
        if not payload.is_active:
            rp.is_online = False
    if payload.zone_name is not None:
        rp.zone_name = payload.zone_name
        if payload.sync_zone_coords:
            z = db.query(MansehraZone).filter(MansehraZone.name == payload.zone_name).first()
            if z and z.lat is not None and z.lng is not None:
                rp.current_lat = z.lat
                rp.current_lng = z.lng
                rp.location_updated_at = utcnow()
    if payload.current_lat is not None and payload.current_lng is not None:
        rp.current_lat = payload.current_lat
        rp.current_lng = payload.current_lng
        rp.location_updated_at = utcnow()
    if payload.credit_limit is not None:
        rp.credit_limit = payload.credit_limit
    if payload.remaining_paid_rides is not None:
        rp.remaining_paid_rides = max(0, int(payload.remaining_paid_rides))
    if payload.topup_wallet_balance is not None:
        rp.topup_wallet_balance = round(max(0.0, float(payload.topup_wallet_balance)), 2)
    if payload.topup_per_ride_fee is not None:
        rp.topup_per_ride_fee = round(max(0.0, float(payload.topup_per_ride_fee)), 2)
    if payload.is_topup_exempt is not None:
        rp.is_topup_exempt = bool(payload.is_topup_exempt)
    eligible, _ = can_captain_work(db, rp)
    if payload.is_online is not None:
        rp.is_online = bool(payload.is_online and rp.is_verified and user.is_active and eligible)
    elif not eligible:
        rp.is_online = False
    if payload.custom_commission_type == "none":
        rp.custom_commission_type = None
        rp.custom_commission_value = None
    elif payload.custom_commission_type in ("percent", "fixed"):
        rp.custom_commission_type = payload.custom_commission_type
        if payload.custom_commission_value is not None:
            rp.custom_commission_value = payload.custom_commission_value
    elif payload.custom_commission_value is not None and rp.custom_commission_type:
        rp.custom_commission_value = payload.custom_commission_value

    if rp.is_verified:
        first_approved = (
            db.query(RiderTopupRequest)
            .filter(RiderTopupRequest.rider_id == user.id, RiderTopupRequest.status == "approved")
            .order_by(RiderTopupRequest.id.asc())
            .first()
        )
        if first_approved:
            from app.services.referral import unlock_captain_referral_reward

            unlock_captain_referral_reward(db, user.id, trigger_topup=first_approved)

    db.commit()
    from app.routers.public_router import invalidate_nearby_captains_cache

    invalidate_nearby_captains_cache()
    return {"status": "updated", "rider_id": user.id, "is_topup_exempt": bool(rp.is_topup_exempt)}


@router.delete("/riders/{rider_user_id}")
def delete_rider(
    rider_user_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == rider_user_id, User.role == "rider").first()
    if not user:
        raise HTTPException(status_code=404, detail="Rider not found")
    db.query(Booking).filter(Booking.rider_id == rider_user_id).update({"rider_id": None})
    db.query(LedgerEntry).filter(LedgerEntry.rider_id == rider_user_id).delete()
    db.query(LedgerEntry).filter(LedgerEntry.recorded_by_id == rider_user_id).update({"recorded_by_id": current_user.id})
    db.query(SupportTicket).filter(SupportTicket.user_id == rider_user_id).delete()
    db.query(EmergencySosAlert).filter(EmergencySosAlert.user_id == rider_user_id).delete()
    db.query(EmergencySosAlert).filter(EmergencySosAlert.resolved_by_id == rider_user_id).update({"resolved_by_id": None})
    db.query(RiderTopupRequest).filter(RiderTopupRequest.approved_by_id == rider_user_id).update(
        {RiderTopupRequest.approved_by_id: None}, synchronize_session=False
    )
    db.query(RiderTopupRequest).filter(RiderTopupRequest.rider_id == rider_user_id).delete(
        synchronize_session=False
    )
    db.query(RiderSettlementRequest).filter(RiderSettlementRequest.rider_id == rider_user_id).delete(
        synchronize_session=False
    )
    db.query(ReferralRecord).filter(
        (ReferralRecord.referrer_id == rider_user_id) | (ReferralRecord.referred_user_id == rider_user_id)
    ).delete(synchronize_session=False)
    db.query(User).filter(User.referred_by_user_id == rider_user_id).update(
        {User.referred_by_user_id: None}, synchronize_session=False
    )
    db.query(RideOffer).filter(RideOffer.rider_id == rider_user_id).delete(synchronize_session=False)
    db.query(RiderProfile).filter(RiderProfile.user_id == rider_user_id).delete(synchronize_session=False)
    db.expire(user)
    db.delete(user)
    db.commit()
    return {"deleted": rider_user_id}


@router.get("/customers")
def list_customers(
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    customers = (
        db.query(User)
        .filter(User.role == "customer")
        .order_by(User.created_at.desc())
        .all()
    )
    counts = dict(
        db.query(Booking.customer_id, func.count(Booking.id))
        .group_by(Booking.customer_id)
        .all()
    )
    spent = dict(
        db.query(Booking.customer_id, func.coalesce(func.sum(Booking.final_fare), 0.0))
        .filter(Booking.status == "completed")
        .group_by(Booking.customer_id)
        .all()
    )
    return [
        {
            "id": c.id,
            "full_name": c.full_name,
            "phone": c.phone,
            "email": c.email,
            "is_active": c.is_active,
            "pending_cancellation_fee": round(float(getattr(c, "pending_cancellation_fee", 0.0) or 0.0), 2),
            "referral_discount_balance": round(float(getattr(c, "referral_discount_balance", 0.0) or 0.0), 2),
            "total_bookings": counts.get(c.id, 0),
            "total_spent": round(float(spent.get(c.id, 0.0)), 2),
            "created_at": c.created_at,
        }
        for c in customers
    ]


@router.post("/customers", status_code=status.HTTP_201_CREATED)
def admin_create_customer(
    payload: AdminCustomerCreate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    clean_phone = payload.phone.strip()
    if db.query(User).filter(User.phone == clean_phone).first():
        raise HTTPException(status_code=400, detail="Phone number already registered")
    if payload.email and db.query(User).filter(User.email == payload.email.strip()).first():
        raise HTTPException(status_code=400, detail="Email already registered")
    from app.services.referral import generate_unique_referral_code

    c = User(
        full_name=payload.full_name.strip(),
        phone=clean_phone,
        email=payload.email.strip() if payload.email else None,
        password_hash=hash_password(payload.password),
        role="customer",
        is_active=True,
        referral_code=generate_unique_referral_code(db, payload.full_name),
    )
    db.add(c)
    db.commit()
    db.refresh(c)
    try:
        notify_admin_discord_new_signup(db, c, added_by_admin=True)
    except Exception:
        pass
    return {"id": c.id, "full_name": c.full_name, "phone": c.phone, "referral_code": c.referral_code}


@router.patch("/customers/{user_id}")
def admin_update_customer(
    user_id: int,
    payload: AdminCustomerUpdate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id, User.role == "customer").first()
    if not user:
        raise HTTPException(status_code=404, detail="Customer not found")
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
    if payload.phone is not None and payload.phone.strip() != user.phone:
        if db.query(User).filter(User.phone == payload.phone.strip(), User.id != user.id).first():
            raise HTTPException(status_code=400, detail="Phone number already in use")
        user.phone = payload.phone.strip()
    if payload.email is not None:
        clean_email = payload.email.strip() or None
        if clean_email and db.query(User).filter(User.email == clean_email, User.id != user.id).first():
            raise HTTPException(status_code=400, detail="Email already in use")
        user.email = clean_email
    if payload.password and payload.password.strip():
        user.password_hash = hash_password(payload.password.strip())
    if payload.is_active is not None:
        user.is_active = payload.is_active
    if payload.pending_cancellation_fee is not None:
        user.pending_cancellation_fee = round(float(payload.pending_cancellation_fee), 2)
    db.commit()
    return {
        "id": user.id,
        "full_name": user.full_name,
        "phone": user.phone,
        "is_active": user.is_active,
        "pending_cancellation_fee": round(float(getattr(user, "pending_cancellation_fee", 0.0) or 0.0), 2),
    }


@router.delete("/customers/{user_id}")
def admin_delete_customer(
    user_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id, User.role == "customer").first()
    if not user:
        raise HTTPException(status_code=404, detail="Customer not found")
    cust_bookings = db.query(Booking).filter(Booking.customer_id == user_id).all()
    affected_riders = {b.rider_id for b in cust_bookings if b.rider_id}
    booking_ids = [b.id for b in cust_bookings]
    if booking_ids:
        db.query(SupportTicket).filter(SupportTicket.booking_id.in_(booking_ids)).update({"booking_id": None})
        db.query(EmergencySosAlert).filter(EmergencySosAlert.booking_id.in_(booking_ids)).update({"booking_id": None})
        db.query(ReferralRecord).filter(ReferralRecord.trigger_booking_id.in_(booking_ids)).update(
            {ReferralRecord.trigger_booking_id: None}, synchronize_session=False
        )
        db.query(LedgerEntry).filter(LedgerEntry.booking_id.in_(booking_ids)).delete()
        db.query(Booking).filter(Booking.id.in_(booking_ids)).delete()
    db.query(SupportTicket).filter(SupportTicket.user_id == user_id).delete()
    db.query(EmergencySosAlert).filter(EmergencySosAlert.user_id == user_id).delete()
    db.query(EmergencySosAlert).filter(EmergencySosAlert.resolved_by_id == user_id).update({"resolved_by_id": None})
    db.query(ReferralRecord).filter(
        (ReferralRecord.referrer_id == user_id) | (ReferralRecord.referred_user_id == user_id)
    ).delete(synchronize_session=False)
    db.query(User).filter(User.referred_by_user_id == user_id).update(
        {User.referred_by_user_id: None}, synchronize_session=False
    )
    db.delete(user)
    db.commit()
    for r_id in affected_riders:
        recalculate_rider_ledger_balances(db, r_id)
    return {"deleted": user_id}


@router.patch("/customers/{user_id}/toggle-active")
def toggle_customer_active(
    user_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id, User.role == "customer").first()
    if not user:
        raise HTTPException(status_code=404, detail="Customer not found")
    user.is_active = not user.is_active
    db.commit()
    return {"id": user.id, "is_active": user.is_active}


@router.get("/pricing")
def get_all_pricing(
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    rules = db.query(PricingRule).order_by(PricingRule.id.asc()).all()
    return [
        {
            "id": r.id,
            "service_type": r.service_type,
            "display_name": r.display_name,
            "base_fare": r.base_fare,
            "per_km_rate": r.per_km_rate,
            "min_fare": r.min_fare,
            "commission_type": r.commission_type,
            "commission_value": r.commission_value,
            "peak_multiplier": r.peak_multiplier,
            "city_flat_km": r.city_flat_km,
            "city_flat_fare": r.city_flat_fare,
            "wait_free_minutes": r.wait_free_minutes,
            "wait_charge_per_min": r.wait_charge_per_min,
            "is_active": r.is_active,
            "updated_at": r.updated_at,
        }
        for r in rules
    ]


@router.patch("/pricing/{service_type}")
def update_pricing_rule(
    service_type: str,
    payload: PricingRuleUpdate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    rule = db.query(PricingRule).filter(PricingRule.service_type == service_type).first()
    if not rule:
        raise HTTPException(status_code=404, detail="Pricing rule not found")

    for field, val in payload.model_dump(exclude_unset=True).items():
        setattr(rule, field, val)
    db.commit()
    db.refresh(rule)
    return {
        "service_type": rule.service_type,
        "display_name": rule.display_name,
        "base_fare": rule.base_fare,
        "per_km_rate": rule.per_km_rate,
        "min_fare": rule.min_fare,
        "commission_type": rule.commission_type,
        "commission_value": rule.commission_value,
        "peak_multiplier": rule.peak_multiplier,
        "city_flat_km": rule.city_flat_km,
        "city_flat_fare": rule.city_flat_fare,
        "wait_free_minutes": rule.wait_free_minutes,
        "wait_charge_per_min": rule.wait_charge_per_min,
        "is_active": rule.is_active,
    }


@router.get("/live-map")
def get_admin_live_map(
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    zone_coords = {z.name: (z.lat, z.lng) for z in db.query(MansehraZone).all()}

    active_rows = (
        db.query(Booking)
        .options(joinedload(Booking.customer), joinedload(Booking.rider))
        .filter(Booking.status.in_(("pending", "assigned", "arrived", "in_progress")))
        .order_by(Booking.created_at.desc())
        .all()
    )
    active_by_rider = {b.rider_id: b.booking_code for b in active_rows if b.rider_id}

    riders = (
        db.query(User)
        .options(
            joinedload(User.rider_profile).defer(RiderProfile.cnic_front_photo),
            joinedload(User.rider_profile).defer(RiderProfile.cnic_back_photo),
        )
        .filter(User.role == "rider")
        .all()
    )
    captains = []
    for u in riders:
        rp = u.rider_profile
        if not rp:
            continue
        fallback = zone_coords.get(rp.zone_name, (34.3335, 73.1995))
        lat = rp.current_lat if rp.current_lat is not None else fallback[0]
        lng = rp.current_lng if rp.current_lng is not None else fallback[1]
        if lat is None or lng is None:
            continue
        captains.append(
            {
                "id": u.id,
                "full_name": u.full_name,
                "phone": u.phone,
                "vehicle_type": rp.vehicle_type or "bike",
                "bike_model": rp.bike_model,
                "bike_plate": rp.bike_plate,
                "zone_name": rp.zone_name,
                "is_online": rp.is_online,
                "is_verified": rp.is_verified,
                "verification_status": getattr(rp, "verification_status", None),
                "rider_photo": getattr(rp, "rider_photo", None),
                "vehicle_photo": getattr(rp, "vehicle_photo", None),
                "lat": lat,
                "lng": lng,
                "location_updated_at": rp.location_updated_at,
                "balance_due_to_admin": rp.balance_due_to_admin,
                "active_booking_code": active_by_rider.get(u.id),
            }
        )

    active_bookings = []
    for b in active_rows:
        p_fb = zone_coords.get(b.pickup_zone, (34.3335, 73.1995))
        d_fb = zone_coords.get(b.drop_zone, (34.3310, 73.1970))
        active_bookings.append(
            {
                "id": b.id,
                "booking_code": b.booking_code,
                "status": b.status,
                "service_type": b.service_type,
                "distance_km": b.distance_km,
                "final_fare": b.final_fare,
                "wait_charge": b.wait_charge,
                "customer_name": b.customer.full_name if b.customer else "Customer",
                "customer_phone": b.customer.phone if b.customer else None,
                "rider_id": b.rider_id,
                "rider_name": b.rider.full_name if b.rider else None,
                "pickup_zone": b.pickup_zone,
                "pickup_address": b.pickup_address,
                "pickup_lat": b.pickup_lat if b.pickup_lat is not None else p_fb[0],
                "pickup_lng": b.pickup_lng if b.pickup_lng is not None else p_fb[1],
                "drop_zone": b.drop_zone,
                "drop_address": b.drop_address,
                "drop_lat": b.drop_lat if b.drop_lat is not None else d_fb[0],
                "drop_lng": b.drop_lng if b.drop_lng is not None else d_fb[1],
            }
        )

    return {"captains": captains, "active_bookings": active_bookings}


@router.get("/zones")
def admin_list_zones(
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    return db.query(MansehraZone).order_by(MansehraZone.name.asc()).all()


@router.post("/zones", status_code=status.HTTP_201_CREATED)
def admin_create_zone(
    payload: ZoneCreate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    if db.query(MansehraZone).filter(MansehraZone.name == payload.name.strip()).first():
        raise HTTPException(status_code=400, detail="Zone already exists")
    z = MansehraZone(
        name=payload.name.strip(),
        area_tag=payload.area_tag,
        approx_km_from_center=payload.approx_km_from_center,
        surcharge=payload.surcharge,
        lat=payload.lat,
        lng=payload.lng,
        is_active=True,
    )
    db.add(z)
    db.commit()
    db.refresh(z)
    return z


@router.patch("/zones/{zone_id}")
def admin_update_zone(
    zone_id: int,
    payload: ZoneUpdate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    z = db.query(MansehraZone).filter(MansehraZone.id == zone_id).first()
    if not z:
        raise HTTPException(status_code=404, detail="Zone not found")
    for field, val in payload.model_dump(exclude_unset=True).items():
        setattr(z, field, val.strip() if isinstance(val, str) else val)
    db.commit()
    db.refresh(z)
    return z


@router.delete("/zones/{zone_id}")
def admin_delete_zone(
    zone_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    z = db.query(MansehraZone).filter(MansehraZone.id == zone_id).first()
    if not z:
        raise HTTPException(status_code=404, detail="Zone not found")
    db.delete(z)
    db.commit()
    return {"deleted": zone_id}


@router.get("/promos")
def admin_list_promos(
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    return db.query(PromoCode).order_by(PromoCode.created_at.desc()).all()


@router.post("/promos", status_code=status.HTTP_201_CREATED)
def admin_create_promo(
    payload: PromoCreate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    code = payload.code.strip().upper()
    if db.query(PromoCode).filter(PromoCode.code == code).first():
        raise HTTPException(status_code=400, detail="Promo code already exists")
    p = PromoCode(
        code=code,
        discount_type=payload.discount_type,
        discount_value=payload.discount_value,
        max_discount=payload.max_discount,
        min_fare=payload.min_fare,
        is_active=True,
    )
    db.add(p)
    db.commit()
    db.refresh(p)
    return p


@router.patch("/promos/{promo_id}")
def admin_update_promo(
    promo_id: int,
    payload: PromoUpdate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    p = db.query(PromoCode).filter(PromoCode.id == promo_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Promo not found")
    for field, val in payload.model_dump(exclude_unset=True).items():
        if field == "code" and val:
            val = val.strip().upper()
        setattr(p, field, val)
    db.commit()
    db.refresh(p)
    return p


@router.delete("/promos/{promo_id}")
def admin_delete_promo(
    promo_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    p = db.query(PromoCode).filter(PromoCode.id == promo_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Promo not found")
    db.delete(p)
    db.commit()
    return {"deleted": promo_id}


@router.patch("/promos/{promo_id}/toggle")
def admin_toggle_promo(
    promo_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    p = db.query(PromoCode).filter(PromoCode.id == promo_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Promo not found")
    p.is_active = not p.is_active
    db.commit()
    return {"id": p.id, "is_active": p.is_active}


@router.get("/tickets")
def admin_list_tickets(
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(SupportTicket)
        .options(joinedload(SupportTicket.user), joinedload(SupportTicket.booking))
        .order_by(SupportTicket.created_at.desc())
        .all()
    )
    return [
        {
            "id": t.id,
            "user_name": t.user.full_name if t.user else "User",
            "user_phone": t.user.phone if t.user else "",
            "user_role": t.user.role if t.user else "",
            "booking_id": t.booking_id,
            "booking_code": t.booking.booking_code if t.booking else None,
            "subject": t.subject,
            "category": t.category,
            "message": t.message,
            "status": t.status,
            "admin_reply": t.admin_reply,
            "created_at": t.created_at,
        }
        for t in rows
    ]


@router.patch("/tickets/{ticket_id}")
def admin_reply_ticket(
    ticket_id: int,
    payload: SupportTicketReply,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    t = db.query(SupportTicket).filter(SupportTicket.id == ticket_id).first()
    if not t:
        raise HTTPException(status_code=404, detail="Ticket not found")
    t.status = payload.status
    t.admin_reply = payload.admin_reply
    db.commit()
    return {"id": t.id, "status": t.status, "admin_reply": t.admin_reply}


@router.delete("/tickets/{ticket_id}")
def admin_delete_ticket(
    ticket_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    t = db.query(SupportTicket).filter(SupportTicket.id == ticket_id).first()
    if not t:
        raise HTTPException(status_code=404, detail="Ticket not found")
    db.delete(t)
    db.commit()
    return {"deleted": ticket_id}


@router.get("/releases")
def admin_list_releases(
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    return db.query(AppRelease).order_by(AppRelease.created_at.desc()).all()


@router.post("/releases", status_code=status.HTTP_201_CREATED)
def admin_create_release(
    payload: ReleaseCreate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    if payload.is_latest:
        db.query(AppRelease).filter(AppRelease.platform == payload.platform).update(
            {"is_latest": False}
        )
    rel = AppRelease(**payload.model_dump())
    db.add(rel)
    db.commit()
    db.refresh(rel)
    return rel


@router.patch("/releases/{release_id}")
def admin_update_release(
    release_id: int,
    payload: ReleaseUpdate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    rel = db.query(AppRelease).filter(AppRelease.id == release_id).first()
    if not rel:
        raise HTTPException(status_code=404, detail="Release not found")
    updates = payload.model_dump(exclude_unset=True)
    if updates.get("is_latest"):
        target_platform = updates.get("platform", rel.platform)
        db.query(AppRelease).filter(AppRelease.platform == target_platform).update({"is_latest": False})
    for field, val in updates.items():
        setattr(rel, field, val)
    db.commit()
    db.refresh(rel)
    return rel


@router.delete("/releases/{release_id}")
def admin_delete_release(
    release_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    rel = db.query(AppRelease).filter(AppRelease.id == release_id).first()
    if not rel:
        raise HTTPException(status_code=404, detail="Release not found")
    db.delete(rel)
    db.commit()
    return {"deleted": release_id}


@router.get("/settings")
def admin_list_settings(
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    rows = {s.key: s.value for s in db.query(SystemSetting).all()}
    smtp_cfg = resolve_backup_email_config(db)
    discord_cfg = resolve_discord_config(db)
    for sec_key in ("backup_smtp_pass", "backup_resend_key", "backup_webhook_url", "admin_discord_webhook_url"):
        if sec_key in rows:
            rows[sec_key] = ""
    rows["backup_smtp_pass_configured"] = "true" if smtp_cfg["smtp_configured"] else "false"
    rows["backup_webhook_url_configured"] = "true" if bool(smtp_cfg["webhook_url"]) else "false"
    rows["backup_resend_key_configured"] = "true" if bool(smtp_cfg["resend_key"]) else "false"
    rows["backup_https_configured"] = "true" if smtp_cfg["https_relay_configured"] else "false"
    rows["admin_discord_webhook_url_configured"] = "true" if discord_cfg["configured"] else "false"
    rows.setdefault("admin_discord_enabled", "true" if discord_cfg["enabled"] or not discord_cfg["configured"] else "false")
    rows.setdefault("backup_email", smtp_cfg["recipient"])
    rows.setdefault("backup_smtp_user", smtp_cfg["smtp_user"])
    rows.setdefault("backup_schedule_pkt", f"{BACKUP_HOUR_PKT:02d}:00 AM PKT")
    return rows


@router.put("/settings/{key}")
def admin_update_setting(
    key: str,
    payload: SystemSettingUpdate,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    if key in (
        "backup_smtp_pass_configured",
        "backup_webhook_url_configured",
        "backup_resend_key_configured",
        "backup_https_configured",
        "admin_discord_webhook_url_configured",
    ):
        return {"key": key, "value": "ignored"}
    secret_keys = ("backup_smtp_pass", "backup_resend_key", "backup_webhook_url", "admin_discord_webhook_url")
    val = payload.value.strip() if key in secret_keys else payload.value
    if key in secret_keys and val == "":
        return {"key": key, "value": "unchanged"}
    if key == "backup_smtp_pass":
        val = "".join(val.split())
    s = db.query(SystemSetting).filter(SystemSetting.key == key).first()
    if not s:
        s = SystemSetting(key=key, value=val)
        db.add(s)
    else:
        s.value = val
    if key == "rider_topup_required" and str(val).strip().lower() in ("1", "true", "yes", "on"):
        db.query(RiderProfile).filter(
            RiderProfile.remaining_paid_rides <= 0,
            RiderProfile.is_topup_exempt.is_(False),
        ).update({RiderProfile.is_online: False}, synchronize_session=False)
    db.commit()
    from app.routers.public_router import invalidate_nearby_captains_cache, invalidate_public_bootstrap_cache

    invalidate_public_bootstrap_cache()
    invalidate_nearby_captains_cache()
    return {"key": s.key, "value": "" if key in secret_keys else s.value}


@router.post("/discord-test")
def admin_test_discord_alert(
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    cfg = resolve_discord_config(db)
    if not cfg["configured"]:
        raise HTTPException(status_code=400, detail="Discord webhook URL is not configured yet.")
    sample_snapshot = {
        "id": 0,
        "booking_code": "MNS-TEST",
        "service_type": "bike_ride",
        "pickup_zone": "Main Bazar / Lari Adda",
        "pickup_address": "Lari Adda Gate, Mansehra",
        "drop_zone": "Hazara University",
        "drop_address": "Hazara University Main Gate",
        "distance_km": 4.5,
        "final_fare": 150,
        "payment_method": "cash",
        "customer_notes": "Admin Discord live test alert",
        "customer_name": current_user.full_name,
        "customer_phone": current_user.phone,
        "nearest_captains": [],
        "customer_history": {"is_repeat_customer": True, "previous_bookings_count": 3, "avg_rating": 5.0},
    }
    payload = build_discord_booking_payload(sample_snapshot, event_kind="test")
    ok, err = post_discord_webhook(cfg["webhook_url"], payload)
    if not ok:
        raise HTTPException(status_code=502, detail=f"Discord alert failed: {err}")
    return {"status": "sent", "message": "Test notification delivered to Admin Discord!"}


@router.get("/backups")
def admin_list_backups(
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    rows = db.query(DatabaseBackup).order_by(DatabaseBackup.id.desc()).limit(30).all()
    cfg = resolve_backup_email_config(db)
    now_p = pkt_now()
    next_run = now_p.replace(hour=BACKUP_HOUR_PKT, minute=0, second=0, microsecond=0)
    if now_p >= next_run:
        from datetime import timedelta

        next_run = next_run + timedelta(days=1)
    return {
        "schedule_pkt": f"{BACKUP_HOUR_PKT:02d}:00 AM PKT (Asia/Karachi, UTC+5)",
        "next_backup_pkt": next_run.strftime("%Y-%m-%d %I:%M %p PKT"),
        "app_backup_dir": str(BACKUP_DIR),
        "backup_email": cfg["recipient"],
        "smtp_user": cfg["smtp_user"],
        "smtp_configured": cfg["smtp_configured"],
        "https_relay_configured": cfg["https_relay_configured"],
        "email_configured": cfg["email_configured"],
        "backups": [serialize_backup_summary(r) for r in rows],
    }


@router.post("/backups/run")
def admin_trigger_backup(
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    rec, _out_path = create_full_database_backup(
        db,
        trigger_type="manual",
        write_local_file=True,
        send_email=True,
    )
    return serialize_backup_summary(rec)


@router.post("/backups/{backup_id}/email")
def admin_resend_backup_email(
    backup_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    rec = db.query(DatabaseBackup).filter(DatabaseBackup.id == backup_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Backup record not found")
    try:
        updated = retry_send_backup_email(db, rec)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return serialize_backup_summary(updated)


@router.get("/backups/{backup_id}/download")
def admin_download_backup(
    backup_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    rec = db.query(DatabaseBackup).filter(DatabaseBackup.id == backup_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Backup record not found")
    raw = get_backup_gz_bytes(rec)
    if not raw:
        raise HTTPException(status_code=404, detail="Backup file payload was pruned")
    return Response(
        content=raw,
        media_type="application/gzip",
        headers={"Content-Disposition": f'attachment; filename="{rec.file_name}"'},
    )


@router.post("/backups/{backup_id}/restore")
def admin_restore_saved_backup(
    backup_id: int,
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    rec = db.query(DatabaseBackup).filter(DatabaseBackup.id == backup_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Backup record not found")
    raw = get_backup_gz_bytes(rec)
    if not raw:
        raise HTTPException(status_code=404, detail="Backup file payload was pruned")
    try:
        payload = parse_backup_bytes(raw)
        return restore_database_from_payload(db, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/backups/restore-file")
async def admin_restore_uploaded_backup(
    file: UploadFile = File(...),
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    raw = await file.read()
    if not raw or len(raw) > 35 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Backup file empty or exceeds 35 MB limit")
    try:
        payload = parse_backup_bytes(raw)
        return restore_database_from_payload(db, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not parse backup file: {exc}") from exc
