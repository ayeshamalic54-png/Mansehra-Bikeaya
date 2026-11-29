let audioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function unlockRideAlertAudio() {
  try {
    getAudioContext();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
    }
  } catch {
    // ignore audio unlock errors
  }
}

export function setupGlobalAudioUnlock() {
  if (typeof window === 'undefined') return () => {};
  const onInteract = () => {
    unlockRideAlertAudio();
  };
  window.addEventListener('pointerdown', onInteract, { once: true, passive: true });
  window.addEventListener('keydown', onInteract, { once: true, passive: true });
  return () => {
    window.removeEventListener('pointerdown', onInteract);
    window.removeEventListener('keydown', onInteract);
  };
}

export function isVoiceAlertsEnabled(role = 'admin') {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    const raw = window.localStorage.getItem(`safargo_voice_alert_${role}`);
    return raw === null ? true : raw !== 'false';
  } catch {
    return true;
  }
}

export function setVoiceAlertsEnabled(role = 'admin', enabled = true) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(`safargo_voice_alert_${role}`, enabled ? 'true' : 'false');
    }
  } catch {
    // ignore storage errors
  }
}

export async function requestRideNotificationsPermission() {
  unlockRideAlertAudio();
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'default') {
    try {
      return await Notification.requestPermission();
    } catch {
      return Notification.permission;
    }
  }
  return Notification.permission;
}

export function playRideAlertChime(variant = 'captain') {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(
        variant === 'sos'
          ? [450, 90, 450, 90, 550]
          : variant === 'admin' || variant === 'closest'
          ? [320, 80, 320, 80, 380]
          : [260, 80, 260, 80, 280]
      );
    }
    const ctx = getAudioContext();
    if (!ctx) return;

    const compressor = ctx.createDynamicsCompressor ? ctx.createDynamicsCompressor() : null;
    if (compressor) {
      compressor.connect(ctx.destination);
    }
    const outputNode = compressor || ctx.destination;

    const now = ctx.currentTime;
    const baseNotes =
      variant === 'sos'
        ? [1046.5, 1396.91, 1046.5, 1396.91, 1046.5]
        : variant === 'closest' || variant === 'admin'
        ? [880, 1174.66, 1396.91, 1760, 1174.66, 1567.98]
        : [783.99, 1046.5, 1318.51, 1567.98];

    const stepSec = 0.13;
    const peakGain = variant === 'sos' ? 0.85 : 0.72;

    baseNotes.forEach((freq, idx) => {
      const startAt = now + idx * stepSec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = variant === 'sos' ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, startAt);
      gain.gain.setValueAtTime(0.001, startAt);
      gain.gain.exponentialRampToValueAtTime(peakGain, startAt + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.34);
      osc.connect(gain);
      gain.connect(outputNode);
      osc.start(startAt);
      osc.stop(startAt + 0.36);
    });
  } catch {
    // ignore browser autoplay restriction until next user interaction
  }
}

export function speakRideVoiceAlert(message, { interrupt = true, delayMs = 650, role = 'admin', force = false } = {}) {
  try {
    if (!force && !isVoiceAlertsEnabled(role)) return false;
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !message) return false;

    const runSpeak = () => {
      try {
        const synth = window.speechSynthesis;
        if (interrupt) synth.cancel();
        const utter = new SpeechSynthesisUtterance(message);
        utter.volume = 1.0; // Maximum clear speech loudness
        utter.rate = 0.96;
        utter.pitch = 1.05;
        const voices = synth.getVoices ? synth.getVoices() : [];
        const preferred =
          voices.find((v) => /ur|hi|en-in|en-gb|en-us/i.test(v.lang)) || voices[0] || null;
        if (preferred) utter.voice = preferred;
        synth.speak(utter);
      } catch {
        // ignore speech synthesis restrictions
      }
    };

    if (delayMs > 0) {
      setTimeout(runSpeak, delayMs);
    } else {
      runSpeak();
    }
    return true;
  } catch {
    return false;
  }
}

const SERVICE_SPEECH = {
  bike_ride: 'Bike Ride',
  car_ride: 'AC Car Ride',
  parcel: 'Express Parcel',
  errand: 'Bazaar Errand',
};

export function announceNewBookingVoice(booking, role = 'admin', opts = {}) {
  if (!booking) return false;
  const serviceName = SERVICE_SPEECH[booking.service_type] || 'SafarGo Ride';
  const fare = Number(booking.final_fare || 0).toFixed(0);
  const pickup = booking.pickup_zone || 'Pickup';
  const drop = booking.drop_zone || 'Drop';

  if (role === 'admin') {
    const cust = booking.customer?.full_name || 'Customer';
    const isRepeat = booking.customer_history?.is_repeat_customer;
    const repeatNote = isRepeat
      ? `Repeat customer, ${booking.customer_history.previous_bookings_count} pichli bookings.`
      : '';
    const capNote =
      opts.isWaitingEscalation
        ? 'Customer abhi tak rider ka intezar kar raha hai, please captain assign karein!'
        : booking.nearest_captains?.length > 0
        ? `Qareebi captain ${booking.nearest_captains[0].full_name} online hai.`
        : 'Koi online captain qareeb nahi, rider check karein.';
    const text = `Attention Admin! Nayi SafarGo booking ${booking.booking_code} aa gayi hai! ${serviceName}. ${cust}, ${pickup} se ${drop}, kiraya ${fare} rupay. ${repeatNote} ${capNote}`;
    return speakRideVoiceAlert(text, { role: 'admin', delayMs: 700, force: Boolean(opts.force) });
  }

  const net = Number(booking.rider_earning ?? booking.final_fare ?? 0).toFixed(0);
  const closestPart = booking.is_closest_captain
    ? `Aap sab se qareeb hain, sirf ${booking.captain_distance_km ?? ''} kilometer door.`
    : '';
  const repeatPart = booking.customer_history?.is_repeat_customer
    ? 'Repeat customer order hai.'
    : '';
  const text = `Naya SafarGo ride order! ${serviceName}! ${pickup} se ${drop}, kiraya ${fare} rupay, aap ki kamai ${net} rupay! ${closestPart} ${repeatPart}`;
  return speakRideVoiceAlert(text, { role: 'rider', delayMs: 650, force: Boolean(opts.force) });
}

export function showBrowserRideNotification(title, body, tag = 'safargo-alert') {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    const n = new Notification(title, {
      body,
      icon: '/icon-192.png?v=2',
      badge: '/icon-192.png?v=2',
      tag,
      renotify: true,
    });
    setTimeout(() => {
      try {
        n.close();
      } catch {
        // ignore close failure
      }
    }, 9000);
  } catch {
    // ignore desktop/Android WebView Notification edge cases
  }
}
