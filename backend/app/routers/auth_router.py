from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.auth import create_access_token, get_current_user, hash_password, verify_password
from app.database import get_db
from app.models import MansehraZone, RiderProfile, SystemSetting, User
from app.schemas import LoginRequest, RegisterRequest
from app.services.finance import utcnow
from app.services.media import clean_image_data_uri, get_missing_captain_docs, has_complete_captain_docs

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


def serialize_rider_profile(rp: RiderProfile) -> dict:
    missing_docs = get_missing_captain_docs(rp)
    has_required_docs = len(missing_docs) == 0
    is_verified = bool(rp.is_verified)
    v_status = getattr(rp, "verification_status", None) or (
        "verified" if is_verified else ("pending" if has_required_docs else "incomplete")
    )
    if is_verified:
        v_status = "verified"
    elif not has_required_docs and v_status != "rejected":
        v_status = "incomplete"
    return {
        "id": rp.id,
        "cnic_number": rp.cnic_number,
        "vehicle_type": rp.vehicle_type,
        "bike_model": rp.bike_model,
        "bike_plate": rp.bike_plate,
        "license_no": rp.license_no,
        "zone_name": rp.zone_name,
        "current_lat": rp.current_lat,
        "current_lng": rp.current_lng,
        "location_updated_at": rp.location_updated_at,
        "is_verified": is_verified,
        "verification_status": v_status,
        "verification_note": getattr(rp, "verification_note", None),
        "docs_submitted_at": getattr(rp, "docs_submitted_at", None),
        "has_required_docs": has_required_docs,
        "missing_required_docs": missing_docs,
        "rider_photo": getattr(rp, "rider_photo", None),
        "vehicle_photo": getattr(rp, "vehicle_photo", None),
        "cnic_front_photo": getattr(rp, "cnic_front_photo", None),
        "cnic_back_photo": getattr(rp, "cnic_back_photo", None),
        "is_online": rp.is_online,
        "credit_limit": rp.credit_limit,
        "balance_due_to_admin": rp.balance_due_to_admin,
        "topup_wallet_balance": float(getattr(rp, "topup_wallet_balance", 0.0) or 0.0),
        "remaining_paid_rides": int(getattr(rp, "remaining_paid_rides", 0) or 0),
        "topup_per_ride_fee": float(getattr(rp, "topup_per_ride_fee", 10.0) or 10.0),
        "total_topups_paid": float(getattr(rp, "total_topups_paid", 0.0) or 0.0),
        "is_topup_exempt": bool(getattr(rp, "is_topup_exempt", False)),
        "custom_commission_type": rp.custom_commission_type,
        "custom_commission_value": rp.custom_commission_value,
        "total_trips": rp.total_trips,
        "total_gross_collected": rp.total_gross_collected,
        "total_net_earned": rp.total_net_earned,
        "total_commission_generated": rp.total_commission_generated,
        "total_settled_to_admin": rp.total_settled_to_admin,
        "rating_avg": rp.rating_avg,
    }


