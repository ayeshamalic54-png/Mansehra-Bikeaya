from datetime import date, timedelta
from sqlalchemy.orm import Session
from app.auth import hash_password
from app.models import (
    AdminExpense,
    AppRelease,
    Booking,
    LedgerEntry,
    MansehraZone,
    PricingRule,
    PromoCode,
    RiderProfile,
    SystemSetting,
    User,
)
from app.services.finance import complete_booking_and_post_ledger, utcnow
from app.services.referral import backfill_missing_referral_codes


def seed_initial_data(db: Session) -> None:
    # 1. Full City & Intercity Hubs / Zones (idempotent by zone name + coordinate backfill)
    zone_specs = [
        # --- Mansehra City Core, Popular Chowks, Roads, Colonies & Nearby Baidra/Surroundings ---
        ("Main Bazar / Lari Adda", "City Core · Lari Adda", 1.0, 0, 34.3335, 73.1995),
        ("Abbottabad Road", "Link Road · Old Commercial", 2.5, 0, 34.324470, 73.202414),
        ("Ghazikot Township", "Colony · Planned Sector", 3.5, 0, 34.3168, 73.1920),
        ("Shinkiari Road", "Main Road · Siran Link", 3.0, 0, 34.337485, 73.194661),
        ("College Doraha", "Education Hub · Colleges", 2.0, 0, 34.3375, 73.1945),
        ("Kaghan Colony", "Colony · Residential", 3.5, 0, 34.3395, 73.2090),
        ("Channai", "Nearby Area · Suburb", 4.5, 10, 34.3490, 73.1865),
        ("King Abdullah Hospital", "Hospital · KATH DHQ", 2.5, 0, 34.3275, 73.1975),
        ("Hazara University (Dhodial)", "University · Campus Gate", 11.0, 30, 34.420207, 73.251478),
        ("Baffa Town", "Nearby Town · Baffa", 12.5, 40, 34.436526, 73.219053),
        ("Mansehra — Punjab Chowk", "Chowk · KKH & Jail Rd", 1.5, 0, 34.328548, 73.188513),
        ("Mansehra — Baidra Chowk", "Chowk · Baidra Rd & KKH", 2.0, 0, 34.334342, 73.187789),
        ("Mansehra — Baidra Village (West Baidra Rd)", "Nearby Area · West Baidra", 6.5, 10, 34.334822, 73.122213),
        ("Mansehra — Chitti Dheri", "Nearby Area · Baidra Link", 4.0, 0, 34.333800, 73.169500),
        ("Mansehra — Dhangri Chowk", "Chowk · Main KKH (N-35)", 1.8, 0, 34.325215, 73.191734),
        ("Mansehra — Safdar Chowk", "Chowk · Banks & Plazas", 1.5, 0, 34.330300, 73.188400),
        ("Mansehra — Shahnawaz Chowk", "Chowk · Mohalla Saienabad", 2.0, 0, 34.340333, 73.196527),
        ("Mansehra — Chowk Khatm-e-Nabuwat", "Chowk · Kashmir Road", 1.5, 0, 34.333848, 73.201123),
        ("Mansehra — Main Chowk Bazar", "Chowk · Main Bazaar", 1.0, 0, 34.330769, 73.201234),
        ("Mansehra — Pakhwal Chowk", "Chowk · Madina Colony Link", 2.0, 0, 34.323885, 73.194572),
        ("Mansehra — Pakhwalan (Pakhwal Chowk)", "Colony · Inside Pakhwal Chowk", 2.2, 0, 34.321500, 73.191200),
        ("Mansehra — Potha (Pakhwal / Ghazikot)", "Nearby Area · Near Pakhwal Chowk", 3.5, 0, 34.300000, 73.200000),
        ("Mansehra — Pakhwal Village (Pakhwal Rd)", "Nearby Area · Pakhwal Rd", 5.5, 10, 34.290320, 73.132070),
        ("Mansehra — Township Bypass Chowk", "Chowk · KKH & Ghazikot", 3.5, 0, 34.313611, 73.210442),
        ("Mansehra — Phagla Chowk (N-15)", "Chowk · N-15 Junction", 13.0, 40, 34.407260, 73.308950),
        ("Mansehra — Karakoram Highway (KKH / N-35)", "Highway · Shahrah-e-Resham", 2.0, 0, 34.323739, 73.194892),
        ("Mansehra — Hazara Motorway (M-15 / E-35)", "Interchange · Baidra M-15", 4.5, 0, 34.332531, 73.156787),
        ("Mansehra — Naran–Jalkhad Road (N-15)", "Highway · Kaghan Exit", 4.0, 0, 34.346063, 73.220614),
        ("Mansehra — Mansehra Bypass Road", "Bypass Road · Ghazikot–KKH", 3.5, 0, 34.330582, 73.218097),
        ("Mansehra — Kashmir Road", "Main Road · Muzaffarabad Exit", 2.0, 0, 34.336118, 73.203858),
        ("Mansehra — Safdar Road / Dab No. 1", "City Road · Dab No. 1 & OPF", 1.5, 0, 34.332400, 73.190800),
        ("Mansehra — Pakhwal Road", "Link Road · Chehra–Madina", 2.5, 0, 34.316127, 73.190583),
        ("Mansehra — Baidra Road", "Main Road · Baidra Interchange", 2.0, 0, 34.333692, 73.193222),
        ("Mansehra — Jail Road", "City Road · District Jail", 1.5, 0, 34.331800, 73.192000),
        ("Mansehra — Chinar Road", "City Road · Androon City", 2.0, 0, 34.343498, 73.202521),
        ("Mansehra — Chakia Road", "City Road · Chakia", 2.0, 0, 34.326808, 73.209648),
        ("Mansehra — Oghi Road", "Main Road · Bherkund Side", 4.5, 0, 34.365902, 73.195165),
        ("Mansehra — Nogazia Chowk", "Chowk · City Core", 1.5, 0, 34.3270, 73.1930),
        ("Mansehra — Kachehri / Tehsil Road", "City Road · Courts & Tehsil", 1.5, 0, 34.3352, 73.1978),
        ("Mansehra — Zafar Road / Pehlwan Bagh", "City Road · Central Market", 2.0, 0, 34.3315, 73.1955),
        ("Mansehra — General Bus Stand / Faisal Movers", "Terminal · KKH Adda", 2.5, 0, 34.348938, 73.200014),
        ("Mansehra — Sabzi Mandi / GT Bypass", "Market · Sabzi Mandi", 3.5, 0, 34.348123, 73.198128),
        ("Mansehra — Paracha Mall / KKH", "Market · Plazas & Brands", 1.5, 0, 34.329100, 73.189000),
        ("Mansehra — Chehra Bazar", "Market · Chehra Bazar", 2.0, 0, 34.320800, 73.192800),
        ("Mansehra — Madina Colony / Dab No. 2", "Colony · Dab No. 2", 2.5, 0, 34.318579, 73.196106),
        ("Mansehra — Faisal Colony", "Colony · Residential", 2.2, 0, 34.321036, 73.204666),
        ("Mansehra — Data Bypass / Chakal", "Colony · South Bypass", 4.0, 0, 34.3125, 73.2085),
        ("Mansehra — Mohalla Saienabad", "Colony · Mohalla Saienabad", 2.0, 0, 34.339100, 73.197200),
        ("Mansehra — Muftiabad / Shahrah-e-Resham", "Colony · Muftiabad", 2.5, 0, 34.3390, 73.1998),
        ("Mansehra — Mohalla Akhtarabad / Goharabad", "Colony · City Mohalla", 1.5, 0, 34.332100, 73.203500),
        ("Mansehra — Nogazi / Bherkund Road", "Nearby Area · Nogazi Side", 5.0, 10, 34.3545, 73.1755),
        ("Mansehra — Khaki Road / Kotli Bala", "Nearby Area · West Suburb", 5.5, 15, 34.3580, 73.1620),
        ("Mansehra — Khaki", "Nearby Area · Oghi–Khaki", 9.5, 25, 34.408073, 73.128441),
        ("Mansehra — Bherkund", "Nearby Area · Siran / Oghi Rd", 7.5, 15, 34.393679, 73.157155),
        ("Mansehra — Labarkot", "Nearby Area · Labarkot", 4.5, 10, 34.361027, 73.234714),
        ("Mansehra — Labarkot / Chakia", "Colony · Chakia & Labarkot", 4.5, 10, 34.3110, 73.1835),
        ("Mansehra — Dhangri / KKH", "Chowk · Dhangri KKH", 2.0, 0, 34.325215, 73.191734),
        ("Mansehra — Safada / Atter Shisha", "Nearby Area · N-15 North", 8.5, 25, 34.393714, 73.309240),
        ("Mansehra — Dhodial Town", "Nearby Town · Dhodial", 11.5, 30, 34.434450, 73.256177),
        ("Mansehra — Qalandarabad", "Nearby Town · KKH South", 12.0, 40, 34.2740, 73.2290),
        ("Mansehra — Shinkiari Town", "Mansehra Tehsil", 18.0, 60, 34.4620, 73.2685),
        ("Mansehra — Pakhal / Chattar Plain / Battal", "Mansehra North", 28.0, 90, 34.5810, 73.1535),
        ("Mansehra — Oghi / Susal Gali", "Mansehra Tehsil", 36.0, 120, 34.5020, 73.0120),
        ("Mansehra — Balakot / Garhi Habibullah", "Mansehra / Kaghan", 40.0, 150, 34.5480, 73.3525),
        ("Mansehra — Lassan Nawab", "Mansehra Tehsil", 16.0, 50, 34.3740, 73.0580),
        # --- Abbottabad City, Chowks, Roads, Cantt & Surrounding ---
        ("Abbottabad (City / Fawara Chowk)", "Intercity Hub · Chowk", 25.0, 100, 34.1495, 73.2145),
        ("Abbottabad — Main Bazar / Sabzi Mandi", "Abbottabad Core · Market", 1.5, 0, 34.1465, 73.2125),
        ("Abbottabad — Supply Bazar", "Abbottabad Core · Market", 2.0, 0, 34.1558, 73.2185),
        ("Abbottabad — Cantt / Mall Road / Lady Garden", "Abbottabad Cantt · Road", 2.5, 0, 34.1518, 73.2195),
        ("Abbottabad — General Bus Stand / Nawanshehr Adda", "Abbottabad Transit Hub", 3.5, 0, 34.1615, 73.2290),
        ("Abbottabad — Mandian / KKH", "Abbottabad Commercial", 4.0, 0, 34.193983, 73.236134),
        ("Abbottabad — Ayub Medical Complex (AMC)", "Abbottabad Medical", 4.5, 0, 34.1982, 73.2375),
        ("Abbottabad — Jinnahabad", "Abbottabad Residential", 5.0, 0, 34.1815, 73.2412),
        ("Abbottabad — PMA Kakul Road / Kakul", "Abbottabad Cantt / PMA", 6.0, 10, 34.1795, 73.2575),
        ("Abbottabad — Mirpur / Sarban", "Abbottabad Residential", 5.5, 0, 34.1905, 73.2205),
        ("Abbottabad — Nawan Shehr", "Abbottabad East", 5.0, 0, 34.1655, 73.2470),
        ("Abbottabad — Kehal / Sarbhana Road", "Abbottabad Core", 2.5, 0, 34.1395, 73.2215),
        ("Abbottabad — Malikpura / Habibullah Colony", "Abbottabad Residential", 3.0, 0, 34.1438, 73.2045),
        ("Abbottabad — Bilal Town / Salhad", "Abbottabad South", 5.5, 10, 34.1225, 73.2015),
        ("Abbottabad — COMSATS University / Tobe Camp", "Abbottabad Education", 7.0, 15, 34.1975, 73.2435),
        ("Abbottabad — Sethi Masjid / Eidgah Road", "Abbottabad Core", 2.0, 0, 34.1492, 73.2102),
        ("Abbottabad — Muslimabad / Banda Pir Khan", "Abbottabad North", 6.5, 10, 34.1705, 73.2255),
        ("Abbottabad — Sheikhulbandi", "Abbottabad Residential", 4.5, 0, 34.1445, 73.2315),
        ("Abbottabad — Kalapul / Link Road", "Abbottabad Commercial", 3.0, 0, 34.1705, 73.2265),
        ("Abbottabad — Ilyasi Masjid / Thandiani Road", "Abbottabad Hills", 6.0, 15, 34.1685, 73.2555),
        ("Abbottabad — Shimla Hill / Pine View Road", "Abbottabad Hills", 3.5, 0, 34.1565, 73.2090),
        ("Abbottabad — Dhamtour / Murree Road", "Abbottabad East", 8.0, 20, 34.1325, 73.2595),
        ("Abbottabad — Havelian Town", "Abbottabad Tehsil", 15.0, 50, 34.096989, 73.166275),
        ("Abbottabad — Nathia Gali / Dunga Gali", "Galyat Hills", 34.0, 150, 34.0728, 73.3812),
        # --- Haripur City, Chowks, Roads & Industrial Areas ---
        ("Haripur (City / GT Road)", "Intercity Hub · GT Road", 60.0, 200, 33.994489, 72.933174),
        ("Haripur — Siddique-e-Akbar Chowk / Bazar", "Haripur Chowk & Market", 1.5, 0, 33.994489, 72.933174),
        ("Haripur — Khalabat Township", "Haripur Residential", 4.0, 0, 34.019752, 72.909580),
        ("Haripur — Sarai Saleh", "Haripur Commercial", 5.5, 10, 33.983771, 72.986890),
        ("Haripur — Shah Maqsood Interchange (M-15)", "Haripur Motorway Hub", 10.5, 20, 33.986098, 73.039601),
        ("Haripur — Hattar Industrial Estate", "Haripur Industrial", 14.0, 30, 33.891435, 72.837762),
        ("Haripur — Khanpur Road", "Haripur Link Road", 9.0, 20, 33.926870, 72.907224),
        ("Haripur — Kot Najibullah", "Haripur Surrounding Area", 9.5, 20, 33.934329, 72.855646),
        ("Haripur — Ghazi / Tarbela Dam Road", "Haripur Tehsil", 28.0, 80, 34.017903, 72.655598),
        # --- Battagram, Islamabad Airport & Motorway Hubs ---
        ("Battagram (City Center)", "Intercity Hub", 65.0, 250, 34.6775, 73.0255),
        ("Islamabad Airport (New IIA)", "Airport Transfer", 125.0, 500, 33.551533, 72.825606),
        ("Islamabad Airport — Kashmir / Srinagar Hwy (Golra Morr)", "Islamabad Corridor", 110.0, 350, 33.624796, 72.971498),
        ("Islamabad Airport — Zero Point / G-7", "Islamabad Center", 115.0, 400, 33.694332, 73.065438),
        ("Islamabad Airport — Fateh Jang Motorway Link", "Motorway Hub", 120.0, 400, 33.567118, 72.642344),
        ("Islamabad Airport — Taxila / Wah Cantt GT Road", "Intercity Corridor", 95.0, 300, 33.742279, 72.814520),
    ]
    stale_placeholder_coords = {
        "Abbottabad Road": (34.3245, 73.2040),
        "Shinkiari Road": (34.3440, 73.2030),
        "Mansehra — Kashmir Road": (34.3360, 73.2035),
        "Mansehra — Safdar Road / Dab No. 1": (34.3342, 73.2016),
        "Mansehra — Pakhwal Chowk": (34.3230, 73.1940),
        "Mansehra — Punjab Chowk": (34.3328, 73.2008),
        "Mansehra — Sabzi Mandi / GT Bypass": (34.3220, 73.1885),
        "Mansehra — Dhangri / KKH": (34.2945, 73.2055),
        "Mansehra — Safada / Atter Shisha": (34.3820, 73.2270),
        "Mansehra — Hazara Motorway (M-15 / E-35)": (34.3062, 73.1913),
        "Mansehra — Baidra Road": (34.3330, 73.1944),
        "Hazara University (Dhodial)": (34.4328, 73.2610),
        "Baffa Town": (34.4368, 73.2255),
        "Abbottabad — Mandian / KKH": (34.1852, 73.2315),
        "Abbottabad — Havelian Town": (34.0535, 73.1595),
        "Haripur (City / GT Road)": (33.9978, 72.9348),
        "Islamabad Airport (New IIA)": (33.5607, 72.8516),
    }
    existing_zones = {z.name: z for z in db.query(MansehraZone).all()}
    new_zones = []
    for z_name, z_tag, z_km, z_sur, z_lat, z_lng in zone_specs:
        if z_name in existing_zones:
            ez = existing_zones[z_name]
            cur_pair = (round(ez.lat, 4), round(ez.lng, 4)) if ez.lat is not None and ez.lng is not None else None
            if ez.lat is None or ez.lng is None or stale_placeholder_coords.get(z_name) == cur_pair:
                ez.lat = z_lat
                ez.lng = z_lng
            if not ez.area_tag:
                ez.area_tag = z_tag
        else:
            new_zones.append(
                MansehraZone(
                    name=z_name,
                    area_tag=z_tag,
                    approx_km_from_center=z_km,
                    surcharge=z_sur,
                    lat=z_lat,
                    lng=z_lng,
                )
            )
    if new_zones:
        db.add_all(new_zones)

    # 2. Pricing & Commission Rules (idempotent by service_type)
    seed_rules = [
        PricingRule(
            service_type="bike_ride",
            display_name="Bike Ride (Sawari)",
            base_fare=100.0,
            per_km_rate=50.0,
            min_fare=100.0,
            commission_type="percent",
            commission_value=15.0,
            peak_multiplier=1.0,
            city_flat_km=0.0,
            city_flat_fare=0.0,
            wait_free_minutes=5,
            wait_charge_per_min=10.0,
        ),
        PricingRule(
            service_type="car_ride",
            display_name="Car Ride (City & Intercity)",
            base_fare=150.0,
            per_km_rate=80.0,
            min_fare=150.0,
            commission_type="percent",
            commission_value=15.0,
            peak_multiplier=1.0,
            city_flat_km=0.0,
            city_flat_fare=0.0,
            wait_free_minutes=5,
            wait_charge_per_min=10.0,
        ),
        PricingRule(
            service_type="parcel",
            display_name="Parcel Delivery",
            base_fare=100.0,
            per_km_rate=50.0,
            min_fare=100.0,
            commission_type="percent",
            commission_value=18.0,
            peak_multiplier=1.0,
            city_flat_km=3.0,
            city_flat_fare=250.0,
            wait_free_minutes=5,
            wait_charge_per_min=10.0,
        ),
        PricingRule(
            service_type="errand",
            display_name="Bazaar Errand",
            base_fare=100.0,
            per_km_rate=30.0,
            min_fare=120.0,
            commission_type="fixed",
            commission_value=40.0,
            peak_multiplier=1.0,
            city_flat_km=0.0,
            city_flat_fare=0.0,
            wait_free_minutes=5,
            wait_charge_per_min=10.0,
        ),
    ]
    existing_rule_types = {row[0] for row in db.query(PricingRule.service_type).all()}
    new_rules = [r for r in seed_rules if r.service_type not in existing_rule_types]
    if new_rules:
        db.add_all(new_rules)

    # 3. System Settings
    default_settings = {
        "business_name": "SafarGo",
        "city": "Hazara & Intercity",
        "office_address": "Main Bazar / Shahrah-e-Resham, Mansehra, KPK",
        "office_hours": "24/7 Dispatch · 8:00 AM – 11:00 PM Office",
        "default_credit_limit": "1500",
        "rider_topup_required": "true",
        "rider_topup_rides_count": "10",
        "rider_topup_package_fee": "100",
        "rider_topup_car_package_fee": "",
        "referral_program_enabled": "true",
        "referral_customer_enabled": "true",
        "referral_captain_enabled": "true",
        "referral_customer_friend_discount": "30",
        "referral_customer_referrer_reward": "30",
        "referral_customer_min_fare": "120",
        "referral_captain_bonus_rides": "5",
        "referral_max_per_user": "20",
        "cancellation_fee_enabled": "true",
        "cancellation_fee_amount": "40",
        "stop_wait_timer_enabled": "true",
        "stop_wait_free_minutes": "2",
        "stop_wait_charge_per_min": "10",
        "notice_customer_enabled": "false",
        "notice_customer_title": "",
        "notice_customer_body": "",
        "notice_customer_theme": "violet",
        "notice_bike_enabled": "false",
        "notice_bike_title": "",
        "notice_bike_body": "",
        "notice_bike_theme": "emerald",
        "notice_car_enabled": "false",
        "notice_car_title": "",
        "notice_car_body": "",
        "notice_car_theme": "sky",
        "support_phone": "+92 300 1111111",
        "support_whatsapp": "+92 300 1111111",
        "emergency_rescue_number": "1122",
        "emergency_police_number": "15",
        "payment_account_title": "SafarGo",
        "payment_easypaisa": "",
        "payment_upaisa": "",
        "payment_jazzcash": "",
        "payment_bank_name": "",
        "payment_bank_account": "",
        "backup_email": "gosafar4@gmail.com",
        "backup_schedule_pkt": "04:00 AM PKT",
    }
    existing_settings = {row[0] for row in db.query(SystemSetting.key).all()}
    new_settings = [SystemSetting(key=k, value=v) for k, v in default_settings.items() if k not in existing_settings]
    if new_settings:
        db.add_all(new_settings)

    # 4. Promo Codes
    if db.query(PromoCode).count() == 0:
        db.add(
            PromoCode(
                code="MANSEHRA20",
                discount_type="fixed",
                discount_value=20.0,
                max_discount=20.0,
                min_fare=120.0,
                is_active=True,
            )
        )

    # 5. App Releases (Download Center entries)
    apk_url = "https://github.com/ayeshamalic54-png/Mansehra-Bikeaya/releases/download/v1.2.0/SafarGo.apk"
    exe_url = "https://github.com/ayeshamalic54-png/Mansehra-Bikeaya/releases/download/v1.2.0/SafarGoDesk.exe"
    if db.query(AppRelease).count() == 0:
        db.add_all(
            [
                AppRelease(
                    platform="android_apk",
                    version="1.2.0",
                    file_name="SafarGo.apk",
                    download_url=apk_url,
                    file_size_mb=4.9,
                    release_notes="Official SafarGo Android app (.apk v1.2.0) with Native GPS Bridge & Mobile Map Fix.",
                    is_latest=True,
                ),
                AppRelease(
                    platform="windows_exe",
                    version="1.2.0",
                    file_name="SafarGoDesk.exe",
                    download_url=exe_url,
                    file_size_mb=16.0,
                    release_notes="Standalone Windows Desktop app (.exe) for SafarGo Admin Dispatch, Settlements & P&L Reports.",
                    is_latest=True,
                ),
            ]
        )
    else:
        for rel in db.query(AppRelease).all():
            if rel.download_url.startswith("#") or rel.version != "1.2.0" or rel.file_name in ("MansehraBikeaya.apk", "MansehraBikeayaDesk.exe"):
                if rel.platform == "android_apk":
                    rel.version = "1.2.0"
                    rel.file_name = "SafarGo.apk"
                    rel.download_url = apk_url
                    rel.file_size_mb = 4.9
                    rel.release_notes = "Official SafarGo Android app (.apk v1.2.0) with Native GPS Bridge & Mobile Map Fix."
                elif rel.platform == "windows_exe":
                    rel.version = "1.2.0"
                    rel.file_name = "SafarGoDesk.exe"
                    rel.download_url = exe_url
                    rel.file_size_mb = 16.0
                    rel.release_notes = "Standalone Windows Desktop app (.exe) for SafarGo Admin Dispatch, Settlements & P&L Reports."

    db.commit()

    # 6. Default Users & Sample Data (only seed once on fresh empty database)
    if db.query(User).count() > 0:
        zone_coords = {z.name: (z.lat, z.lng) for z in db.query(MansehraZone).all()}
        changed = False
        for idx, rp in enumerate(db.query(RiderProfile).all()):
            if rp.current_lat is None or rp.current_lng is None:
                base = zone_coords.get(rp.zone_name, (34.3335, 73.1995))
                if base[0] is not None:
                    rp.current_lat = round(base[0] + (idx % 5) * 0.0018, 6)
                    rp.current_lng = round(base[1] + (idx % 3) * 0.0015, 6)
                    rp.location_updated_at = utcnow()
                    changed = True
        if changed:
            db.commit()
        backfill_missing_referral_codes(db)
        return

    admin = User(
        full_name="Owner Admin (Mansehra)",
        phone="03001111111",
        email="admin@mansehrabikeaya.pk",
        password_hash=hash_password("admin123"),
        role="admin",
        is_active=True,
    )
    db.add(admin)
    db.commit()
    db.refresh(admin)

    rider1 = User(
        full_name="Usman Khan",
        phone="03112222222",
        email="usman.rider@mansehrabikeaya.pk",
        password_hash=hash_password("rider123"),
        role="rider",
        is_active=True,
    )
    db.add(rider1)
    db.commit()
    db.refresh(rider1)
    db.add(
        RiderProfile(
            user_id=rider1.id,
            cnic_number="13503-4821901-1",
            vehicle_type="bike",
            bike_model="Honda CD-70",
            bike_plate="MNA-4821",
            license_no="MNS-DL-2041",
            zone_name="Ghazikot Township",
            current_lat=34.3195,
            current_lng=73.1938,
            location_updated_at=utcnow(),
            is_verified=False,
            verification_status="incomplete",
            is_online=False,
            credit_limit=1500.0,
        )
    )
    db.commit()

    rider2 = User(
        full_name="Bilal Ahmed",
        phone="03123333333",
        email="bilal.rider@mansehrabikeaya.pk",
        password_hash=hash_password("rider123"),
        role="rider",
        is_active=True,
    )
    db.add(rider2)
    db.commit()
    db.refresh(rider2)
    db.add(
        RiderProfile(
            user_id=rider2.id,
            cnic_number="13503-9910421-3",
            vehicle_type="bike",
            bike_model="Honda CG-125",
            bike_plate="MNB-9104",
            license_no="MNS-DL-3192",
            zone_name="Shinkiari Road",
            current_lat=34.3420,
            current_lng=73.2022,
            location_updated_at=utcnow(),
            is_verified=False,
            verification_status="incomplete",
            is_online=False,
            credit_limit=1500.0,
        )
    )
    db.commit()

    rider3 = User(
        full_name="Bilawal Tariq",
        phone="03145555555",
        email="bilawal.car@safargo.pk",
        password_hash=hash_password("rider123"),
        role="rider",
        is_active=True,
    )
    db.add(rider3)
    db.commit()
    db.refresh(rider3)
    db.add(
        RiderProfile(
            user_id=rider3.id,
            cnic_number="13503-7744210-5",
            vehicle_type="car",
            bike_model="Suzuki Alto VXR (AC)",
            bike_plate="MNC-2040",
            license_no="MNS-DL-4810",
            zone_name="Mansehra — Punjab Chowk",
            current_lat=34.3289,
            current_lng=73.1892,
            location_updated_at=utcnow(),
            is_verified=False,
            verification_status="incomplete",
            is_online=False,
            credit_limit=3000.0,
        )
    )
    db.commit()

    customer = User(
        full_name="Hammad Raza",
        phone="03334444444",
        email="hammad@example.pk",
        password_hash=hash_password("user123"),
        role="customer",
        is_active=True,
    )
    db.add(customer)
    db.commit()
    db.refresh(customer)

    # 7. Sample initial bookings & expense on first launch
    b1 = Booking(
        booking_code="MNS-1001",
        customer_id=customer.id,
        rider_id=rider1.id,
        service_type="bike_ride",
        pickup_zone="Main Bazar / Lari Adda",
        pickup_address="Lari Adda Main Gate",
        drop_zone="Ghazikot Township",
        drop_address="Ghazikot Sector B Masjid",
        distance_km=4.0,
        estimated_fare=160.0,
        discount_amount=0.0,
        final_fare=160.0,
        payment_method="cash",
        payment_collector="rider",
        status="assigned",
        assigned_at=utcnow() - timedelta(hours=2),
    )
    db.add(b1)
    db.commit()
    db.refresh(b1)
    complete_booking_and_post_ledger(db, b1, admin)

    b2 = Booking(
        booking_code="MNS-1002",
        customer_id=customer.id,
        rider_id=rider2.id,
        service_type="parcel",
        pickup_zone="Abbottabad Road",
        pickup_address="Zafar Medical Store",
        drop_zone="Kaghan Colony",
        drop_address="House 14, Street 3",
        distance_km=3.5,
        estimated_fare=185.0,
        discount_amount=0.0,
        final_fare=185.0,
        payment_method="cash",
        payment_collector="rider",
        receiver_name="Salman Tariq",
        receiver_phone="03455551122",
        cod_amount=0.0,
        status="assigned",
        assigned_at=utcnow() - timedelta(hours=1),
    )
    db.add(b2)
    db.commit()
    db.refresh(b2)
    complete_booking_and_post_ledger(db, b2, admin)

    b3 = Booking(
        booking_code="MNS-1003",
        customer_id=customer.id,
        rider_id=None,
        service_type="bike_ride",
        pickup_zone="College Doraha",
        pickup_address="Govt Postgraduate College Gate",
        drop_zone="Hazara University (Dhodial)",
        drop_address="Main Admin Block",
        distance_km=10.5,
        estimated_fare=353.0,
        discount_amount=0.0,
        final_fare=353.0,
        payment_method="cash",
        payment_collector="rider",
        status="pending",
        customer_notes="Call on arrival near main gate",
    )
    db.add(b3)
    db.commit()

    db.add(
        AdminExpense(
            title="Mansehra Rider Pamphlets & Stand Stickers",
            category="marketing",
            amount=50.0,
            expense_date=date.today(),
            note="Initial launch print batch",
            recorded_by_id=admin.id,
        )
    )
    db.commit()
    backfill_missing_referral_codes(db)
