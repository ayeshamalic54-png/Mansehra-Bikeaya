import csv
import io
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from typing import Optional
from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import func
from sqlalchemy.orm import Session, defer, joinedload
from app.auth import require_roles
from app.database import get_db
from app.models import AdminExpense, Booking, LedgerEntry, ReferralRecord, RiderProfile, RiderTopupRequest, User

router = APIRouter(prefix="/api/reports", tags=["Profit & Loss Reports"])

PKT_TZ = timezone(timedelta(hours=5))


def _to_pkt_dt(dt: Optional[datetime]) -> datetime:
    if dt is None:
        return datetime.now(PKT_TZ)
    utc_dt = dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    return utc_dt.astimezone(PKT_TZ)


def _to_pkt_date(dt: Optional[datetime]) -> date:
    return _to_pkt_dt(dt).date()


def _resolve_date_range(start_date: Optional[date], end_date: Optional[date]) -> tuple[date, date]:
    default_today = max(datetime.now(PKT_TZ).date(), date.today())
    end_d = end_date or default_today
    start_d = start_date or (end_d - timedelta(days=30))
    if start_d > end_d:
        start_d, end_d = end_d, start_d
    return start_d, end_d


def _new_daily_bucket(date_str: str) -> dict:
    return {
        "date": date_str,
        "trips": 0,
        "total_km": 0.0,
        "gross_fare": 0.0,
        "rider_earning": 0.0,
        "admin_commission": 0.0,
        "app_fee_income": 0.0,
        "topup_count": 0,
        "gross_admin_income": 0.0,
        "expenses": 0.0,
        "net_balance": 0.0,
        "settlements_collected": 0.0,
        "expense_items": [],
        "topup_items": [],
    }


def _new_rider_bucket(rider_id: int, rp: Optional[RiderProfile], user: Optional[User]) -> dict:
    u = user or (rp.user if rp else None)
    return {
        "rider_id": rider_id,
        "rider_name": u.full_name if u else f"Rider #{rider_id}",
        "phone": u.phone if u else "",
        "vehicle_type": (rp.vehicle_type if rp else None) or "bike",
        "bike_plate": rp.bike_plate if rp else "",
        "is_verified": bool(rp.is_verified) if rp else False,
        "is_topup_exempt": bool(getattr(rp, "is_topup_exempt", False)) if rp else False,
        "remaining_paid_rides": int(rp.remaining_paid_rides or 0) if rp else 0,
        "trips": 0,
        "total_km": 0.0,
        "avg_km_per_trip": 0.0,
        "wait_minutes": 0,
        "wait_charge": 0.0,
        "gross_fare": 0.0,
        "commission": 0.0,
        "rider_earning": 0.0,
        "app_fee_paid": 0.0,
        "topup_count": 0,
        "total_admin_from_rider": 0.0,
        "settlements_paid": 0.0,
        "cash_collected": 0.0,
        "digital_collected": 0.0,
        "current_balance_due": round(float(rp.balance_due_to_admin or 0.0), 2) if rp else 0.0,
        "has_activity": False,
        "daily_breakdown": [],
        "rides": [],
        "topup_purchases": [],
    }


