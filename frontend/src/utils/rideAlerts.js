let audioCtx = null;
let activeAlertAudio = null;
let activeAudioSource = null;

function getApiBaseUrl() {
  return (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
}

function stopActiveAlertAudio() {
  try {
    if (activeAudioSource) {
      activeAudioSource.stop();
      activeAudioSource.disconnect();
      activeAudioSource = null;
    }
  } catch {
    activeAudioSource = null;
  }
  try {
    if (activeAlertAudio) {
      activeAlertAudio.pause();
      activeAlertAudio.src = '';
      activeAlertAudio = null;
    }
  } catch {
    activeAlertAudio = null;
  }
}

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

function pickBestUrduVoice(voices = []) {
  if (!Array.isArray(voices) || voices.length === 0) return null;
  return (
    voices.find((v) => /^ur[-_]?pk/i.test(v.lang)) ||
    voices.find((v) => /^ur\b/i.test(v.lang)) ||
    voices.find((v) => /^hi\b/i.test(v.lang)) ||
    null
  );
}

function speakWithWebSpeech(message, fallbackText = '', { interrupt = true } = {}) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !message) return false;
  try {
    const synth = window.speechSynthesis;
    if (interrupt) synth.cancel();
    const voices = synth.getVoices ? synth.getVoices() : [];
    const urduVoice = pickBestUrduVoice(voices);
    const hasUrduVoice = Boolean(urduVoice && /^ur\b/i.test(urduVoice.lang));
    const spokenText = hasUrduVoice || voices.length === 0 ? message : fallbackText || message;

    const utter = new SpeechSynthesisUtterance(spokenText);
    utter.lang = urduVoice?.lang || 'ur-PK';
    utter.volume = 1.0;
    utter.rate = 0.94;
    utter.pitch = 1.06;
    if (urduVoice) {
      utter.voice = urduVoice;
    }
    synth.speak(utter);
    return true;
  } catch {
    return false;
  }
}