def serialize_user(user: User) -> dict:
    return {
        "id": user.id,
        "full_name": user.full_name,
        "phone": user.phone,
        "email": user.email,
        "role": user.role,
        "is_active": user.is_active,
        "referral_code": getattr(user, "referral_code", None),
        "referred_by_user_id": getattr(user, "referred_by_user_id", None),
        "referral_discount_balance": round(float(getattr(user, "referral_discount_balance", 0.0) or 0.0), 2),
        "pending_cancellation_fee": round(float(getattr(user, "pending_cancellation_fee", 0.0) or 0.0), 2),
        "created_at": user.created_at,
        "rider_profile": serialize_rider_profile(user.rider_profile) if user.rider_profile else None,
    }


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, db: Session = Depends(get_db)):
    clean_phone = payload.phone.strip()
    if db.query(User).filter(User.phone == clean_phone).first():
        raise HTTPException(status_code=400, detail="Phone number is already registered")
    if payload.email and db.query(User).filter(User.email == payload.email.strip()).first():
        raise HTTPException(status_code=400, detail="Email is already registered")
    if payload.role == "rider" and not payload.bike_plate:
        raise HTTPException(status_code=400, detail="Vehicle number plate is required for Captain registration")

    rider_photo = clean_image_data_uri(payload.rider_photo) or None
    vehicle_photo = clean_image_data_uri(payload.vehicle_photo) or None
    cnic_front_photo = clean_image_data_uri(payload.cnic_front_photo) or None
    cnic_back_photo = clean_image_data_uri(payload.cnic_back_photo) or None

    from app.services.referral import apply_referral_code_for_user, generate_unique_referral_code

    user = User(
        full_name=payload.full_name.strip(),
        phone=clean_phone,
        email=payload.email.strip() if payload.email else None,
        password_hash=hash_password(payload.password),
        role=payload.role,
        is_active=True,
        referral_code=generate_unique_referral_code(db, payload.full_name),
    )
    db.add(user)
    db.flush()

    if payload.role == "rider":
        cap_setting = db.query(SystemSetting).filter(SystemSetting.key == "default_credit_limit").first()
        credit_limit = float(cap_setting.value) if cap_setting else 1500.0
        z = db.query(MansehraZone).filter(MansehraZone.name == (payload.zone_name or "Main Bazar / Lari Adda")).first()
        vtype = payload.vehicle_type or (
            "car"
            if payload.bike_model
            and any(w in payload.bike_model.lower() for w in ("alto", "corolla", "civic", "mehran", "cultus", "car", "vitz", "wagon", "hiace"))
            else "bike"
        )
        has_docs = bool(
            rider_photo
            and vehicle_photo
            and cnic_front_photo
            and cnic_back_photo
            and (payload.cnic_number or "").strip()
            and (payload.bike_model or ("Suzuki Alto" if vtype == "car" else "Honda CD-70")).strip()
            and payload.bike_plate.strip()
        )
        rp = RiderProfile(
            user_id=user.id,
            cnic_number=payload.cnic_number,
            vehicle_type=vtype,
            bike_model=payload.bike_model or ("Suzuki Alto" if vtype == "car" else "Honda CD-70"),
            bike_plate=payload.bike_plate.strip().upper(),
            license_no=payload.license_no,
            zone_name=payload.zone_name or "Main Bazar / Lari Adda",
            current_lat=z.lat if z else 34.3335,
            current_lng=z.lng if z else 73.1995,
            rider_photo=rider_photo,
            vehicle_photo=vehicle_photo,
            cnic_front_photo=cnic_front_photo,
            cnic_back_photo=cnic_back_photo,
            is_verified=False,
            verification_status="pending" if has_docs else "incomplete",
            docs_submitted_at=utcnow() if has_docs else None,
            is_online=False,
            credit_limit=credit_limit,
            topup_wallet_balance=0.0,
            remaining_paid_rides=0,
            topup_per_ride_fee=10.0,
            total_topups_paid=0.0,
            is_topup_exempt=False,
        )
        db.add(rp)
        db.flush()

    if payload.referral_code and payload.referral_code.strip():
        try:
            apply_referral_code_for_user(db, user, payload.referral_code, commit=False)
        except HTTPException:
            db.rollback()
            raise

    db.commit()
    db.refresh(user)

    try:
        from app.services.discord_notify import notify_admin_discord_new_signup

        notify_admin_discord_new_signup(
            db,
            user,
            rider_profile=user.rider_profile,
            added_by_admin=False,
            referral_code_used=payload.referral_code.strip().upper() if payload.referral_code else None,
        )
    except Exception:
        pass

    token = create_access_token(user)
    return {"access_token": token, "token_type": "bearer", "user": serialize_user(user)}


@router.post("/login")
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    identifier = payload.phone_or_email.strip()
    user = (
        db.query(User)
        .filter((User.phone == identifier) | (User.email == identifier))
        .first()
    )
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid phone/email or password")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="This account has been deactivated by Admin")

    token = create_access_token(user)
    return {"access_token": token, "token_type": "bearer", "user": serialize_user(user)}


@router.get("/me")
def me(current_user: User = Depends(get_current_user)):
    return {"user": serialize_user(current_user)}