def _build_pnl_dataset(db: Session, start_d: date, end_d: date) -> dict:
    """Build complete PKT-aligned Daily P&L and Individual Rider statement dataset."""
    dt_start = datetime.combine(start_d, time.min, tzinfo=PKT_TZ).astimezone(timezone.utc)
    dt_end = datetime.combine(end_d, time.max, tzinfo=PKT_TZ).astimezone(timezone.utc)

    created_bookings = (
        db.query(Booking)
        .filter(Booking.created_at >= dt_start, Booking.created_at <= dt_end)
        .all()
    )
    completed = (
        db.query(Booking)
        .options(joinedload(Booking.customer), joinedload(Booking.rider))
        .filter(
            Booking.status == "completed",
            func.coalesce(Booking.completed_at, Booking.created_at) >= dt_start,
            func.coalesce(Booking.completed_at, Booking.created_at) <= dt_end,
        )
        .order_by(func.coalesce(Booking.completed_at, Booking.created_at).desc(), Booking.id.desc())
        .all()
    )
    cancelled = [b for b in created_bookings if b.status == "cancelled"]

    expenses = (
        db.query(AdminExpense)
        .filter(AdminExpense.expense_date >= start_d, AdminExpense.expense_date <= end_d)
        .order_by(AdminExpense.expense_date.desc(), AdminExpense.id.desc())
        .all()
    )
    settlements = (
        db.query(LedgerEntry)
        .options(joinedload(LedgerEntry.rider))
        .filter(
            LedgerEntry.entry_type == "settlement_to_admin",
            LedgerEntry.created_at >= dt_start,
            LedgerEntry.created_at <= dt_end,
        )
        .order_by(LedgerEntry.created_at.desc(), LedgerEntry.id.desc())
        .all()
    )
    approved_topups = (
        db.query(RiderTopupRequest)
        .options(joinedload(RiderTopupRequest.rider))
        .filter(
            RiderTopupRequest.status == "approved",
            func.coalesce(RiderTopupRequest.reviewed_at, RiderTopupRequest.created_at) >= dt_start,
            func.coalesce(RiderTopupRequest.reviewed_at, RiderTopupRequest.created_at) <= dt_end,
        )
        .order_by(
            func.coalesce(RiderTopupRequest.reviewed_at, RiderTopupRequest.created_at).desc(),
            RiderTopupRequest.id.desc(),
        )
        .all()
    )
    rewarded_referrals = (
        db.query(ReferralRecord)
        .filter(
            ReferralRecord.status == "rewarded",
            func.coalesce(ReferralRecord.rewarded_at, ReferralRecord.created_at) >= dt_start,
            func.coalesce(ReferralRecord.rewarded_at, ReferralRecord.created_at) <= dt_end,
        )
        .all()
    )

    gross_gmv = round(sum(float(b.final_fare or 0.0) for b in completed), 2)
    total_distance_km = round(sum(float(b.distance_km or 0.0) for b in completed), 2)
    admin_commission = round(sum(float(b.commission_amount or 0.0) for b in completed), 2)
    rider_net = round(sum(float(b.rider_earning or 0.0) for b in completed), 2)
    wait_minutes_total = sum(int(b.wait_minutes or 0) for b in completed)
    wait_charges_total = round(sum(float(b.wait_charge or 0.0) for b in completed), 2)
    cash_by_riders = round(sum(float(b.final_fare or 0.0) for b in completed if b.payment_collector == "rider"), 2)
    digital_by_admin = round(sum(float(b.final_fare or 0.0) for b in completed if b.payment_collector == "admin"), 2)
    settlements_collected = round(sum(float(s.amount or 0.0) for s in settlements), 2)
    topup_collected = round(sum(float(t.amount or 0.0) for t in approved_topups), 2)
    gross_admin_income = round(admin_commission + topup_collected, 2)
    total_expenses = round(sum(float(e.amount or 0.0) for e in expenses), 2)
    net_profit = round(gross_admin_income - total_expenses, 2)
    referral_discounts_given = round(
        sum(float(b.discount_amount or 0.0) for b in completed if (b.promo_code or "").startswith("REF-")),
        2,
    )
    referral_bonus_rides = sum(int(r.reward_rides or 0) for r in rewarded_referrals)
    referral_credit_rewards = round(
        sum(float(r.reward_amount or 0.0) for r in rewarded_referrals if r.reward_type == "discount_credit"),
        2,
    )

    # Service breakdown including KM and Rider Earning
    svc_map = defaultdict(
        lambda: {"service_type": "", "trips": 0, "total_km": 0.0, "gross_fare": 0.0, "rider_earning": 0.0, "admin_profit": 0.0}
    )
    for b in completed:
        row = svc_map[b.service_type]
        row["service_type"] = b.service_type
        row["trips"] += 1
        row["total_km"] = round(row["total_km"] + float(b.distance_km or 0.0), 2)
        row["gross_fare"] = round(row["gross_fare"] + float(b.final_fare or 0.0), 2)
        row["rider_earning"] = round(row["rider_earning"] + float(b.rider_earning or 0.0), 2)
        row["admin_profit"] = round(row["admin_profit"] + float(b.commission_amount or 0.0), 2)

    # Daily P&L Breakdown (PKT dates) combining Rides, App Fees, Expenses, and Settlements
    day_map: dict[str, dict] = {}

    def _day(d_str: str) -> dict:
        if d_str not in day_map:
            day_map[d_str] = _new_daily_bucket(d_str)
        return day_map[d_str]

    rider_profiles = {
        rp.user_id: rp
        for rp in db.query(RiderProfile)
        .options(
            joinedload(RiderProfile.user),
            defer(RiderProfile.rider_photo),
            defer(RiderProfile.vehicle_photo),
            defer(RiderProfile.cnic_front_photo),
            defer(RiderProfile.cnic_back_photo),
        )
        .all()
    }

    rider_stats: dict[int, dict] = {
        rid: _new_rider_bucket(rid, rp, rp.user)
        for rid, rp in rider_profiles.items()
    }
    rider_daily: dict[int, dict[str, dict]] = defaultdict(dict)

    def _rider(rid: int, user: Optional[User] = None) -> dict:
        if rid not in rider_stats:
            rider_stats[rid] = _new_rider_bucket(rid, rider_profiles.get(rid), user)
        return rider_stats[rid]

    def _rider_day(rid: int, d_str: str) -> dict:
        if d_str not in rider_daily[rid]:
            rider_daily[rid][d_str] = {
                "date": d_str,
                "trips": 0,
                "total_km": 0.0,
                "gross_fare": 0.0,
                "rider_earning": 0.0,
                "commission": 0.0,
                "app_fee_paid": 0.0,
                "settlements_paid": 0.0,
            }
        return rider_daily[rid][d_str]

    for b in completed:
        evt_pkt = _to_pkt_dt(b.completed_at or b.created_at)
        d_str = evt_pkt.date().isoformat()
        km = round(float(b.distance_km or 0.0), 2)
        fare = round(float(b.final_fare or 0.0), 2)
        comm = round(float(b.commission_amount or 0.0), 2)
        earn = round(float(b.rider_earning or 0.0), 2)
        w_min = int(b.wait_minutes or 0)
        w_chg = round(float(b.wait_charge or 0.0), 2)

        d_row = _day(d_str)
        d_row["trips"] += 1
        d_row["total_km"] = round(d_row["total_km"] + km, 2)
        d_row["gross_fare"] = round(d_row["gross_fare"] + fare, 2)
        d_row["rider_earning"] = round(d_row["rider_earning"] + earn, 2)
        d_row["admin_commission"] = round(d_row["admin_commission"] + comm, 2)

        if b.rider_id:
            rs = _rider(b.rider_id, b.rider)
            rs["trips"] += 1
            rs["total_km"] = round(rs["total_km"] + km, 2)
            rs["wait_minutes"] += w_min
            rs["wait_charge"] = round(rs["wait_charge"] + w_chg, 2)
            rs["gross_fare"] = round(rs["gross_fare"] + fare, 2)
            rs["commission"] = round(rs["commission"] + comm, 2)
            rs["rider_earning"] = round(rs["rider_earning"] + earn, 2)
            if b.payment_collector == "admin":
                rs["digital_collected"] = round(rs["digital_collected"] + fare, 2)
            else:
                rs["cash_collected"] = round(rs["cash_collected"] + fare, 2)

            rd = _rider_day(b.rider_id, d_str)
            rd["trips"] += 1
            rd["total_km"] = round(rd["total_km"] + km, 2)
            rd["gross_fare"] = round(rd["gross_fare"] + fare, 2)
            rd["rider_earning"] = round(rd["rider_earning"] + earn, 2)
            rd["commission"] = round(rd["commission"] + comm, 2)

            rs["rides"].append(
                {
                    "id": b.id,
                    "booking_code": b.booking_code,
                    "date_pkt": d_str,
                    "datetime_pkt": evt_pkt.strftime("%Y-%m-%d %I:%M %p PKT"),
                    "service_type": b.service_type,
                    "customer_name": b.customer.full_name if b.customer else "",
                    "pickup_zone": b.pickup_zone,
                    "drop_zone": b.drop_zone,
                    "distance_km": km,
                    "wait_minutes": w_min,
                    "wait_charge": w_chg,
                    "final_fare": fare,
                    "rider_earning": earn,
                    "commission_amount": comm,
                    "payment_method": b.payment_method,
                    "payment_collector": b.payment_collector,
                }
            )

    topup_purchases = []
    for t in approved_topups:
        evt_pkt = _to_pkt_dt(t.reviewed_at or t.created_at)
        d_str = evt_pkt.date().isoformat()
        amt = round(float(t.amount or 0.0), 2)
        rp = rider_profiles.get(t.rider_id)
        r_name = t.rider.full_name if t.rider else f"Rider #{t.rider_id}"
        plate = rp.bike_plate if rp else ""

        t_item = {
            "id": t.id,
            "rider_id": t.rider_id,
            "rider_name": r_name,
            "bike_plate": plate,
            "amount": amt,
            "rides_requested": int(t.rides_requested or 0),
            "payment_channel": t.payment_channel,
            "reference_no": t.reference_no or "",
            "date_pkt": d_str,
            "datetime_pkt": evt_pkt.strftime("%Y-%m-%d %I:%M %p PKT"),
        }
        topup_purchases.append(t_item)

        d_row = _day(d_str)
        d_row["app_fee_income"] = round(d_row["app_fee_income"] + amt, 2)
        d_row["topup_count"] += 1
        d_row["topup_items"].append(
            {
                "id": t.id,
                "rider_name": r_name,
                "amount": amt,
                "rides_requested": int(t.rides_requested or 0),
                "payment_channel": t.payment_channel,
            }
        )

        rs = _rider(t.rider_id, t.rider)
        rs["app_fee_paid"] = round(rs["app_fee_paid"] + amt, 2)
        rs["topup_count"] += 1
        rs["topup_purchases"].append(t_item)
        rd = _rider_day(t.rider_id, d_str)
        rd["app_fee_paid"] = round(rd["app_fee_paid"] + amt, 2)

    expenses_list = []
    exp_cat = defaultdict(float)
    for e in expenses:
        d_str = e.expense_date.isoformat()
        amt = round(float(e.amount or 0.0), 2)
        exp_cat[e.category] = round(exp_cat[e.category] + amt, 2)
        e_item = {
            "id": e.id,
            "expense_date": d_str,
            "title": e.title,
            "category": e.category,
            "amount": amt,
            "note": e.note or "",
        }
        expenses_list.append(e_item)
        d_row = _day(d_str)
        d_row["expenses"] = round(d_row["expenses"] + amt, 2)
        d_row["expense_items"].append(e_item)

    for s in settlements:
        d_str = _to_pkt_date(s.created_at).isoformat()
        amt = round(float(s.amount or 0.0), 2)
        d_row = _day(d_str)
        d_row["settlements_collected"] = round(d_row["settlements_collected"] + amt, 2)
        if s.rider_id:
            rs = _rider(s.rider_id, s.rider)
            rs["settlements_paid"] = round(rs["settlements_paid"] + amt, 2)
            rd = _rider_day(s.rider_id, d_str)
            rd["settlements_paid"] = round(rd["settlements_paid"] + amt, 2)

    for d_row in day_map.values():
        d_row["gross_admin_income"] = round(d_row["admin_commission"] + d_row["app_fee_income"], 2)
        d_row["net_balance"] = round(d_row["gross_admin_income"] - d_row["expenses"], 2)

    daily_trend = sorted(day_map.values(), key=lambda x: x["date"], reverse=True)

    rider_list = []
    for rid, rs in rider_stats.items():
        rs["avg_km_per_trip"] = round(rs["total_km"] / rs["trips"], 2) if rs["trips"] else 0.0
        rs["total_admin_from_rider"] = round(rs["commission"] + rs["app_fee_paid"], 2)
        rs["has_activity"] = bool(rs["trips"] > 0 or rs["app_fee_paid"] > 0 or rs["settlements_paid"] > 0)
        rs["daily_breakdown"] = sorted(rider_daily[rid].values(), key=lambda x: x["date"], reverse=True)
        rider_list.append(rs)

    rider_list.sort(
        key=lambda x: (1 if x["has_activity"] else 0, x["total_admin_from_rider"], x["trips"], x["total_km"]),
        reverse=True,
    )

    return {
        "start_date": start_d.isoformat(),
        "end_date": end_d.isoformat(),
        "timezone": "Asia/Karachi (PKT, UTC+5)",
        "summary": {
            "total_bookings": max(len(created_bookings), len(completed)),
            "completed_trips": len(completed),
            "cancelled_trips": len(cancelled),
            "total_distance_km": total_distance_km,
            "gross_gmv": gross_gmv,
            "admin_commission_earned": admin_commission,
            "rider_net_earnings": rider_net,
            "wait_minutes_total": wait_minutes_total,
            "wait_charges_total": wait_charges_total,
            "cash_collected_by_riders": cash_by_riders,
            "digital_collected_by_admin": digital_by_admin,
            "settlements_collected": settlements_collected,
            "topup_collected": topup_collected,
            "topup_count": len(approved_topups),
            "gross_admin_income": gross_admin_income,
            "total_expenses": total_expenses,
            "net_business_profit": net_profit,
            "net_balance": net_profit,
            "is_profit": net_profit >= 0,
            "referral_discounts_given": referral_discounts_given,
            "referral_bonus_rides": referral_bonus_rides,
            "referral_credit_rewards": referral_credit_rewards,
        },
        "service_breakdown": list(svc_map.values()),
        "expense_by_category": [{"category": k, "amount": v} for k, v in exp_cat.items()],
        "daily_trend": daily_trend,
        "rider_performance": rider_list,
        "topup_purchases": topup_purchases,
        "expenses_list": expenses_list,
        "_completed_rows": completed,
    }


