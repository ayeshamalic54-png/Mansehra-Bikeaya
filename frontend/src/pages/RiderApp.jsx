import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Bike,
  Car,
  CheckCircle2,
  Clock,
  Download,
  LocateFixed,
  LogOut,
  MapPin,
  Phone,
  Power,
  ShieldCheck,
  Siren,
  Star,
  User,
  Volume2,
  VolumeX,
  Wallet,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { CaptainPhotoUploads } from '../components/CaptainPhotoUploads';
import { CustomerHistoryBadge } from '../components/CustomerHistoryBadge';
import { EmergencySosModal } from '../components/EmergencySosModal';
import { NoticeBoardBanner } from '../components/NoticeBoardBanner';
import { PlacesDirectory } from '../components/PlacesDirectory';
import { ReferralCard } from '../components/ReferralCard';
import { SafarGoMap } from '../components/SafarGoMap';
import { SafarGoPayBox } from '../components/SafarGoPayBox';
import { StatusBadge } from '../components/StatusBadge';
import {
  DIGITAL_PAYMENT_CHANNELS,
  formatPaymentMethodLabel,
  getRidePaymentBadgeState,
} from '../utils/paymentAccounts';
import {
  announceNewBookingVoice,
  isVoiceAlertsEnabled,
  playRideAlertChime,
  requestRideNotificationsPermission,
  setVoiceAlertsEnabled,
  setupGlobalAudioUnlock,
  showBrowserRideNotification,
  speakRideVoiceAlert,
  unlockRideAlertAudio,
} from '../utils/rideAlerts';
import { getReliableDevicePosition, watchReliableDevicePosition } from '../utils/deviceGps';