async function fetchUrduTtsArrayBuffer(ttsUrl) {
  if (typeof fetch !== 'function') return null;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 6500) : null;
  try {
    const resp = await fetch(ttsUrl, ctrl ? { signal: ctrl.signal } : undefined);
    if (!resp.ok) return null;
    return await resp.arrayBuffer();
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function playDecodedAudioBuffer(ctx, audioBuffer, playbackRate = 1.03) {
  const source = ctx.createBufferSource();
  source.buffer = audioBuffer;
  source.playbackRate.value = playbackRate;
  const gain = ctx.createGain();
  gain.gain.value = 1.25;
  const compressor = ctx.createDynamicsCompressor ? ctx.createDynamicsCompressor() : null;
  source.connect(gain);
  if (compressor) {
    gain.connect(compressor);
    compressor.connect(ctx.destination);
  } else {
    gain.connect(ctx.destination);
  }
  activeAudioSource = source;
  source.onended = () => {
    if (activeAudioSource === source) activeAudioSource = null;
  };
  source.start(0);
}

export function speakRideVoiceAlert(
  message,
  { interrupt = true, delayMs = 650, role = 'admin', force = false, fallbackText = '' } = {}
) {
  try {
    if (!force && !isVoiceAlertsEnabled(role)) return false;
    if (typeof window === 'undefined' || !message) return false;

    const trimmed = String(message).trim().slice(0, 410);
    const ttsUrl = `${getApiBaseUrl()}/api/public/tts/urdu?text=${encodeURIComponent(trimmed)}`;
    // Pre-fetch MP3 immediately so audio starts right after the musical chime ends
    const audioDataPromise = fetchUrduTtsArrayBuffer(ttsUrl);

    const runSpeak = async () => {
      try {
        if (interrupt) {
          stopActiveAlertAudio();
          if ('speechSynthesis' in window) {
            window.speechSynthesis.cancel();
          }
        }
        const rawBuf = await audioDataPromise;
        if (rawBuf && rawBuf.byteLength > 0) {
          const ctx = getAudioContext();
          if (ctx && typeof ctx.decodeAudioData === 'function') {
            try {
              if (ctx.state === 'suspended') {
                await ctx.resume().catch(() => {});
              }
              const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
              if (ctx.state === 'running') {
                playDecodedAudioBuffer(ctx, decoded, 1.03);
                return;
              }
            } catch {
              // fallback to HTMLAudioElement below
            }
          }
          if (typeof Audio !== 'undefined' && typeof URL !== 'undefined' && typeof Blob !== 'undefined') {
            const blobUrl = URL.createObjectURL(new Blob([rawBuf], { type: 'audio/mpeg' }));
            const audio = new Audio(blobUrl);
            audio.volume = 1.0;
            audio.playbackRate = 1.03;
            activeAlertAudio = audio;
            let fellBack = false;
            const cleanup = () => {
              try {
                URL.revokeObjectURL(blobUrl);
              } catch {
                // ignore revoke errors
              }
            };
            const triggerFallback = () => {
              cleanup();
              if (fellBack) return;
              fellBack = true;
              if (activeAlertAudio === audio) activeAlertAudio = null;
              speakWithWebSpeech(trimmed, fallbackText, { interrupt });
            };
            audio.onerror = triggerFallback;
            audio.onended = () => {
              cleanup();
              if (activeAlertAudio === audio) activeAlertAudio = null;
            };
            const playPromise = audio.play();
            if (playPromise && typeof playPromise.catch === 'function') {
              playPromise.catch(triggerFallback);
            }
            return;
          }
        }
        speakWithWebSpeech(trimmed, fallbackText, { interrupt });
      } catch {
        speakWithWebSpeech(message, fallbackText, { interrupt });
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

const SERVICE_SPEECH_URDU = {
  bike_ride: 'بائیک رائیڈ',
  car_ride: 'اے سی کار رائیڈ',
  parcel: 'پارسل ڈیلیوری',
  errand: 'بازار سامان رائیڈ',
};

const SERVICE_SPEECH_ROMAN = {
  bike_ride: 'Bike Ride',
  car_ride: 'AC Car Ride',
  parcel: 'Parcel Delivery',
  errand: 'Bazaar Errand',
};

function shortSpokenZone(zoneName, defaultLabel) {
  const raw = String(zoneName || '').trim();
  if (!raw) return defaultLabel;
  return raw.replace(/^[^—]+—\s*/u, '').trim() || raw;
}

export function announceNewBookingVoice(booking, role = 'admin', opts = {}) {
  if (!booking) return false;
  const serviceUrdu = SERVICE_SPEECH_URDU[booking.service_type] || 'سفر گو رائیڈ';
  const serviceRoman = SERVICE_SPEECH_ROMAN[booking.service_type] || 'SafarGo Ride';
  const fare = Number(booking.final_fare || 0).toFixed(0);
  const pickup = shortSpokenZone(booking.pickup_zone, 'پک اپ');
  const drop = shortSpokenZone(booking.drop_zone, 'ڈراپ');
  const custName = (booking.customer?.full_name || 'معزز کسٹمر').trim();
  const isRepeat = Boolean(booking.customer_history?.is_repeat_customer);

  if (role === 'admin') {
    const capName = booking.nearest_captains?.[0]?.full_name || '';
    const extraUrdu = opts.isWaitingEscalation
      ? 'کسٹمر انتظار کر رہے ہیں،'
      : isRepeat
      ? 'پرانے کسٹمر ہیں،'
      : capName
      ? `قریبی رائیڈر ${capName} آن لائن ہے،`
      : '';
    const urduText = `ایڈمن توجہ فرمائیں! کسٹمر ${custName} کی نئی ${serviceUrdu} بک ہو گئی ہے۔ کرایہ ${fare} روپے، ${pickup} سے ${drop}۔ ${extraUrdu} برائے مہربانی رائیڈر بکنگ کنفرم کریں!`;
    const fallbackText = `Admin tawajjo farmain! Customer ${custName} ki nayi ${serviceRoman} book ho gayi hai. Kiraya ${fare} rupay, ${pickup} se ${drop}. Baraye mehrbani rider booking confirm karein!`;
    return speakRideVoiceAlert(urduText, {
      role: 'admin',
      delayMs: 700,
      force: Boolean(opts.force),
      fallbackText,
    });
  }

  const net = Number(booking.rider_earning ?? booking.final_fare ?? 0).toFixed(0);
  const netUrdu = net !== fare ? ` آپ کی کمائی ${net} روپے،` : '';
  const closestUrdu = booking.is_closest_captain ? ' آپ سب سے قریب ہیں۔' : '';
  const urduText = `السلام علیکم! نئی ${serviceUrdu} آ گئی ہے۔ کسٹمر ${custName}، کرایہ ${fare} روپے،${netUrdu} ${pickup} سے ${drop}۔ برائے مہربانی رائیڈر بکنگ کنفرم کریں!${closestUrdu}`;
  const fallbackText = `Assalam o Alaikum! Nayi ${serviceRoman} aa gayi hai. Customer ${custName}, kiraya ${fare} rupay, ${pickup} se ${drop}. Baraye mehrbani rider booking confirm karein!`;
  return speakRideVoiceAlert(urduText, {
    role: 'rider',
    delayMs: 650,
    force: Boolean(opts.force),
    fallbackText,
  });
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