@router.get("/pnl")
def get_pnl_report(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    start_d, end_d = _resolve_date_range(start_date, end_date)
    data = _build_pnl_dataset(db, start_d, end_d)
    data.pop("_completed_rows", None)
    return data


@router.get("/export-csv")
def export_pnl_csv(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    report_type: str = Query("rides", pattern="^(rides|daily|riders)$"),
    current_user: User = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    start_d, end_d = _resolve_date_range(start_date, end_date)
    dataset = _build_pnl_dataset(db, start_d, end_d)

    output = io.StringIO()
    writer = csv.writer(output)

    if report_type == "daily":
        writer.writerow(
            [
                "Date (PKT)",
                "Completed Rides",
                "Total Distance (km)",
                "Gross Fare (PKR)",
                "Rider Earning (PKR)",
                "Admin Commission (PKR)",
                "App Fee Income (PKR)",
                "App Fee Purchases",
                "Gross Admin Income (PKR)",
                "Expenses Deducted (PKR)",
                "Net Balance P&L (PKR)",
                "Settlements Collected (PKR)",
                "Deducted Expense Details",
            ]
        )
        for d in dataset["daily_trend"]:
            exp_notes = "; ".join(f"{it['title']} ({it['amount']})" for it in d["expense_items"])
            writer.writerow(
                [
                    d["date"],
                    d["trips"],
                    d["total_km"],
                    d["gross_fare"],
                    d["rider_earning"],
                    d["admin_commission"],
                    d["app_fee_income"],
                    d["topup_count"],
                    d["gross_admin_income"],
                    d["expenses"],
                    d["net_balance"],
                    d["settlements_collected"],
                    exp_notes,
                ]
            )
        filename = f"safargo_daily_pnl_{start_d.isoformat()}_to_{end_d.isoformat()}.csv"
    elif report_type == "riders":
        writer.writerow(
            [
                "Captain Name",
                "Phone",
                "Vehicle Type",
                "Plate",
                "App Fee Exempt",
                "Completed Rides",
                "Total Distance (km)",
                "Avg KM/Ride",
                "Wait Minutes",
                "Wait Charges (PKR)",
                "Gross Fare (PKR)",
                "Rider Net Amount (PKR)",
                "Admin Commission (PKR)",
                "App Fee Purchased (PKR)",
                "Total Admin Revenue (PKR)",
                "Settlements Paid (PKR)",
                "Live Balance Due (PKR)",
            ]
        )
        for r in dataset["rider_performance"]:
            writer.writerow(
                [
                    r["rider_name"],
                    r["phone"],
                    r["vehicle_type"],
                    r["bike_plate"],
                    "Yes" if r["is_topup_exempt"] else "No",
                    r["trips"],
                    r["total_km"],
                    r["avg_km_per_trip"],
                    r["wait_minutes"],
                    r["wait_charge"],
                    r["gross_fare"],
                    r["rider_earning"],
                    r["commission"],
                    r["app_fee_paid"],
                    r["total_admin_from_rider"],
                    r["settlements_paid"],
                    r["current_balance_due"],
                ]
            )
        filename = f"safargo_rider_statement_{start_d.isoformat()}_to_{end_d.isoformat()}.csv"
    else:
        writer.writerow(
            [
                "Booking Code",
                "Date (PKT)",
                "Service",
                "Customer",
                "Rider",
                "Pickup Zone",
                "Drop Zone",
                "Distance (km)",
                "Wait Charge (PKR)",
                "Final Fare (PKR)",
                "Commission Rule",
                "Admin Commission (PKR)",
                "Rider Earning (PKR)",
                "Payment Method",
                "Collected By",
            ]
        )
        for b in dataset["_completed_rows"]:
            writer.writerow(
                [
                    b.booking_code,
                    _to_pkt_dt(b.completed_at or b.created_at).strftime("%Y-%m-%d %H:%M"),
                    b.service_type,
                    b.customer.full_name if b.customer else "",
                    b.rider.full_name if b.rider else "",
                    b.pickup_zone,
                    b.drop_zone,
                    round(float(b.distance_km or 0.0), 2),
                    round(float(b.wait_charge or 0.0), 2),
                    b.final_fare,
                    f"{b.commission_rate_snapshot} ({b.commission_type_snapshot})",
                    b.commission_amount,
                    b.rider_earning,
                    b.payment_method,
                    b.payment_collector,
                ]
            )
        filename = f"safargo_report_{start_d.isoformat()}_to_{end_d.isoformat()}.csv"

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