export function RiderApp({ onOpenDownloads }) {
  const { user, bootstrap, refreshMe, logout } = useAuth();
  const [tab, setTab] = useState('duty'); // duty | active | ledger | profile
  const [availableJobs, setAvailableJobs] = useState([]);
  const [myJobs, setMyJobs] = useState([]);
  const [ledgerData, setLedgerData] = useState({ summary: {}, entries: [], settlement_requests: [], topup_requests: [] });
  const [referralData, setReferralData] = useState(null);
  const [commPayForm, setCommPayForm] = useState({
    amount: '',
    payment_channel: 'easypaisa',
    reference_no: '',
    note: '',
  });
  const [topupForm, setTopupForm] = useState({
    amount: '',
    payment_channel: 'easypaisa',
    reference_no: '',
    note: '',
  });
  const [showOptionalProofInput, setShowOptionalProofInput] = useState(false);
  const [proofDrafts, setProofDrafts] = useState({});
  const [submittingTopup, setSubmittingTopup] = useState(false);
  const [waitDrafts, setWaitDrafts] = useState({});
  const [stopDrafts, setStopDrafts] = useState({});
  const [stopBusyId, setStopBusyId] = useState(null);
  const [stopClockNow, setStopClockNow] = useState(() => Date.now());
  const [offerDrafts, setOfferDrafts] = useState({}); // { [bookingId]: { fare, eta, note } }
  const [includeOtherVehicles, setIncludeOtherVehicles] = useState(false);
  const [profileForm, setProfileForm] = useState({
    full_name: user?.full_name || '',
    vehicle_type: user?.rider_profile?.vehicle_type || 'bike',
    bike_model: user?.rider_profile?.bike_model || '',
    bike_plate: user?.rider_profile?.bike_plate || '',
    cnic_number: user?.rider_profile?.cnic_number || '',
    license_no: user?.rider_profile?.license_no || '',
    zone_name: user?.rider_profile?.zone_name || 'Main Bazar / Lari Adda',
    rider_photo: user?.rider_profile?.rider_photo || '',
    vehicle_photo: user?.rider_profile?.vehicle_photo || '',
    cnic_front_photo: user?.rider_profile?.cnic_front_photo || '',
    cnic_back_photo: user?.rider_profile?.cnic_back_photo || '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [showLocationPicker, setShowLocationPicker] = useState(true);
  const [gpsBanner, setGpsBanner] = useState('');
  const [gpsState, setGpsState] = useState('idle'); // idle | syncing | live | denied | error
  const [liveRideAlert, setLiveRideAlert] = useState(null);
  const [alertsEnabled, setAlertsEnabled] = useState(
    typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted'
  );
  const [voiceEnabled, setVoiceEnabled] = useState(() => isVoiceAlertsEnabled('rider'));
  const seenJobIdsRef = useRef(null);

  useEffect(() => setupGlobalAudioUnlock(), []);
  const [sosModalOpen, setSosModalOpen] = useState(false);
  const [mySosHistory, setMySosHistory] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const policeNumber = bootstrap?.settings?.emergency_police_number || '15';
  const rescueNumber = bootstrap?.settings?.emergency_rescue_number || '1122';

  const rp = user?.rider_profile;
  const isCarCaptain = (rp?.vehicle_type || 'bike') === 'car';
  const topupRequired = String(bootstrap?.settings?.rider_topup_required ?? 'true').toLowerCase() === 'true';
  const topupRidesCount = Math.max(1, Number(bootstrap?.settings?.rider_topup_rides_count || 10));
  const topupCarFeeRaw = bootstrap?.settings?.rider_topup_car_package_fee;
  const topupPackageFee = Math.max(
    1,
    Number(
      isCarCaptain && topupCarFeeRaw !== undefined && String(topupCarFeeRaw).trim() !== ''
        ? topupCarFeeRaw
        : bootstrap?.settings?.rider_topup_package_fee || 100
    )
  );
  const topupPerRideFee = Number((topupPackageFee / topupRidesCount).toFixed(2));
  const remainingPaidRides = Number(ledgerData?.summary?.remaining_paid_rides ?? rp?.remaining_paid_rides ?? 0);
  const topupWalletBalance = Number(ledgerData?.summary?.topup_wallet_balance ?? rp?.topup_wallet_balance ?? 0);
  const isTopupExempt = topupRequired && Boolean(ledgerData?.summary?.is_topup_exempt ?? rp?.is_topup_exempt);
  const topupRequests = ledgerData?.topup_requests || [];
  const pendingTopupRequests = topupRequests.filter((t) => t.status === 'pending');
  const needsTopup = topupRequired && !isTopupExempt && remainingPaidRides <= 0;

  useEffect(() => {
    if (!user) return;
    setProfileForm({
      full_name: user.full_name || '',
      vehicle_type: user.rider_profile?.vehicle_type || 'bike',
      bike_model: user.rider_profile?.bike_model || '',
      bike_plate: user.rider_profile?.bike_plate || '',
      cnic_number: user.rider_profile?.cnic_number || '',
      license_no: user.rider_profile?.license_no || '',
      zone_name: user.rider_profile?.zone_name || 'Main Bazar / Lari Adda',
      rider_photo: user.rider_profile?.rider_photo || '',
      vehicle_photo: user.rider_profile?.vehicle_photo || '',
      cnic_front_photo: user.rider_profile?.cnic_front_photo || '',
      cnic_back_photo: user.rider_profile?.cnic_back_photo || '',
    });
  }, [user?.id, user?.rider_profile?.updated_at, user?.rider_profile?.is_verified]);

  const hasActiveTrip = myJobs.some((j) => ['assigned', 'arrived', 'in_progress'].includes(j.status));

  const loadAll = async (overrideOther = includeOtherVehicles, includeSlow = true) => {
    try {
      const fastReqs = [
        apiRequest(`/api/riders/available-jobs?include_other_vehicles=${overrideOther ? 'true' : 'false'}`),
        apiRequest('/api/bookings/my'),
      ];
      const [avail, mine, ledger, sosRows, refRes] = includeSlow
        ? await Promise.all([
            ...fastReqs,
            apiRequest('/api/riders/ledger'),
            apiRequest('/api/sos/my').catch(() => []),
            apiRequest('/api/referrals/my').catch(() => null),
          ])
        : [...(await Promise.all(fastReqs)), null, null, null];
      const list = avail || [];
      setAvailableJobs(list);
      setMyJobs(mine);
      if (ledger) setLedgerData(ledger);
      if (sosRows !== null) setMySosHistory(sosRows || []);
      if (refRes) setReferralData(refRes);

      if (seenJobIdsRef.current === null) {
        seenJobIdsRef.current = new Set(list.map((j) => j.id));
        const closestExisting = list.find((j) => j.is_closest_captain) || list[0];
        if (closestExisting) {
          setLiveRideAlert(closestExisting);
        }
      } else {
        const brandNew = list.filter((j) => !seenJobIdsRef.current.has(j.id));
        if (brandNew.length > 0) {
          brandNew.forEach((j) => seenJobIdsRef.current.add(j.id));
          const topNew = brandNew.find((j) => j.is_closest_captain) || brandNew[0];
          setLiveRideAlert(topNew);
          playRideAlertChime(topNew.is_closest_captain ? 'closest' : 'captain');
          announceNewBookingVoice(topNew, 'rider');
          showBrowserRideNotification(
            topNew.is_closest_captain
              ? `CLOSEST RIDE (${topNew.captain_distance_km ?? ''} km away)!`
              : `New SafarGo Request ${topNew.booking_code}`,
            `${topNew.pickup_zone} → ${topNew.drop_zone} · Offer Rs. ${topNew.final_fare}`,
            `rider-job-${topNew.id}`
          );
        } else {
          setLiveRideAlert((prev) => {
            if (!prev) return null;
            return list.find((j) => j.id === prev.id) || null;
          });
        }
      }
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    loadAll(includeOtherVehicles, true);
    let tick = 0;
    const intervalMs = rp?.is_online || hasActiveTrip ? 5000 : 30000;
    const timer = setInterval(() => {
      if (document.hidden) return;
      tick += 1;
      const includeSlow = tab === 'ledger' ? tick % 3 === 0 : tick % 6 === 0;
      loadAll(includeOtherVehicles, includeSlow);
    }, intervalMs);
    const onVisible = () => {
      if (!document.hidden) loadAll(includeOtherVehicles, true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [includeOtherVehicles, rp?.is_online, hasActiveTrip, tab]);

  const pushRiderLocation = async (lat, lng, source = 'live') => {
    try {
      const res = await apiRequest('/api/riders/location', {
        method: 'POST',
        body: { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) },
      });
      await refreshMe();
      setGpsState('live');
      const resolvedLabel = res?.zone_name || 'Live GPS';
      const srcTag =
        source === 'manual'
          ? 'Location set'
          : source === 'cached_device'
          ? 'Recent GPS'
          : 'Live GPS synced';
      setGpsBanner(`${srcTag}: ${resolvedLabel} (${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)})`);
    } catch {
      // ignore background ping failures
    }
  };

  const detectAndSyncLiveGps = async (showErrorToast = false) => {
    setGpsState('syncing');
    try {
      const pos = await getReliableDevicePosition({
        timeoutMs: 14000,
        onRefine: (betterPos) => {
          pushRiderLocation(betterPos.lat, betterPos.lng, betterPos.source);
        },
      });
      await pushRiderLocation(pos.lat, pos.lng, pos.source);
    } catch (geoErr) {
      const denied = geoErr?.code === 'PERMISSION_DENIED' || geoErr?.code === 1;
      setGpsState(denied ? 'denied' : 'error');
      const notice =
        geoErr?.message ||
        (denied
          ? 'Location blocked! Please allow Location in Browser / App Settings or select your current area below.'
          : 'Please enable Mobile Location / GPS, or select your current area / tap the map below.');
      setGpsBanner(notice);
      if (showErrorToast) setErr(notice);
    }
  };

  // Sync device GPS immediately on portal open AND when permission is granted or Captain goes Online
  useEffect(() => {
    if (!user?.id) return;
    detectAndSyncLiveGps(false);
    const onNativePerm = () => detectAndSyncLiveGps(false);
    window.addEventListener('safargo-location-ready', onNativePerm);

    if (!rp?.is_online) {
      return () => window.removeEventListener('safargo-location-ready', onNativePerm);
    }
    const stopWatch = watchReliableDevicePosition((pos) => {
      pushRiderLocation(pos.lat, pos.lng, pos.source);
    }, 15000);
    return () => {
      window.removeEventListener('safargo-location-ready', onNativePerm);
      stopWatch();
    };
  }, [user?.id, rp?.is_online]);

  const handleToggleOnline = async () => {
    unlockRideAlertAudio();
    setErr('');
    setMsg('');
    try {
      await apiRequest('/api/riders/toggle-online', { method: 'POST' });
      await refreshMe();
      detectAndSyncLiveGps(false);
      await loadAll();
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleAccept = async (bookingId) => {
    setErr('');
    setMsg('');
    try {
      const accepted = await apiRequest(`/api/riders/jobs/${bookingId}/accept`, { method: 'POST' });
      setMsg(`Accepted ${accepted.booking_code}! Head to pickup.`);
      await refreshMe();
      await loadAll();
      setTab('active');
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleSendOffer = async (job, overrideFare = null) => {
    setErr('');
    setMsg('');
    const draft = offerDrafts[job.id] || {};
    const offeredFare =
      overrideFare !== null
        ? Number(overrideFare)
        : Number(draft.fare !== undefined && draft.fare !== '' ? draft.fare : Number(job.final_fare) + 30);
    const etaMinutes = Number(draft.eta || 5);
    try {
      const offerRes = await apiRequest(`/api/riders/jobs/${job.id}/offer`, {
        method: 'POST',
        body: {
          offered_fare: offeredFare,
          eta_minutes: etaMinutes,
          note: (draft.note || '').trim() || null,
        },
      });
      setOfferDrafts((prev) => ({
        ...prev,
        [job.id]: { ...(prev[job.id] || {}), fare: String(offeredFare) },
      }));
      setLiveRideAlert((prev) =>
        prev && prev.id === job.id ? { ...prev, my_offer: offerRes } : prev
      );
      setMsg(`Counter-offer Rs. ${offeredFare} sent directly to Customer (${job.booking_code})!`);
      await loadAll();
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleWithdrawOffer = async (bookingId) => {
    setErr('');
    try {
      await apiRequest(`/api/riders/jobs/${bookingId}/withdraw-offer`, { method: 'POST' });
      setMsg('Offer withdrawn.');
      await loadAll();
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleSaveCaptainProfile = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    setSavingProfile(true);
    try {
      const updatedUser = await apiRequest('/api/riders/profile', {
        method: 'PATCH',
        body: {
          full_name: profileForm.full_name,
          vehicle_type: profileForm.vehicle_type,
          bike_model: profileForm.bike_model,
          bike_plate: profileForm.bike_plate,
          cnic_number: profileForm.cnic_number,
          license_no: profileForm.license_no,
          zone_name: profileForm.zone_name,
          rider_photo: profileForm.rider_photo || '',
          vehicle_photo: profileForm.vehicle_photo || '',
          cnic_front_photo: profileForm.cnic_front_photo || '',
          cnic_back_photo: profileForm.cnic_back_photo || '',
        },
      });
      await refreshMe();
      const missing = updatedUser?.rider_profile?.missing_required_docs || [];
      if (missing.length > 0) {
        setMsg(
          `Uploaded documents saved! Please complete the remaining items: ${missing.join(', ')} — account verification activates once all documents are submitted and approved by Admin.`
        );
      } else {
        setMsg('All documents saved and submitted! Admin will review and verify your account shortly.');
      }
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleStep = async (bookingId, nextStatus) => {
    setErr('');
    setMsg('');
    try {
      const draftWait = waitDrafts[bookingId];
      const draftStop = stopDrafts[bookingId];
      const body = { status: nextStatus };
      if ((nextStatus === 'in_progress' || nextStatus === 'completed') && draftWait !== undefined && draftWait !== '') {
        body.wait_minutes = Math.max(0, Number(draftWait) || 0);
      }
      if (nextStatus === 'completed' && draftStop !== undefined && draftStop !== '') {
        body.stop_minutes = Math.max(0, Number(draftStop) || 0);
      }
      const updated = await apiRequest(`/api/riders/jobs/${bookingId}/status`, {
        method: 'POST',
        body,
      });
      const extraParts = [];
      if (updated.wait_charge > 0) extraParts.push(`Pickup Wait Rs. ${updated.wait_charge}`);
      if (updated.enroute_stop_charge > 0) extraParts.push(`Stop Wait Rs. ${updated.enroute_stop_charge}`);
      setMsg(
        `Ride ${updated.booking_code} updated to ${updated.status}${
          extraParts.length > 0 ? ` (${extraParts.join(' · ')})` : ''
        }.`
      );
      await refreshMe();
      await loadAll();
    } catch (e) {
      setErr(e.message);
    }
  };

  const handleStopTimer = async (bookingId, action, manualStopMins = undefined) => {
    setErr('');
    setMsg('');
    setStopBusyId(bookingId);
    try {
      const body = { action };
      if (manualStopMins !== undefined && manualStopMins !== '') {
        body.stop_minutes = Math.max(0, Number(manualStopMins) || 0);
      }
      const updated = await apiRequest(`/api/riders/jobs/${bookingId}/stop-timer`, {
        method: 'POST',
        body,
      });
      if (action === 'start') {
        setMsg(`Stop/Wait Timer started for ${updated.booking_code}.`);
      } else {
        setMsg(
          `Stop Timer updated: ${updated.enroute_stop_minutes} min (Extra Rs. ${updated.enroute_stop_charge}) · Total Rs. ${updated.final_fare}.`
        );
      }
      await loadAll();
    } catch (e) {
      setErr(e.message);
    } finally {
      setStopBusyId(null);
    }
  };

  const handleSubmitTopupRequest = async (e) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    setSubmittingTopup(true);
    const reqAmount = Math.max(1, Number(topupForm.amount || topupPackageFee));
    const reqRides = Math.max(1, Math.round((reqAmount / topupPackageFee) * topupRidesCount));
    try {
      const res = await apiRequest('/api/riders/topup-requests', {
        method: 'POST',
        body: {
          amount: reqAmount,
          rides_requested: reqRides,
          payment_channel: topupForm.payment_channel,
          reference_no: topupForm.reference_no.trim() || null,
          note: topupForm.note.trim() || null,
        },
      });
      setTopupForm((prev) => ({ ...prev, amount: '', reference_no: '', note: '' }));
      setShowOptionalProofInput(false);
      setMsg(
        `Top-Up request for Rs. ${res.amount} (${res.rides_requested} rides) sent! You can go online once Admin approves.`
      );
      await Promise.all([refreshMe(), loadAll()]);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setSubmittingTopup(false);
    }
  };

  const handleAttachTopupProof = async (reqId) => {
    const tid = (proofDrafts[reqId] || '').trim();
    if (!tid) {
      setErr('Please enter your payment TID / Reference number.');
      return;
    }
    setErr('');
    setMsg('');
    try {
      await apiRequest(`/api/riders/topup-requests/${reqId}/proof`, {
        method: 'POST',
        body: { reference_no: tid },
      });
      setProofDrafts((prev) => ({ ...prev, [reqId]: '' }));
      setMsg('Payment TID / Proof submitted. Waiting for Admin confirmation.');
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    }
  };

  const activeJobs = myJobs.filter((j) => ['assigned', 'arrived', 'in_progress'].includes(j.status));
  const hasRunningStopTimer = activeJobs.some(
    (j) => j.status === 'in_progress' && Boolean(j.stop_timer_started_at)
  );
  useEffect(() => {
    if (!hasRunningStopTimer) return undefined;
    const id = setInterval(() => setStopClockNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasRunningStopTimer]);
  const completedJobs =
    ledgerData.completed_rides && ledgerData.completed_rides.length > 0
      ? ledgerData.completed_rides
      : myJobs.filter((j) => j.status === 'completed');
  const summary = ledgerData.summary || {};
  const commissionEntries =
    ledgerData.commission_entries ||
    (ledgerData.entries || []).filter(
      (e) => !['topup_approved', 'topup_ride_deduction', 'referral_app_fee_bonus'].includes(e.entry_type)
    );
  const appFeeEntries =
    ledgerData.app_fee_entries ||
    (ledgerData.entries || []).filter((e) =>
      ['topup_approved', 'topup_ride_deduction', 'referral_app_fee_bonus'].includes(e.entry_type)
    );

  const renderTopupPackageCard = ({ compact = false } = {}) => {
    if (!topupRequired) {
      return null;
    }
    const reqAmount = Math.max(1, Number(topupForm.amount || topupPackageFee));
    const reqRides = Math.max(1, Math.round((reqAmount / topupPackageFee) * topupRidesCount));

    return (
      <div
        className={`rounded-2xl p-4 sm:p-5 space-y-3 text-xs border-2 ${
          isTopupExempt
            ? 'bg-gradient-to-br from-indigo-50 via-white to-emerald-50 border-indigo-300'
            : needsTopup
            ? 'bg-gradient-to-br from-amber-50 via-white to-emerald-50 border-amber-400 shadow-sm'
            : 'bg-white border-emerald-200/90'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-extrabold text-sm text-slate-900 inline-flex items-center gap-1.5">
                <Wallet className={`w-4 h-4 ${isTopupExempt ? 'text-indigo-600' : needsTopup ? 'text-amber-600' : 'text-[#009E4D]'}`} />
                {isTopupExempt
                  ? '1. App Access Fee — Exempt / Waived by Admin'
                  : needsTopup
                  ? '1. App Access Fee / Top-Up Required to Start'
                  : '1. Pre-Paid App Access Fee & Approvals'}
              </span>
              {isTopupExempt ? (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-indigo-100 text-indigo-800 border border-indigo-200">
                  App Fee Exempt ✓
                </span>
              ) : (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold mono-num ${
                    remainingPaidRides > 0
                      ? 'bg-emerald-100 text-[#008741]'
                      : 'bg-rose-100 text-rose-700'
                  }`}
                >
                  {remainingPaidRides} Rides Remaining
                </span>
              )}
            </div>
            <p className="text-slate-600 mt-1">
              {isTopupExempt ? (
                <>
                  Admin has <strong>exempted</strong> your account from the Pre-Paid App Access Fee. You can go online and accept rides directly with standard per-ride commission only.
                </>
              ) : needsTopup ? (
                <>
                  This is a <strong className="text-slate-900">SafarGo App Access Fee</strong> (kept separate from per-ride commission). Send{' '}
                  <strong className="text-slate-900">
                    {topupRidesCount} Rides = Rs. {topupPackageFee}
                  </strong>{' '}
                  to SafarGo below and submit your Top-Up request — TID/proof is only needed if Admin cannot confirm the payment.
                </>
              ) : (
                <>
                  App Access Pass Active — <strong>1 Paid Ride (Rs. {topupPerRideFee} App Fee)</strong> is deducted per completed ride.{' '}
                  Per-ride commission &amp; ride earnings are tracked completely separately below.
                </>
              )}
            </p>
          </div>
          {compact && (
            <button
              type="button"
              onClick={() => setTab('ledger')}
              className="px-3 py-1.5 rounded-xl bg-slate-900 text-white font-bold shrink-0"
            >
              Open Wallet →
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mono-num">
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="text-[11px] text-slate-500">App Fee Status</div>
            <div className={`text-base font-extrabold ${isTopupExempt ? 'text-indigo-700' : remainingPaidRides > 0 ? 'text-[#009E4D]' : 'text-rose-600'}`}>
              {isTopupExempt ? 'Waived ✓' : `${remainingPaidRides} Left`}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="text-[11px] text-slate-500">App Fee Balance</div>
            <div className="text-base font-extrabold text-slate-900">Rs. {topupWalletBalance.toFixed(0)}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="text-[11px] text-slate-500">Package Rate</div>
            <div className="text-sm font-extrabold text-slate-900">
              {topupRidesCount} Rides · Rs. {topupPackageFee}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="text-[11px] text-slate-500">App Fee Paid</div>
            <div className="text-sm font-extrabold text-[#008741]">
              Rs. {Number(summary.total_topups_paid || rp?.total_topups_paid || 0).toFixed(0)}
            </div>
          </div>
        </div>

        {!isTopupExempt && pendingTopupRequests.length > 0 && (
          <div className="p-3 rounded-xl bg-amber-100/80 border border-amber-300 text-amber-950 space-y-2">
            <div className="font-bold flex flex-wrap items-center justify-between gap-2">
              <span>
                Pending Request: Rs. {pendingTopupRequests[0].amount} ({pendingTopupRequests[0].rides_requested} rides ·{' '}
                {formatPaymentMethodLabel(pendingTopupRequests[0].payment_channel)}
                {pendingTopupRequests[0].reference_no ? ` · TID: ${pendingTopupRequests[0].reference_no}` : ''})
              </span>
              <span className="px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-extrabold uppercase">
                Waiting Admin Approval
              </span>
            </div>
            {pendingTopupRequests[0].admin_note && (
              <div className="p-2 rounded-lg bg-white/90 border border-amber-400 text-rose-800 font-bold">
                Admin Message: {pendingTopupRequests[0].admin_note}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <input
                type="text"
                placeholder="Payment not received yet? Enter TID / Proof here"
                value={proofDrafts[pendingTopupRequests[0].id] ?? ''}
                onChange={(e) =>
                  setProofDrafts((prev) => ({ ...prev, [pendingTopupRequests[0].id]: e.target.value }))
                }
                className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg border border-amber-400 bg-white text-slate-900 font-semibold"
              />
              <button
                type="button"
                onClick={() => handleAttachTopupProof(pendingTopupRequests[0].id)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold"
              >
                {pendingTopupRequests[0].reference_no ? 'Update Proof' : 'Attach Proof (If Needed)'}
              </button>
            </div>
          </div>
        )}

        {!isTopupExempt && (
          <>
            <SafarGoPayBox
              settings={bootstrap?.settings}
              selectedChannel={topupForm.payment_channel}
              amount={reqAmount}
              showAllChannels={true}
              onSelectChannel={(ch) => setTopupForm((prev) => ({ ...prev, payment_channel: ch }))}
            />

            <form onSubmit={handleSubmitTopupRequest} className="space-y-2 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={topupForm.payment_channel}
                  onChange={(e) => setTopupForm((prev) => ({ ...prev, payment_channel: e.target.value }))}
                  className="px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 font-bold"
                >
                  {DIGITAL_PAYMENT_CHANNELS.map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
                <input
                  type="number"
                  min="1"
                  placeholder={`Amount Rs. (${topupPackageFee})`}
                  value={topupForm.amount}
                  onChange={(e) => setTopupForm((prev) => ({ ...prev, amount: e.target.value }))}
                  className="px-3 py-2.5 rounded-xl border border-slate-200 bg-white font-bold mono-num"
                />
                <button
                  type="submit"
                  disabled={submittingTopup}
                  className="py-2.5 px-4 rounded-xl bg-[#009E4D] hover:bg-[#008741] disabled:opacity-60 text-white font-extrabold"
                >
                  {submittingTopup ? 'Sending...' : `Send Top-Up (Rs. ${reqAmount} · ${reqRides} Rides)`}
                </button>
              </div>
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setShowOptionalProofInput((v) => !v)}
                  className="text-[11px] font-bold text-[#008741] hover:underline"
                >
                  {showOptionalProofInput
                    ? 'Hide Optional TID / Note'
                    : '+ Optional: Add TID or Note (Not Required)'}
                </button>
                <span className="text-[11px] text-slate-500">TID is optional at submission</span>
              </div>
              {showOptionalProofInput && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Optional TID / Reference #"
                    value={topupForm.reference_no}
                    onChange={(e) => setTopupForm((prev) => ({ ...prev, reference_no: e.target.value }))}
                    className="px-3 py-2 rounded-xl border border-slate-200 bg-white font-semibold"
                  />
                  <input
                    type="text"
                    placeholder="Optional note (e.g. Sent from 03xx...)"
                    value={topupForm.note}
                    onChange={(e) => setTopupForm((prev) => ({ ...prev, note: e.target.value }))}
                    className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50"
                  />
                </div>
              )}
            </form>
          </>
        )}

        {(topupRequests.length > 0 || appFeeEntries.length > 0) && (
          <div className="pt-2 border-t border-slate-200/80 space-y-2.5">
            {topupRequests.length > 0 && (
              <div className="space-y-1.5">
                <div className="font-bold text-slate-800">App Fee Approval Requests &amp; Status</div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {topupRequests.map((tr) => (
                    <div
                      key={tr.id}
                      className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-bold text-slate-900 mono-num">
                          Rs. {tr.amount} · {tr.rides_requested} Rides · {formatPaymentMethodLabel(tr.payment_channel)} →{' '}
                          {tr.account_title || 'SafarGo'}
                          {tr.reference_no ? ` · TID: ${tr.reference_no}` : ' · Direct Request'}
                        </div>
                        <div className="text-[10px] text-slate-500 mono-num">
                          {new Date(tr.created_at).toLocaleString()}
                        </div>
                        {tr.admin_note && <div className="text-[11px] text-amber-800 font-semibold">Admin: {tr.admin_note}</div>}
                      </div>
                      <StatusBadge value={tr.status === 'approved' ? 'paid' : tr.status === 'pending' ? 'pending_approval' : tr.status} />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!compact && appFeeEntries.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-slate-100">
                <div className="font-bold text-slate-800">App Fee Pass History (Separate from Ride Earnings)</div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {appFeeEntries.map((ae) => (
                    <div
                      key={ae.id}
                      className="p-2.5 rounded-xl bg-emerald-50/50 border border-emerald-200/80 flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-semibold text-slate-800">{ae.note}</div>
                        <div className="text-[10px] text-slate-500 mono-num">
                          {new Date(ae.created_at).toLocaleString()}
                        </div>
                      </div>
                      <span
                        className={`mono-num font-extrabold shrink-0 ${
                          ae.entry_type === 'topup_approved' || ae.entry_type === 'referral_app_fee_bonus'
                            ? 'text-[#008741]'
                            : 'text-amber-700'
                        }`}
                      >
                        {ae.entry_type === 'topup_approved' || ae.entry_type === 'referral_app_fee_bonus'
                          ? `+Rs. ${ae.amount}`
                          : `-Rs. ${ae.amount}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderJobCard = (job) => (
    <div
      key={job.id}
      className={`bg-white rounded-2xl p-4 space-y-3 text-xs shadow-xs border-2 ${
        job.is_closest_captain ? 'border-[#009E4D] ring-2 ring-emerald-200/60' : 'border-slate-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {job.is_closest_captain ? (
            <span className="px-2 py-0.5 rounded-lg bg-[#009E4D] text-white font-extrabold">
              CLOSEST TO YOU
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-lg bg-teal-600 text-white font-bold">NEW JOB</span>
          )}
          <span className="mono-num font-bold">{job.booking_code}</span>
          <StatusBadge value={job.service_type} />
          {job.captain_distance_km != null && (
            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#008741] border border-emerald-200 font-bold">
              {job.captain_distance_km} km away (~{job.captain_eta_min} min)
            </span>
          )}
        </div>
        <span className="mono-num font-bold text-slate-600">Trip {job.distance_km} km</span>
      </div>

      <div className="space-y-1 text-slate-800">
        <div className="flex items-start gap-2">
          <MapPin className="w-3.5 h-3.5 text-[#009E4D] shrink-0 mt-0.5" />
          <span><strong>Pickup:</strong> {job.pickup_zone} — {job.pickup_address}</span>
        </div>
        <div className="flex items-start gap-2">
          <MapPin className="w-3.5 h-3.5 text-teal-600 shrink-0 mt-0.5" />
          <span><strong>Drop:</strong> {job.drop_zone} — {job.drop_address}</span>
        </div>
      </div>

      {job.customer && (
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
          <div className="text-[11px] font-bold text-slate-800">
            Customer: <span className="text-slate-950">{job.customer.full_name}</span>
          </div>
          <CustomerHistoryBadge history={job.customer_history} />
        </div>
      )}

      <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-200/70 space-y-1.5 mono-num">
        <div className="grid grid-cols-3 gap-2">
          <div>
            <div className="text-[11px] text-slate-500">Customer Offer</div>
            <div className="text-sm font-extrabold text-slate-900">Rs. {job.final_fare}</div>
          </div>
          <div className="text-center">
            <div className="text-[11px] text-slate-500">Less Commission</div>
            <div className="text-sm font-bold text-amber-700">-Rs. {job.commission_amount}</div>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-slate-500">Your Ride Net</div>
            <div className="text-base font-extrabold text-[#009E4D]">Rs. {job.rider_earning}</div>
          </div>
        </div>
        {job.uses_topup_ride && (
          <div className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200/80 rounded-lg px-2.5 py-1 flex items-center justify-between">
            <span>App Access Pass</span>
            <span>-1 Paid Ride (Rs. {job.prepaid_ride_fee} App Fee · Separate)</span>
          </div>
        )}
      </div>

      {/* Dual Action: 1-Tap Accept OR Custom Counter-Offer to Customer */}
      <div className="space-y-2.5 pt-0.5">
        <button
          onClick={() => handleAccept(job.id)}
          className="w-full py-3 rounded-xl text-sm font-extrabold text-white bg-[#009E4D] hover:bg-[#008741] transition shadow-sm"
        >
          Accept Rs. {job.final_fare} Immediately
        </button>

        {job.my_offer && job.my_offer.status === 'pending' && (
          <div className="p-2.5 rounded-xl bg-teal-50 border border-teal-200 flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-teal-900 mono-num">
              Counter-Offer Sent: Rs. {job.my_offer.offered_fare} ({job.my_offer.eta_minutes} min ETA) · Net Rs.{' '}
              {job.my_offer.rider_earning ?? job.my_offer.offered_fare} — Waiting Customer
            </span>
            <button
              type="button"
              onClick={() => handleWithdrawOffer(job.id)}
              className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-600 font-bold"
            >
              Withdraw Offer
            </button>
          </div>
        )}

        <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-800">
            <span>Or Send Counter-Offer to Customer</span>
            <div className="flex gap-1">
              {[20, 50, 100].map((bump) => (
                <button
                  key={bump}
                  type="button"
                  onClick={() => {
                    const nextFare = Number(job.final_fare) + bump;
                    setOfferDrafts((prev) => ({
                      ...prev,
                      [job.id]: { ...(prev[job.id] || {}), fare: String(nextFare) },
                    }));
                    handleSendOffer(job, nextFare);
                  }}
                  className="px-2 py-0.5 rounded bg-white border border-amber-300 text-slate-900 hover:bg-amber-100 font-extrabold mono-num"
                >
                  +Rs.{bump}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <input
              type="number"
              min="50"
              placeholder={`Rs. ${Number(job.final_fare) + 30}`}
              value={offerDrafts[job.id]?.fare ?? ''}
              onChange={(e) =>
                setOfferDrafts((prev) => ({
                  ...prev,
                  [job.id]: { ...(prev[job.id] || {}), fare: e.target.value },
                }))
              }
              className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-bold mono-num"
            />
            <select
              value={offerDrafts[job.id]?.eta ?? '5'}
              onChange={(e) =>
                setOfferDrafts((prev) => ({
                  ...prev,
                  [job.id]: { ...(prev[job.id] || {}), eta: e.target.value },
                }))
              }
              className="px-2 py-2 rounded-lg border border-slate-200 bg-white font-bold"
            >
              <option value="3">3 min away</option>
              <option value="5">5 min away</option>
              <option value="8">8 min away</option>
              <option value="12">12 min away</option>
            </select>
            <button
              type="button"
              onClick={() => {
                unlockRideAlertAudio();
                handleSendOffer(job);
              }}
              className="py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-extrabold"
            >
              {job.my_offer?.status === 'pending' ? 'Update Offer' : 'Send Offer'}
            </button>
          </div>
          <input
            type="text"
            placeholder="Optional note to customer (e.g. Near Pakhwal Chowk)"
            value={offerDrafts[job.id]?.note ?? ''}
            onChange={(e) =>
              setOfferDrafts((prev) => ({
                ...prev,
                [job.id]: { ...(prev[job.id] || {}), note: e.target.value },
              }))
            }
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
          />
        </div>
      </div>

      {job.pickup_lat != null && job.drop_lat != null && (
        <SafarGoMap
          pickup={{ lat: job.pickup_lat, lng: job.pickup_lng, label: job.pickup_address || job.pickup_zone }}
          drop={{ lat: job.drop_lat, lng: job.drop_lng, label: job.drop_address || job.drop_zone }}
          captains={
            rp?.current_lat != null
              ? [
                  {
                    id: user?.id,
                    display_name: 'You',
                    vehicle_type: rp?.vehicle_type || 'bike',
                    bike_model: rp?.bike_model,
                    zone_name: rp?.zone_name,
                    rider_photo: rp?.rider_photo,
                    vehicle_photo: rp?.vehicle_photo,
                    lat: rp.current_lat,
                    lng: rp.current_lng,
                    is_online: rp?.is_online,
                  },
                ]
              : []
          }
          heightClass="h-36"
          showCaptainSidebar={false}
          fitSignature={`avail-${job.id}-${rp?.current_lat}`}
        />
      )}
    </div>
  );

  return (
    <div className="min-h-screen pb-28 overflow-x-hidden">
      {/* Dark Captain Header */}
      <header className="sticky top-0 z-20 bg-gradient-to-r from-slate-950 via-slate-900 to-emerald-950 text-white border-b border-emerald-500/35 shadow-lg">
        <div className="max-w-3xl mx-auto px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
            {rp?.rider_photo ? (
              <img src={rp.rider_photo} alt={user?.full_name} className="w-9 h-9 sm:w-10 sm:h-10 rounded-full object-cover border-2 border-[#009E4D] shrink-0" />
            ) : (
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-emerald-600/30 border border-emerald-400/50 flex items-center justify-center font-extrabold text-emerald-300 shrink-0">
                {isCarCaptain ? <Car className="w-4 h-4 sm:w-5 sm:h-5" /> : <Bike className="w-4 h-4 sm:w-5 sm:h-5" />}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[10px] sm:text-[11px] text-slate-300 truncate">
                {isCarCaptain ? 'AC Car Captain' : 'Bike Captain'} · {rp?.bike_model} ({rp?.bike_plate})
              </div>
              <div className="text-sm sm:text-base font-extrabold truncate">{user?.full_name}</div>
              <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 mt-0.5">
                <div className="text-[10px] text-emerald-300 font-semibold inline-flex items-center gap-1 truncate max-w-full">
                  <MapPin className="w-3 h-3 shrink-0" />
                  <span className="truncate">{rp?.zone_name || 'Syncing GPS...'}</span>
                </div>
                {topupRequired && (
                  <button
                    type="button"
                    onClick={() => setTab('ledger')}
                    className={`px-2 sm:px-2.5 py-0.5 rounded-full text-[9px] sm:text-[10px] font-extrabold mono-num border transition-all duration-200 ${
                      isTopupExempt
                        ? 'bg-gradient-to-r from-indigo-500 to-violet-600 border-indigo-200 text-white hover:from-emerald-500 hover:to-teal-500'
                        : remainingPaidRides > 0
                        ? 'bg-gradient-to-r from-emerald-500 to-teal-600 border-emerald-200 text-white hover:from-amber-500 hover:to-orange-500 hover:border-amber-200'
                        : 'bg-gradient-to-r from-amber-400 to-orange-500 border-amber-200 text-slate-950 animate-pulse hover:from-rose-600 hover:to-red-600 hover:text-white'
                    }`}
                  >
                    {isTopupExempt
                      ? 'App Fee Exempt ✓'
                      : remainingPaidRides > 0
                      ? `${remainingPaidRides} Rides Left · Rs. ${topupWalletBalance.toFixed(0)}`
                      : '0 Rides · Top-Up Required'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                unlockRideAlertAudio();
                setSosModalOpen(true);
              }}
              className="px-2 sm:px-2.5 py-1.5 sm:py-2 rounded-xl border border-rose-300/60 bg-gradient-to-br from-rose-600 to-red-700 text-white text-[10px] sm:text-[11px] font-extrabold inline-flex items-center gap-1 shadow-md transition-all duration-200 hover:-translate-y-0.5 hover:from-amber-500 hover:to-orange-600 hover:border-amber-200"
              title={`Emergency SOS · Police ${policeNumber} · Rescue ${rescueNumber}`}
            >
              <Siren className="w-3.5 h-3.5" />
              <span>SOS</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                const nextVoice = !voiceEnabled;
                setVoiceEnabled(nextVoice);
                setVoiceAlertsEnabled('rider', nextVoice);
                const perm = await requestRideNotificationsPermission();
                setAlertsEnabled(perm === 'granted');
                if (nextVoice) {
                  playRideAlertChime('closest');
                  speakRideVoiceAlert(
                    'السلام علیکم سفر گو کیپٹن! آپ کی اردو آواز آن ہو چکی ہے، نئی رائیڈ پر کسٹمر کا نام اور کرایہ بتایا جائے گا۔',
                    {
                      role: 'rider',
                      delayMs: 500,
                      force: true,
                      fallbackText:
                        'Assalam o Alaikum SafarGo Captain! Urdu voice alerts ON hain, nayi ride par customer ka naam aur kiraya bataya jayega.',
                    }
                  );
                  setMsg('Urdu voice & ride chime alerts activated!');
                } else {
                  setMsg('Captain voice alerts muted.');
                }
              }}
              className={`p-1.5 sm:px-2.5 sm:py-2 rounded-xl border text-xs font-extrabold inline-flex items-center gap-1 shadow-sm transition-all duration-200 hover:-translate-y-0.5 ${
                voiceEnabled
                  ? 'bg-gradient-to-br from-sky-500 to-indigo-600 border-sky-300 text-white hover:from-amber-500 hover:to-orange-500 hover:border-amber-200'
                  : 'bg-gradient-to-br from-slate-800 to-slate-700 border-slate-500/60 text-slate-200 hover:from-amber-500 hover:to-orange-500 hover:text-white hover:border-amber-200'
              }`}
              title="Toggle Loud Voice & Ride Sound Alerts"
            >
              {voiceEnabled ? <Volume2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <VolumeX className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
              <span className="hidden sm:inline text-[11px]">{voiceEnabled ? 'Voice On' : 'Muted'}</span>
            </button>
            <button
              onClick={handleToggleOnline}
              className={`px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl border text-[10px] sm:text-xs font-extrabold inline-flex items-center gap-1 sm:gap-1.5 shadow-md transition-all duration-200 hover:-translate-y-0.5 ${
                rp?.is_online
                  ? 'bg-gradient-to-br from-emerald-500 via-[#009E4D] to-teal-600 border-emerald-200 text-white hover:from-amber-500 hover:to-orange-600 hover:border-amber-200'
                  : 'bg-gradient-to-br from-slate-700 to-slate-800 border-slate-500 text-slate-100 hover:from-emerald-500 hover:to-teal-600 hover:text-white hover:border-emerald-200'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {rp?.is_online ? 'ONLINE' : 'OFFLINE'}
            </button>
            <button
              onClick={logout}
              className="p-1.5 sm:p-2 rounded-xl border border-slate-500/60 bg-gradient-to-br from-slate-800 to-slate-700 text-slate-200 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:from-rose-600 hover:to-red-600 hover:text-white hover:border-rose-300"
              title="Logout"
            >
              <LogOut className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-5 space-y-4">
        <NoticeBoardBanner
          audience={isCarCaptain ? 'car' : 'bike'}
          settings={bootstrap?.settings || {}}
        />

        {liveRideAlert && (
          <div className="p-4 rounded-2xl bg-gradient-to-r from-[#009E4D] to-emerald-700 text-white shadow-lg border border-emerald-300/40 space-y-3 animate-pulse-once">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs">
                <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-300 text-slate-950 text-[10px] font-extrabold">
                  <Bell className="w-3 h-3" />
                  {liveRideAlert.is_closest_captain
                    ? `CLOSEST RIDE ALERT · ${liveRideAlert.captain_distance_km ?? ''} km away`
                    : `NEW RIDE REQUEST · ${liveRideAlert.booking_code}`}
                </div>
                <div className="font-extrabold text-sm">
                  {liveRideAlert.pickup_zone} → {liveRideAlert.drop_zone}
                </div>
                <div className="text-emerald-100">
                  Pickup: {liveRideAlert.pickup_address} · Customer Offer: <strong>Rs. {liveRideAlert.final_fare}</strong>
                  {liveRideAlert.captain_eta_min ? ` (~${liveRideAlert.captain_eta_min} min to pickup)` : ''}
                </div>
                {liveRideAlert.customer_history && (
                  <div className="pt-1">
                    <CustomerHistoryBadge history={liveRideAlert.customer_history} dark compact />
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    unlockRideAlertAudio();
                    setTab('duty');
                    handleAccept(liveRideAlert.id);
                    setLiveRideAlert(null);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-white text-[#008741] font-extrabold text-xs hover:bg-emerald-50"
                >
                  Accept Rs. {liveRideAlert.final_fare}
                </button>
                <button
                  type="button"
                  onClick={() => setLiveRideAlert(null)}
                  className="px-2.5 py-2 rounded-xl bg-emerald-950/30 text-white text-xs font-bold"
                >
                  Dismiss
                </button>
              </div>
            </div>

            {liveRideAlert.my_offer?.status === 'pending' ? (
              <div className="p-2.5 rounded-xl bg-white/15 border border-white/25 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-extrabold mono-num">
                  Counter-Offer Sent: Rs. {liveRideAlert.my_offer.offered_fare} ({liveRideAlert.my_offer.eta_minutes} min ETA) — Waiting for Customer
                </span>
                <button
                  type="button"
                  onClick={() => handleWithdrawOffer(liveRideAlert.id)}
                  className="px-2.5 py-1 rounded-lg bg-white text-rose-700 font-bold"
                >
                  Withdraw
                </button>
              </div>
            ) : null}

            <div className="p-2.5 rounded-xl bg-slate-950/25 border border-white/20 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-emerald-100 shrink-0">Or Send Counter-Offer:</span>
              {[20, 50, 100].map((bump) => (
                <button
                  key={bump}
                  type="button"
                  onClick={() => {
                    const nextFare = Number(liveRideAlert.final_fare) + bump;
                    setOfferDrafts((prev) => ({
                      ...prev,
                      [liveRideAlert.id]: { ...(prev[liveRideAlert.id] || {}), fare: String(nextFare) },
                    }));
                    handleSendOffer(liveRideAlert, nextFare);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-300 hover:bg-amber-200 text-slate-950 font-extrabold mono-num"
                >
                  +Rs.{bump}
                </button>
              ))}
              <input
                type="number"
                min="50"
                placeholder={`Rs. ${Number(liveRideAlert.final_fare) + 30}`}
                value={offerDrafts[liveRideAlert.id]?.fare ?? ''}
                onChange={(e) =>
                  setOfferDrafts((prev) => ({
                    ...prev,
                    [liveRideAlert.id]: { ...(prev[liveRideAlert.id] || {}), fare: e.target.value },
                  }))
                }
                className="w-24 px-2.5 py-1.5 rounded-lg bg-white text-slate-900 font-extrabold mono-num"
              />
              <button
                type="button"
                onClick={() => {
                  unlockRideAlertAudio();
                  handleSendOffer(liveRideAlert);
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-900 text-white font-extrabold"
              >
                Send Counter-Offer
              </button>
            </div>
          </div>
        )}
        {!rp?.is_verified && (
          <div
            className={`p-4 rounded-2xl border text-xs font-bold flex flex-wrap items-center justify-between gap-3 ${
              rp?.verification_status === 'rejected'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <div className="flex items-start gap-2 max-w-xl">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {rp?.verification_status === 'rejected'
                  ? `Docs Returned: ${rp.verification_note || 'Please upload clearer Selfie, Vehicle & CNIC photos in Profile.'}`
                  : !rp?.has_required_docs
                  ? `Please upload remaining documents (${(rp?.missing_required_docs || ['Selfie', isCarCaptain ? 'Car Photo' : 'Bike Photo', 'CNIC Front', 'CNIC Back / License', 'CNIC #']).join(', ')}) — account verification activates once all items are completed and approved by Admin.`
                  : `All ${isCarCaptain ? 'AC Car' : 'Bike'} Captain documents submitted — waiting for Admin manual verification.`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setTab('profile')}
              className="px-3.5 py-2 rounded-xl bg-slate-900 text-white font-extrabold shrink-0"
            >
              {rp?.has_required_docs ? 'View Docs in Profile' : 'Upload Photos Now →'}
            </button>
          </div>
        )}

        {rp?.is_verified && !rp?.is_online && tab === 'duty' && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">
              You are currently <strong>OFFLINE</strong>. Go Online to appear on Customer GPS &amp; take InDrive rides directly!
            </span>
            <button
              type="button"
              onClick={handleToggleOnline}
              className="px-4 py-2 rounded-xl bg-[#009E4D] text-white font-extrabold"
            >
              Go ONLINE Now
            </button>
          </div>
        )}

        {summary.is_over_limit && (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Commission due (Rs. {summary.balance_due_to_admin}) exceeds your credit limit (Rs. {summary.credit_limit}). Please pay Admin to continue receiving rides.
            </span>
          </div>
        )}

        {msg && (
          <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-[#008741] text-xs font-bold">
            {msg}
          </div>
        )}
        {err && (
          <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
            {err}
          </div>
        )}

        {/* TAB 1: DUTY & AVAILABLE JOBS */}
        {tab === 'duty' && (
          <div className="space-y-4">
            {/* Captain Ledger Strip — HD Contrast Boxes with 3rd-Color Hover */}
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-900 border-2 border-sky-400/60 text-white rounded-2xl p-3 shadow-md transition-all duration-200 hover:-translate-y-0.5 hover:from-violet-600 hover:via-purple-600 hover:to-fuchsia-600 hover:border-purple-200 hover:shadow-xl hover:shadow-purple-500/30">
                <div className="text-[11px] font-bold text-sky-200">Collected</div>
                <div className="text-base font-extrabold mono-num text-white mt-0.5">
                  Rs. {Number(summary.total_gross_collected || 0).toFixed(0)}
                </div>
              </div>
              <div className="bg-gradient-to-br from-emerald-600 via-[#009E4D] to-teal-600 border-2 border-emerald-300/70 text-white rounded-2xl p-3 shadow-md transition-all duration-200 hover:-translate-y-0.5 hover:from-amber-500 hover:via-orange-500 hover:to-rose-500 hover:border-amber-200 hover:shadow-xl hover:shadow-orange-500/30">
                <div className="text-[11px] font-bold text-emerald-100">My Share</div>
                <div className="text-base font-extrabold mono-num text-white mt-0.5">
                  Rs. {Number(summary.total_net_earned || 0).toFixed(0)}
                </div>
              </div>
              <div
                onClick={() => setTab('ledger')}
                className={`cursor-pointer border-2 rounded-2xl p-3 shadow-md transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xl ${
                  topupRequired && Number(summary.balance_due_to_admin || 0) <= 0
                    ? isTopupExempt
                      ? 'bg-gradient-to-br from-indigo-600 via-violet-700 to-purple-800 border-indigo-200 text-white hover:from-emerald-500 hover:via-teal-500 hover:to-green-500 hover:border-emerald-200'
                      : remainingPaidRides > 0
                      ? 'bg-gradient-to-br from-slate-900 via-cyan-950 to-teal-900 border-cyan-400/60 text-white hover:from-emerald-500 hover:via-teal-500 hover:to-green-500 hover:border-emerald-200'
                      : 'bg-gradient-to-br from-rose-700 via-red-700 to-amber-700 border-rose-300/70 text-white hover:from-amber-500 hover:via-orange-500 hover:to-yellow-500 hover:text-slate-950 hover:border-amber-200'
                    : Number(summary.balance_due_to_admin || 0) > 0
                    ? 'bg-gradient-to-br from-amber-700 via-orange-700 to-rose-800 border-amber-300/70 text-white hover:from-fuchsia-600 hover:via-purple-600 hover:to-indigo-600 hover:border-pink-200'
                    : 'bg-gradient-to-br from-slate-900 via-teal-950 to-emerald-900 border-emerald-400/60 text-white hover:from-cyan-500 hover:via-sky-500 hover:to-blue-600 hover:border-cyan-200'
                }`}
              >
                <div className="text-[11px] font-bold text-white/85">
                  {topupRequired && Number(summary.balance_due_to_admin || 0) <= 0
                    ? isTopupExempt
                      ? 'App Fee'
                      : 'Rides Left'
                    : 'Admin Due'}
                </div>
                <div className="text-base font-extrabold mono-num text-white mt-0.5">
                  {topupRequired && Number(summary.balance_due_to_admin || 0) <= 0
                    ? isTopupExempt
                      ? 'Waived ✓'
                      : `${remainingPaidRides} Rides`
                    : `Rs. ${Number(summary.balance_due_to_admin || 0).toFixed(0)}`}
                </div>
              </div>
            </div>

            {/* Emergency Police 15 · Rescue 1122 · Quick SOS Bar */}
            <div className="rounded-2xl bg-gradient-to-r from-rose-950 via-red-900 to-slate-900 text-white border border-rose-400/50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-md">
              <div className="flex items-center gap-2 font-extrabold text-rose-100">
                <Siren className="w-4 h-4 text-rose-300 shrink-0" />
                <span>Emergency Helpline · Police {policeNumber} · Rescue {rescueNumber}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <a
                  href={`tel:${policeNumber}`}
                  className="px-2.5 py-1 rounded-lg bg-gradient-to-br from-rose-600 to-red-600 border border-rose-300/50 text-white font-extrabold inline-flex items-center gap-1 transition-all duration-200 hover:from-amber-500 hover:to-orange-500 hover:border-amber-200"
                >
                  <Phone className="w-3 h-3" />
                  Police {policeNumber}
                </a>
                <a
                  href={`tel:${rescueNumber}`}
                  className="px-2.5 py-1 rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 border border-amber-300/50 text-slate-950 font-extrabold inline-flex items-center gap-1 transition-all duration-200 hover:from-cyan-500 hover:to-teal-500 hover:text-white hover:border-cyan-200"
                >
                  <Phone className="w-3 h-3" />
                  Rescue {rescueNumber}
                </a>
                <button
                  type="button"
                  onClick={() => setSosModalOpen(true)}
                  className="px-3 py-1 rounded-lg bg-gradient-to-br from-slate-800 to-slate-700 border border-slate-400/50 text-white font-extrabold transition-all duration-200 hover:from-rose-600 hover:to-pink-600 hover:border-rose-200"
                >
                  Send SOS
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-slate-900">
                Direct Open Market Requests ({availableJobs.length})
              </h2>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setIncludeOtherVehicles((v) => !v)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                    includeOtherVehicles
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {includeOtherVehicles ? 'Showing All Vehicles' : `Filter: ${isCarCaptain ? 'Car & Parcel' : 'Bike & Parcel'}`}
                </button>
                <button
                  type="button"
                  onClick={() => setShowLocationPicker((v) => !v)}
                  className="text-xs font-bold text-teal-700 inline-flex items-center gap-1 underline"
                >
                  <LocateFixed className="w-3.5 h-3.5" />
                  {showLocationPicker ? 'Hide My Map Pin' : 'Update My Map Location'}
                </button>
                <button onClick={() => loadAll()} className="text-xs font-bold text-[#009E4D] underline">
                  Refresh
                </button>
              </div>
            </div>

            {availableJobs.length > 0 && (
              <div className="space-y-3">{availableJobs.map(renderJobCard)}</div>
            )}

            {showLocationPicker && (
              <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
                      <LocateFixed className="w-4 h-4 text-[#009E4D]" />
                      Live GPS Pin: <span className="text-[#008741]">{rp?.zone_name || 'Syncing...'}</span>
                    </div>
                    <div className={`text-[11px] mt-0.5 font-semibold ${gpsState === 'denied' || gpsState === 'error' ? 'text-amber-700' : 'text-slate-500'}`}>
                      {gpsBanner || (rp?.current_lat != null ? `GPS: ${Number(rp.current_lat).toFixed(5)}, ${Number(rp.current_lng).toFixed(5)}` : 'Waiting for GPS...')}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        unlockRideAlertAudio();
                        detectAndSyncLiveGps(true);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-[#009E4D] hover:bg-[#008741] text-white font-extrabold inline-flex items-center gap-1"
                    >
                      <LocateFixed className="w-3.5 h-3.5" />
                      {gpsState === 'syncing' ? 'Detecting GPS...' : 'Detect My Live GPS'}
                    </button>
                    {typeof window !== 'undefined' &&
                      window.SafarGoNative?.openLocationSettings &&
                      (gpsState === 'error' || gpsState === 'denied') && (
                        <button
                          type="button"
                          onClick={() => window.SafarGoNative.openLocationSettings()}
                          className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-extrabold inline-flex items-center gap-1"
                        >
                          Turn On Phone GPS
                        </button>
                      )}
                    <select
                      value=""
                      onChange={(e) => {
                        const chosen = (bootstrap.zones || []).find((z) => z.name === e.target.value);
                        if (chosen?.lat != null && chosen?.lng != null) {
                          pushRiderLocation(chosen.lat, chosen.lng, 'manual');
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-700"
                    >
                      <option value="">Set Current Chowk Manually...</option>
                      {(bootstrap.zones || [])
                        .filter((z) => z.lat != null && z.lng != null)
                        .map((z) => (
                          <option key={z.id} value={z.name}>
                            {z.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
                {(() => {
                  const zoneMatch = (bootstrap.zones || []).find((z) => z.name === rp?.zone_name);
                  const fallbackLat = rp?.current_lat ?? zoneMatch?.lat ?? 34.3335;
                  const fallbackLng = rp?.current_lng ?? zoneMatch?.lng ?? 73.1995;
                  return (
                    <SafarGoMap
                      pickup={
                        rp?.current_lat == null
                          ? {
                              lat: fallbackLat,
                              lng: fallbackLng,
                              label: `${rp?.zone_name || 'Mansehra'} (Syncing live GPS...)`,
                            }
                          : null
                      }
                      captains={
                        rp?.current_lat != null
                          ? [
                              {
                                id: user?.id,
                                display_name: user?.full_name,
                                vehicle_type: rp?.vehicle_type || 'bike',
                                bike_model: rp?.bike_model,
                                bike_plate: rp?.bike_plate,
                                zone_name: rp?.zone_name,
                                rider_photo: rp?.rider_photo,
                                vehicle_photo: rp?.vehicle_photo,
                                lat: rp.current_lat,
                                lng: rp.current_lng,
                                is_online: rp.is_online,
                              },
                            ]
                          : []
                      }
                      interactive={true}
                      activePinMode="pickup"
                      onMapPick={(_which, lat, lng) => pushRiderLocation(lat, lng, 'manual')}
                      heightClass="h-56 sm:h-64"
                      fitSignature={`${fallbackLat}-${fallbackLng}`}
                    />
                  );
                })()}
              </div>
            )}

            <PlacesDirectory
              mode="rider"
              zones={bootstrap.zones}
              activeRiderZoneName={rp?.zone_name || ''}
              onSelectPlace={(place) => {
                if (place?.lat != null && place?.lng != null) {
                  setShowLocationPicker(true);
                  pushRiderLocation(place.lat, place.lng, 'manual');
                }
              }}
            />

            {needsTopup && renderTopupPackageCard({ compact: true })}

            {availableJobs.length === 0 && (
              <div className="bg-white border border-slate-200/80 rounded-2xl p-8 text-center text-xs sm:text-sm text-slate-500">
                No pending ride requests right now. Keep Duty ONLINE to receive new city &amp; intercity bookings!
              </div>
            )}
          </div>
        )}

        {/* TAB 3: HISAB / LEDGER */}
        {tab === 'active' && (
          <div className="space-y-4">
            <h2 className="text-sm font-extrabold text-slate-900">Active Assigned Trips ({activeJobs.length})</h2>
            {activeJobs.length === 0 ? (
              <div className="bg-white border border-slate-200/80 rounded-2xl p-8 text-center text-xs sm:text-sm text-slate-500">
                No active trip in progress. Check the Duty tab to accept a request.
              </div>
            ) : (
              activeJobs.map((job) => (
                <div key={job.id} className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-3 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="mono-num font-extrabold text-sm">{job.booking_code}</span>
                    <StatusBadge value={job.status} />
                  </div>

                  <div className="space-y-1">
                    <div><strong>Pickup:</strong> {job.pickup_zone} ({job.pickup_address})</div>
                    <div><strong>Drop:</strong> {job.drop_zone} ({job.drop_address})</div>
                    {job.receiver_name && (
                      <div className="text-teal-800 font-semibold">
                        Parcel Receiver: {job.receiver_name} ({job.receiver_phone}) · COD: Rs. {job.cod_amount}
                      </div>
                    )}
                  </div>

                  {job.pickup_lat != null && job.drop_lat != null && (
                    <SafarGoMap
                      pickup={{ lat: job.pickup_lat, lng: job.pickup_lng, label: job.pickup_address || job.pickup_zone }}
                      drop={{ lat: job.drop_lat, lng: job.drop_lng, label: job.drop_address || job.drop_zone }}
                      captains={
                        rp?.current_lat != null
                          ? [
                              {
                                id: user?.id,
                                display_name: 'You',
                                vehicle_type: rp?.vehicle_type || 'bike',
                                bike_model: rp?.bike_model,
                                lat: rp.current_lat,
                                lng: rp.current_lng,
                                is_online: rp?.is_online,
                              },
                            ]
                          : []
                      }
                      heightClass="h-44"
                      showCaptainSidebar={false}
                      fitSignature={`active-${job.id}-${job.status}-${rp?.current_lat}`}
                    />
                  )}

                  {job.customer && (
                    <div className="p-3 rounded-xl bg-slate-50/80 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">Customer: {job.customer.full_name}</div>
                          <div className="mono-num text-slate-600">{job.customer.phone}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          {job.pickup_lat != null && (
                            <a
                              href={
                                job.status === 'assigned'
                                  ? `https://www.google.com/maps/dir/?api=1&destination=${job.pickup_lat},${job.pickup_lng}&travelmode=driving`
                                  : `https://www.google.com/maps/dir/?api=1&origin=${job.pickup_lat},${job.pickup_lng}&destination=${job.drop_lat ?? job.pickup_lat},${job.drop_lng ?? job.pickup_lng}&travelmode=driving`
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3 py-2 rounded-xl bg-[#009E4D] text-white font-bold inline-flex items-center gap-1"
                            >
                              <MapPin className="w-3.5 h-3.5" />
                              Google Maps ↗
                            </a>
                          )}
                          <a
                            href={`tel:${job.customer.phone}`}
                            className="px-3 py-2 rounded-xl bg-slate-900 text-white font-bold inline-flex items-center gap-1"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            Call
                          </a>
                        </div>
                      </div>
                      <CustomerHistoryBadge history={job.customer_history} />
                    </div>
                  )}

                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1.5 mono-num font-bold">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Fare ({formatPaymentMethodLabel(job.payment_method)}): Rs. {job.final_fare}
                        {job.wait_charge > 0 && ` (incl. Rs. ${job.wait_charge} wait)`}
                        {Number(job.enroute_stop_charge || 0) > 0 && ` (+Rs. ${job.enroute_stop_charge} stop)`}
                        {Number(job.prior_cancellation_fee_added || 0) > 0 &&
                          ` (incl. Rs. ${job.prior_cancellation_fee_added} cancel due)`}
                      </span>
                      <StatusBadge value={getRidePaymentBadgeState(job)} />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-emerald-200/70 text-[11px]">
                      <span className="text-amber-800">Less SafarGo Commission: -Rs. {job.commission_amount}</span>
                      <span className="text-sm font-extrabold text-[#008741]">Your Actual Net: Rs. {job.rider_earning}</span>
                    </div>
                    {Number(job.discount_amount || 0) > 0 && (
                      <div className="text-[11px] font-semibold text-teal-800">
                        Original Rs. {(Number(job.final_fare) + Number(job.discount_amount)).toFixed(0)} · Customer Discount -Rs. {job.discount_amount}
                      </div>
                    )}
                  </div>

                  {(job.status === 'assigned' || job.status === 'arrived') && (() => {
                    const jRule = bootstrap.pricing_rules?.find((r) => r.service_type === job.service_type);
                    const fMin = jRule?.wait_free_minutes ?? 5;
                    const cPerMin = jRule?.wait_charge_per_min ?? 10;
                    return (
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-amber-900">
                          Customer Wait (min) · Free {fMin}m, then Rs. {cPerMin}/m
                        </span>
                        <input
                          type="number"
                          min="0"
                          max="300"
                          placeholder="Auto timer"
                          value={waitDrafts[job.id] ?? ''}
                          onChange={(e) => setWaitDrafts((prev) => ({ ...prev, [job.id]: e.target.value }))}
                          className="w-24 px-2 py-1 rounded-lg border border-amber-300 bg-white text-slate-900 mono-num font-bold text-right"
                        />
                      </div>
                    );
                  })()}

                  {job.status === 'in_progress' &&
                    String(bootstrap?.settings?.stop_wait_timer_enabled ?? 'true').toLowerCase() !== 'false' && (() => {
                      const sFree = Number(bootstrap?.settings?.stop_wait_free_minutes ?? 2);
                      const sRate = Number(bootstrap?.settings?.stop_wait_charge_per_min ?? 10);
                      const isRunning = Boolean(job.stop_timer_started_at);
                      const liveSec = isRunning
                        ? Math.max(0, Math.floor((stopClockNow - new Date(job.stop_timer_started_at).getTime()) / 1000))
                        : 0;
                      const mm = String(Math.floor(liveSec / 60)).padStart(2, '0');
                      const ss = String(liveSec % 60).padStart(2, '0');
                      return (
                        <div className="p-3 rounded-xl bg-sky-50 border-2 border-sky-200 space-y-2 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="font-extrabold text-sky-950 inline-flex items-center gap-1.5">
                                <Clock className={`w-3.5 h-3.5 ${isRunning ? 'text-rose-600 animate-pulse' : 'text-sky-600'}`} />
                                En-Route Stop / Shop Wait Timer
                              </div>
                              <div className="text-sky-800/80 font-semibold">
                                Free {sFree}m, then Rs. {sRate}/min · Recorded: <strong>{job.enroute_stop_minutes || 0}m</strong> (Rs. {job.enroute_stop_charge || 0})
                              </div>
                            </div>
                            {isRunning && (
                              <span className="px-2.5 py-1 rounded-full bg-rose-600 text-white font-extrabold mono-num text-xs animate-pulse">
                                LIVE {mm}:{ss}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={stopBusyId === job.id}
                              onClick={() => handleStopTimer(job.id, isRunning ? 'pause' : 'start')}
                              className={`flex-1 py-2 px-3 rounded-lg font-extrabold text-white transition ${
                                isRunning ? 'bg-rose-600 hover:bg-rose-700' : 'bg-sky-600 hover:bg-sky-700'
                              }`}
                            >
                              {isRunning ? 'Pause Stop Timer & Apply Fare' : 'Start Stop / Wait Timer'}
                            </button>
                            <input
                              type="number"
                              min="0"
                              max="300"
                              placeholder="Min"
                              value={stopDrafts[job.id] ?? ''}
                              onChange={(e) => setStopDrafts((prev) => ({ ...prev, [job.id]: e.target.value }))}
                              className="w-16 px-2 py-2 rounded-lg border border-sky-300 bg-white text-slate-900 mono-num font-bold text-right"
                            />
                            <button
                              type="button"
                              disabled={stopBusyId === job.id || stopDrafts[job.id] === undefined || stopDrafts[job.id] === ''}
                              onClick={() => handleStopTimer(job.id, 'set', stopDrafts[job.id])}
                              className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold"
                            >
                              Set Min
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                  <div className="flex gap-2">
                    {job.status === 'assigned' && (
                      <button
                        onClick={() => handleStep(job.id, 'arrived')}
                        className="flex-1 py-3 rounded-xl bg-amber-500 text-white font-extrabold"
                      >
                        Mark Arrived at Pickup
                      </button>
                    )}
                    {(job.status === 'assigned' || job.status === 'arrived') && (
                      <button
                        onClick={() => handleStep(job.id, 'in_progress')}
                        className="flex-1 py-3 rounded-xl bg-teal-600 text-white font-extrabold"
                      >
                        Start Ride
                      </button>
                    )}
                    <button
                      onClick={() => handleStep(job.id, 'completed')}
                      className="flex-1 py-3 rounded-xl bg-[#009E4D] text-white font-extrabold"
                    >
                      Complete Trip
                    </button>
                  </div>

                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-extrabold text-rose-900 inline-flex items-center gap-1">
                      <Siren className="w-3.5 h-3.5 text-rose-600" />
                      Emergency Ride Safety: Police {policeNumber} · Rescue {rescueNumber}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <a href={`tel:${policeNumber}`} className="px-2 py-1 rounded-lg bg-rose-600 text-white font-bold">
                        Call {policeNumber}
                      </a>
                      <a href={`tel:${rescueNumber}`} className="px-2 py-1 rounded-lg bg-amber-600 text-white font-bold">
                        Call {rescueNumber}
                      </a>
                      <button
                        type="button"
                        onClick={() => setSosModalOpen(true)}
                        className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-bold"
                      >
                        SOS Alert
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}

            <div className="bg-white border border-slate-200/80 rounded-2xl divide-y divide-slate-100 text-xs">
              <div className="p-4 flex flex-wrap items-center justify-between gap-2">
                <span className="font-extrabold text-sm text-slate-900">
                  Completed Rides History ({completedJobs.length})
                </span>
                <span className="text-[11px] text-slate-500">
                  Every completed ride &amp; per-ride commission breakdown
                </span>
              </div>
              {completedJobs.length === 0 ? (
                <div className="p-6 text-center text-slate-500">
                  No completed rides recorded yet. Completed trips appear here automatically.
                </div>
              ) : (
                completedJobs.map((rj) => (
                  <div key={`done-${rj.id}`} className="p-3.5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="mono-num font-extrabold text-slate-900">{rj.booking_code}</span>
                        <StatusBadge value={rj.service_type} />
                        <StatusBadge value="completed" />
                        {rj.uses_topup_ride && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-bold">
                            -1 App Pass
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-500 mono-num">
                        {new Date(rj.completed_at || rj.created_at).toLocaleString()}
                      </span>
                    </div>
                    <div className="text-slate-700">
                      {(rj.pickup_zone || rj.pickup_address || 'Pickup')} → {(rj.drop_zone || rj.drop_address || 'Dropoff')}
                      {rj.customer_name && <span className="text-slate-500"> · {rj.customer_name}</span>}
                    </div>
                    {(rj.customer_rating != null || rj.customer_feedback) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        {rj.customer_rating != null && (
                          <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-extrabold mono-num">
                            <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                            {rj.customer_rating}/5
                          </span>
                        )}
                        {rj.customer_feedback && (
                          <span className="text-teal-800 font-semibold italic">“{rj.customer_feedback}”</span>
                        )}
                      </div>
                    )}
                    <div className="grid grid-cols-3 gap-2 pt-1 mono-num text-[11px] font-bold">
                      <span className="text-slate-800">Fare: Rs. {rj.final_fare}</span>
                      <span className="text-center text-amber-700">Comm.: -Rs. {rj.commission_amount}</span>
                      <span className="text-right text-[#008741]">Your Net: Rs. {rj.rider_earning}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 3: HISAB / LEDGER */}
        {tab === 'ledger' && (
          <div className="space-y-4">
            {renderTopupPackageCard({ compact: false })}

            {/* SECTION 2: PER-RIDE COMMISSION & EARNINGS WALLET (SEPARATE FROM APP FEE) */}
            <div className="bg-slate-900 text-white rounded-3xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-300 font-bold">
                  2. Ride Earnings &amp; Per-Ride Commission Wallet (Separate from App Fee)
                </span>
                {Number(summary.balance_due_to_admin || 0) <= 0 ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[11px] font-extrabold">
                    Commission Settled ✓
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[11px] font-extrabold mono-num">
                    Rs. {Number(summary.balance_due_to_admin || 0).toFixed(0)} Comm. Due
                  </span>
                )}
              </div>

              <div className="text-3xl font-extrabold mono-num text-amber-400">
                {Number(summary.balance_due_to_admin || 0) >= 0
                  ? `Rs. ${Number(summary.balance_due_to_admin || 0).toFixed(0)} Commission Payable to SafarGo`
                  : `Rs. ${Math.abs(Number(summary.balance_due_to_admin || 0)).toFixed(0)} SafarGo Owes You`}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2 border-t border-slate-800 text-xs mono-num">
                <div>
                  <div className="text-slate-400">Completed Rides</div>
                  <div className="font-extrabold">{summary.total_trips || completedJobs.length || 0}</div>
                </div>
                <div>
                  <div className="text-slate-400">Gross Fares</div>
                  <div className="font-bold">Rs. {Number(summary.total_gross_collected || 0).toFixed(0)}</div>
                </div>
                <div>
                  <div className="text-slate-400">SafarGo Commission</div>
                  <div className="font-bold text-amber-300">-Rs. {Number(summary.total_commission_generated || 0).toFixed(0)}</div>
                </div>
                <div>
                  <div className="text-slate-400">Your Ride Net</div>
                  <div className="font-extrabold text-emerald-400">Rs. {Number(summary.total_net_earned || 0).toFixed(0)}</div>
                </div>
                <div>
                  <div className="text-slate-400">Settled / Paid</div>
                  <div className="font-bold text-[#009E4D]">Rs. {Number(summary.total_settled_to_admin || 0).toFixed(0)}</div>
                </div>
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Pre-Paid App Access Fee passes only unlock duty access. Every completed ride separately calculates
                per-ride SafarGo commission and credits your Captain Ride Net above.
              </p>
            </div>

            {completedJobs.length > 0 && (
              <div className="bg-white border border-slate-200/80 rounded-2xl divide-y divide-slate-100 text-xs">
                <div className="p-4 flex items-center justify-between gap-2">
                  <span className="font-extrabold text-slate-900">
                    Completed Rides &amp; Commission Breakdown ({completedJobs.length})
                  </span>
                  <span className="text-[11px] text-slate-500">Per-Ride Gross, Comm. &amp; Net</span>
                </div>
                {completedJobs.map((j) => (
                  <div key={j.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 font-bold text-slate-900">
                        <span className="mono-num">{j.booking_code}</span>
                        <span className="text-[10px] uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                          {j.service_type?.replace('_', ' ')} · {j.payment_method}
                        </span>
                        {j.uses_topup_ride && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-bold">
                            -1 App Pass
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {(j.pickup_zone || j.pickup_address || 'Pickup')} → {(j.drop_zone || j.drop_address || 'Dropoff')}
                      </div>
                      <div className="text-[11px] text-slate-400 mono-num">
                        {new Date(j.completed_at || j.created_at).toLocaleString()}
                      </div>
                    </div>
                    <div className="text-right mono-num shrink-0 space-y-0.5">
                      <div className="font-bold text-slate-900">
                        Fare: Rs. {Number(j.final_fare || 0).toFixed(0)}
                      </div>
                      <div className="text-[11px] text-amber-700 font-bold">
                        Comm: -Rs. {Number(j.commission_amount || 0).toFixed(0)}
                      </div>
                      <div className="font-extrabold text-[#009E4D]">
                        Net: Rs. {Number(j.rider_earning || 0).toFixed(0)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {(Number(summary.balance_due_to_admin || 0) > 0 || !topupRequired || Number(summary.total_commission_generated || 0) > 0) && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setMsg('');
                  setErr('');
                  try {
                    await apiRequest('/api/riders/settlement-requests', {
                      method: 'POST',
                      body: {
                        amount: Number(commPayForm.amount || summary.balance_due_to_admin || 0),
                        payment_channel: commPayForm.payment_channel,
                        reference_no: commPayForm.reference_no.trim() || null,
                        note: commPayForm.note.trim() || null,
                      },
                    });
                    setCommPayForm({ amount: '', payment_channel: commPayForm.payment_channel, reference_no: '', note: '' });
                    setMsg('Ride commission settlement sent to SafarGo! It will mark Paid once confirmed.');
                    await loadAll();
                  } catch (e2) {
                    setErr(e2.message);
                  }
                }}
                className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-3 text-xs"
              >
                <div className="font-extrabold text-sm text-slate-900">
                  Send Ride Commission Settlement to SafarGo
                </div>
                <SafarGoPayBox
                  settings={bootstrap.settings}
                  selectedChannel={commPayForm.payment_channel}
                  showAllChannels={true}
                  amount={commPayForm.amount || (Number(summary.balance_due_to_admin || 0) > 0 ? Number(summary.balance_due_to_admin) : null)}
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={commPayForm.payment_channel}
                    onChange={(e) => setCommPayForm({ ...commPayForm, payment_channel: e.target.value })}
                    className="px-3 py-2.5 rounded-xl border border-slate-200/80 bg-slate-50/80 font-bold"
                  >
                    {DIGITAL_PAYMENT_CHANNELS.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.shortLabel} → SafarGo
                      </option>
                    ))}
                    <option value="cash">Cash Office Handover</option>
                  </select>
                  <input
                    type="number"
                    required
                    min="1"
                    placeholder={Number(summary.balance_due_to_admin || 0) > 0 ? `Amount (Due Rs.${summary.balance_due_to_admin})` : 'Amount (Rs.)'}
                    value={commPayForm.amount}
                    onChange={(e) => setCommPayForm({ ...commPayForm, amount: e.target.value })}
                    className="px-3 py-2.5 rounded-xl border border-slate-200/80 bg-slate-50/80 mono-num font-bold"
                  />
                  <input
                    type="text"
                    placeholder="Optional TID / Bank Ref #"
                    value={commPayForm.reference_no}
                    onChange={(e) => setCommPayForm({ ...commPayForm, reference_no: e.target.value })}
                    className="px-3 py-2.5 rounded-xl border border-slate-200/80 bg-slate-50/80 mono-num"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#009E4D] hover:bg-[#008741] text-white font-bold"
                >
                  Send Commission Settlement
                </button>
              </form>
            )}

            {(ledgerData.settlement_requests || []).length > 0 && (
              <div className="bg-white border border-slate-200/80 rounded-2xl divide-y divide-slate-100 text-xs">
                <div className="p-4 font-extrabold text-slate-900">Submitted Commission Transfers</div>
                {ledgerData.settlement_requests.map((r) => (
                  <div key={r.id} className="p-3.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900">
                        Rs. {r.amount} via <span className="uppercase">{r.payment_channel}</span> → {r.account_title || 'SafarGo'}
                      </div>
                      <div className="text-[11px] text-slate-500 mono-num">
                        {new Date(r.created_at).toLocaleString()} {r.reference_no ? `· Ref: ${r.reference_no}` : ''}
                      </div>
                    </div>
                    <StatusBadge value={r.status === 'pending' ? 'pending_approval' : r.status} />
                  </div>
                ))}
              </div>
            )}

            <div className="bg-white border border-slate-200/80 rounded-2xl divide-y divide-slate-100 text-xs">
              <div className="p-4 flex items-center justify-between gap-2">
                <span className="font-extrabold text-slate-900">
                  Ride Commission Ledger ({commissionEntries.length})
                </span>
                <span className="text-[11px] text-slate-500">App Fee entries tracked separately above</span>
              </div>
              {commissionEntries.length === 0 ? (
                <div className="p-6 text-center text-slate-500">No ride commission entries yet.</div>
              ) : (
                commissionEntries.map((e) => (
                  <div key={e.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 font-bold text-slate-800">
                        <span>{e.note}</span>
                        {(e.entry_type === 'settlement_to_admin' || e.entry_type === 'payout_to_rider') && (
                          <StatusBadge value="paid" />
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 mono-num">
                        {new Date(e.created_at).toLocaleString()} · {e.payment_channel}
                      </div>
                    </div>
                    <div className="text-right mono-num shrink-0">
                      <div className={`font-extrabold ${e.signed_delta > 0 ? 'text-amber-600' : 'text-[#009E4D]'}`}>
                        {e.signed_delta > 0 ? `+Rs.${e.signed_delta}` : `-Rs.${Math.abs(e.signed_delta)}`}
                      </div>
                      <div className="text-[11px] text-slate-500">Due Bal: Rs.{e.balance_after}</div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {bootstrap?.settings?.referral_program_enabled !== 'false' &&
              bootstrap?.settings?.referral_captain_enabled !== 'false' && (
                <ReferralCard
                  data={referralData}
                  onReload={() => loadAll(includeOtherVehicles, true)}
                  role="rider"
                  settings={bootstrap?.settings}
                />
              )}
          </div>
        )}

        {/* TAB 4: PROFILE & UNIFIED VERIFICATION DOCUMENTS (BIKE & CAR) */}
        {tab === 'profile' && (
          <form onSubmit={handleSaveCaptainProfile} className="space-y-4 text-xs">
            <div className="bg-white border border-slate-200/80 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                    <span>{user?.full_name}</span>
                    {rp?.is_verified && <ShieldCheck className="w-4 h-4 text-[#009E4D]" />}
                  </div>
                  <div className="text-slate-500 mono-num">
                    {user?.phone} · Credit Cap Rs. {rp?.credit_limit} · Rating ★ {rp?.rating_avg}
                  </div>
                </div>
                <StatusBadge value={rp?.is_verified ? 'verified' : rp?.verification_status || 'incomplete'} />
              </div>

              {rp?.verification_status === 'rejected' && rp?.verification_note && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-bold">
                  Verification Note: {rp.verification_note}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={profileForm.full_name}
                    onChange={(e) => setProfileForm({ ...profileForm, full_name: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Captain Vehicle Category</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setProfileForm({ ...profileForm, vehicle_type: 'bike' })}
                      className={`py-2.5 rounded-xl font-bold border inline-flex items-center justify-center gap-1.5 ${
                        profileForm.vehicle_type === 'bike'
                          ? 'bg-[#009E4D] text-white border-[#009E4D]'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      <Bike className="w-4 h-4" />
                      Motorbike
                    </button>
                    <button
                      type="button"
                      onClick={() => setProfileForm({ ...profileForm, vehicle_type: 'car' })}
                      className={`py-2.5 rounded-xl font-bold border inline-flex items-center justify-center gap-1.5 ${
                        profileForm.vehicle_type === 'car'
                          ? 'bg-[#009E4D] text-white border-[#009E4D]'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      <Car className="w-4 h-4" />
                      AC Car
                    </button>
                  </div>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    {profileForm.vehicle_type === 'car' ? 'Car Model' : 'Bike Model'}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={profileForm.vehicle_type === 'car' ? 'Suzuki Alto / Toyota Corolla' : 'Honda CD-70 / CG-125'}
                    value={profileForm.bike_model}
                    onChange={(e) => setProfileForm({ ...profileForm, bike_model: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    {profileForm.vehicle_type === 'car' ? 'Car Number Plate' : 'Bike Number Plate'}
                  </label>
                  <input
                    type="text"
                    required
                    value={profileForm.bike_plate}
                    onChange={(e) => setProfileForm({ ...profileForm, bike_plate: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 uppercase mono-num"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">CNIC Number</label>
                  <input
                    type="text"
                    placeholder="13503-XXXXXXX-X"
                    value={profileForm.cnic_number}
                    onChange={(e) => setProfileForm({ ...profileForm, cnic_number: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 mono-num"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Driving License #</label>
                  <input
                    type="text"
                    placeholder="License #"
                    value={profileForm.license_no}
                    onChange={(e) => setProfileForm({ ...profileForm, license_no: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Primary Hub / Zone</label>
                <select
                  value={profileForm.zone_name}
                  onChange={(e) => setProfileForm({ ...profileForm, zone_name: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 font-semibold"
                >
                  {bootstrap.zones.map((z) => (
                    <option key={z.id} value={z.name}>
                      {z.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="bg-white border border-slate-200/80 rounded-2xl p-5 space-y-3">
              <div>
                <div className="text-sm font-extrabold text-slate-900">
                  Captain Verification Documents ({profileForm.vehicle_type === 'car' ? 'AC Car Captain' : 'Bike Captain'})
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Upload all 4 required documents (Selfie, {profileForm.vehicle_type === 'car' ? 'AC Car' : 'Bike'} Photo, CNIC Front, CNIC Back / License) plus your CNIC number and tap Save. Uploaded photos are saved automatically; verification activates after Admin review.
                </p>
              </div>

              {(() => {
                const draftMissing = [
                  !profileForm.rider_photo && 'Captain Selfie / Photo',
                  !profileForm.vehicle_photo && (profileForm.vehicle_type === 'car' ? 'Car Photo' : 'Bike Photo'),
                  !profileForm.cnic_front_photo && 'CNIC Front Photo',
                  !profileForm.cnic_back_photo && 'CNIC Back / Driving License',
                  !(profileForm.cnic_number || '').trim() && 'CNIC Number',
                  !(profileForm.bike_model || '').trim() && 'Vehicle Model',
                  !(profileForm.bike_plate || '').trim() && 'Number Plate',
                ].filter(Boolean);
                if (draftMissing.length > 0) {
                  return (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-[11px] font-bold">
                      Remaining Documents Required ({4 - [profileForm.rider_photo, profileForm.vehicle_photo, profileForm.cnic_front_photo, profileForm.cnic_back_photo].filter(Boolean).length} photos missing):{' '}
                      <span className="text-rose-700">{draftMissing.join(' · ')}</span>
                      <div className="text-[10px] text-amber-800 mt-1">
                        Your uploaded files are saved safely on Save, and online duty opens once all documents are completed and verified by Admin.
                      </div>
                    </div>
                  );
                }
                if (!rp?.is_verified) {
                  return (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[#008741] text-[11px] font-bold">
                      All 4 documents complete — tap Save and wait for Admin verification approval.
                    </div>
                  );
                }
                return null;
              })()}

              <CaptainPhotoUploads
                vehicleType={profileForm.vehicle_type}
                photos={profileForm}
                onChangePhoto={(k, val) => setProfileForm((prev) => ({ ...prev, [k]: val }))}
              />

              <button
                type="submit"
                disabled={savingProfile}
                className="w-full py-3 rounded-xl bg-[#009E4D] hover:bg-[#008741] text-white font-extrabold text-sm transition disabled:opacity-60"
              >
                {savingProfile ? 'Saving & Uploading Photos...' : 'Save Profile & Submit Verification Docs'}
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenDownloads}
              className="w-full py-3 rounded-xl bg-teal-600 text-white font-bold inline-flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              Open SafarGo App Download Center
            </button>
          </form>
        )}
      </main>

      <EmergencySosModal
        isOpen={sosModalOpen}
        onClose={() => setSosModalOpen(false)}
        role="rider"
        settings={bootstrap?.settings || {}}
        activeBooking={activeJobs[0] || null}
        fallbackCoords={
          rp?.current_lat != null
            ? { lat: rp.current_lat, lng: rp.current_lng, zone_name: rp.zone_name }
            : null
        }
        mySosHistory={mySosHistory}
        onTriggered={() => loadAll()}
      />

      {/* Bottom Captain Navigation — HD Contrast Boxes with 3rd-Color Hover */}
      <nav className="fixed bottom-0 inset-x-0 z-30 bg-slate-950/95 backdrop-blur-md border-t border-slate-800/90 px-2 sm:px-4 py-2 shadow-[0_-10px_28px_-6px_rgba(15,23,42,0.5)]">
        <div className="max-w-3xl mx-auto grid grid-cols-4 gap-1.5 sm:gap-2.5">
          {[
            {
              id: 'duty',
              label: 'Duty',
              icon: isCarCaptain ? Car : Bike,
              activeCls:
                'bg-gradient-to-br from-emerald-500 via-[#00A651] to-teal-500 border-white text-white shadow-lg shadow-emerald-500/40 ring-2 ring-emerald-300/80 -translate-y-0.5 hover:from-amber-500 hover:via-orange-500 hover:to-rose-500 hover:border-amber-200 hover:shadow-orange-500/40',
              restCls:
                'bg-gradient-to-br from-emerald-950 via-emerald-900 to-teal-950 border-emerald-400/50 text-emerald-100 shadow-sm hover:from-amber-500 hover:via-orange-500 hover:to-rose-500 hover:border-amber-200 hover:text-white hover:shadow-lg hover:shadow-orange-500/40 hover:-translate-y-0.5',
            },
            {
              id: 'active',
              label: `Active (${activeJobs.length})`,
              icon: CheckCircle2,
              activeCls:
                'bg-gradient-to-br from-sky-500 via-blue-600 to-indigo-600 border-white text-white shadow-lg shadow-blue-500/40 ring-2 ring-sky-300/80 -translate-y-0.5 hover:from-fuchsia-600 hover:via-pink-600 hover:to-rose-600 hover:border-pink-200 hover:shadow-fuchsia-500/40',
              restCls:
                'bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-950 border-sky-400/50 text-sky-100 shadow-sm hover:from-fuchsia-600 hover:via-pink-600 hover:to-rose-600 hover:border-pink-200 hover:text-white hover:shadow-lg hover:shadow-fuchsia-500/40 hover:-translate-y-0.5',
            },
            {
              id: 'ledger',
              label: 'Wallet',
              icon: Wallet,
              activeCls:
                'bg-gradient-to-br from-amber-500 via-orange-500 to-red-500 border-white text-white shadow-lg shadow-orange-500/40 ring-2 ring-amber-300/80 -translate-y-0.5 hover:from-cyan-500 hover:via-teal-500 hover:to-emerald-500 hover:border-cyan-200 hover:shadow-cyan-500/40',
              restCls:
                'bg-gradient-to-br from-slate-900 via-amber-950 to-orange-950 border-amber-400/50 text-amber-100 shadow-sm hover:from-cyan-500 hover:via-teal-500 hover:to-emerald-500 hover:border-cyan-200 hover:text-white hover:shadow-lg hover:shadow-cyan-500/40 hover:-translate-y-0.5',
            },
            {
              id: 'profile',
              label: rp?.is_verified ? 'Profile' : 'Profile (!)',
              icon: User,
              activeCls:
                'bg-gradient-to-br from-violet-500 via-purple-600 to-fuchsia-600 border-white text-white shadow-lg shadow-purple-500/40 ring-2 ring-purple-300/80 -translate-y-0.5 hover:from-rose-600 hover:via-red-600 hover:to-pink-600 hover:border-rose-200 hover:shadow-rose-500/40',
              restCls:
                'bg-gradient-to-br from-slate-900 via-violet-950 to-purple-950 border-violet-400/50 text-violet-100 shadow-sm hover:from-rose-600 hover:via-red-600 hover:to-pink-600 hover:border-rose-200 hover:text-white hover:shadow-lg hover:shadow-rose-500/40 hover:-translate-y-0.5',
            },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`py-2 px-1 rounded-2xl border-2 flex flex-col items-center justify-center gap-1 text-[11px] sm:text-xs font-extrabold transition-all duration-200 cursor-pointer group ${
                  active ? item.activeCls : item.restCls
                }`}
              >
                <span
                  className={`w-7 h-7 rounded-xl flex items-center justify-center transition ${
                    active ? 'bg-white text-slate-950 shadow-sm' : 'bg-white/15 text-white group-hover:bg-white/25'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </span>
                <span className="truncate max-w-full tracking-tight">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
