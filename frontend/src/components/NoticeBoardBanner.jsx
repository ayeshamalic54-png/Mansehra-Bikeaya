import React from 'react';
import { Bike, Car, Megaphone, Sparkles, Users } from 'lucide-react';

export const NOTICE_THEMES = {
  violet: {
    label: 'Royal Purple',
    swatch: 'from-violet-600 to-fuchsia-600',
    wrapper:
      'from-violet-700 via-purple-700 to-fuchsia-700 border-fuchsia-300/80 shadow-xl shadow-fuchsia-600/25',
    badge: 'bg-amber-300 text-slate-950',
    rolePill: 'bg-white/20 text-white border-white/30',
    topStripe: 'from-amber-300 via-pink-300 to-cyan-300',
  },
  emerald: {
    label: 'Emerald Gold',
    swatch: 'from-emerald-600 to-teal-600',
    wrapper:
      'from-emerald-700 via-[#009E4D] to-teal-700 border-emerald-300/80 shadow-xl shadow-emerald-600/25',
    badge: 'bg-amber-300 text-slate-950',
    rolePill: 'bg-white/20 text-white border-white/30',
    topStripe: 'from-amber-300 via-lime-200 to-cyan-300',
  },
  sky: {
    label: 'Sky Electric',
    swatch: 'from-sky-500 to-indigo-600',
    wrapper:
      'from-sky-600 via-blue-700 to-indigo-800 border-sky-300/80 shadow-xl shadow-sky-600/25',
    badge: 'bg-amber-300 text-slate-950',
    rolePill: 'bg-white/20 text-white border-white/30',
    topStripe: 'from-cyan-300 via-amber-300 to-sky-200',
  },
  amber: {
    label: 'Sunset Gold',
    swatch: 'from-amber-500 to-rose-600',
    wrapper:
      'from-amber-600 via-orange-600 to-rose-600 border-amber-200 shadow-xl shadow-orange-600/25',
    badge: 'bg-white text-slate-950',
    rolePill: 'bg-slate-950/30 text-white border-white/30',
    topStripe: 'from-yellow-200 via-white to-rose-200',
  },
  rose: {
    label: 'Crimson Alert',
    swatch: 'from-rose-600 to-red-700',
    wrapper:
      'from-rose-700 via-red-700 to-pink-700 border-rose-300/80 shadow-xl shadow-rose-600/25',
    badge: 'bg-amber-300 text-slate-950',
    rolePill: 'bg-white/20 text-white border-white/30',
    topStripe: 'from-amber-300 via-rose-200 to-orange-300',
  },
};

export const NOTICE_AUDIENCE_META = {
  customer: {
    label: 'Customer Notice Board',
    pill: 'CUSTOMERS ONLY',
    defaultTheme: 'violet',
    icon: Users,
  },
  bike: {
    label: 'Bike Captain Notice Board',
    pill: 'BIKE CAPTAINS ONLY',
    defaultTheme: 'emerald',
    icon: Bike,
  },
  car: {
    label: 'AC Car Captain Notice Board',
    pill: 'AC CAR CAPTAINS ONLY',
    defaultTheme: 'sky',
    icon: Car,
  },
};

export function NoticeBoardBanner({ audience = 'customer', settings = {}, previewData = null }) {
  const meta = NOTICE_AUDIENCE_META[audience] || NOTICE_AUDIENCE_META.customer;
  const prefix = `notice_${audience}`;

  const rawEnabled = previewData
    ? previewData.enabled
    : settings?.[`${prefix}_enabled`];
  const isEnabled = String(rawEnabled ?? 'false').toLowerCase() === 'true';

  const title = String(
    previewData ? previewData.title ?? '' : settings?.[`${prefix}_title`] ?? ''
  ).trim();
  const body = String(
    previewData ? previewData.body ?? '' : settings?.[`${prefix}_body`] ?? ''
  ).trim();
  const themeKey = String(
    (previewData ? previewData.theme : settings?.[`${prefix}_theme`]) || meta.defaultTheme
  ).toLowerCase();
  const theme = NOTICE_THEMES[themeKey] || NOTICE_THEMES[meta.defaultTheme];

  if (!previewData && (!isEnabled || (!title && !body))) {
    return null;
  }

  const RoleIcon = meta.icon;

  return (
    <div
      className={`relative overflow-hidden rounded-3xl border-2 bg-gradient-to-br text-white transition-all duration-300 ${theme.wrapper}`}
    >
      {/* Top Colorful Shimmer Strip */}
      <div className={`h-1.5 w-full bg-gradient-to-r ${theme.topStripe}`} />

      {/* Decorative Soft Glow Orbs */}
      <div className="pointer-events-none absolute -top-10 -right-10 w-36 h-36 rounded-full bg-white/15 blur-2xl" />
      <div className="pointer-events-none absolute -bottom-12 -left-10 w-36 h-36 rounded-full bg-amber-300/20 blur-2xl" />

      <div className="relative p-4 sm:p-5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold inline-flex items-center gap-1 shadow-xs ${theme.badge}`}>
              <Sparkles className="w-3 h-3 animate-pulse" />
              SAFARGO NOTICE BOARD
            </span>
            <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold inline-flex items-center gap-1 ${theme.rolePill}`}>
              <RoleIcon className="w-3 h-3" />
              {meta.pill}
            </span>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-black/25 border border-white/25 text-[10px] font-extrabold tracking-wide uppercase inline-flex items-center gap-1">
            <span className={`w-2 h-2 rounded-full ${isEnabled ? 'bg-emerald-300 animate-ping' : 'bg-slate-300'}`} />
            {isEnabled ? 'Live Notice' : 'OFF (Preview)'}
          </span>
        </div>

        <div className="flex items-start gap-3">
          <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-white/20 backdrop-blur-sm border border-white/35 flex items-center justify-center shrink-0 shadow-md">
            <Megaphone className="w-5 h-5 text-amber-200" />
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            {title && (
              <h3 dir="auto" className="text-sm sm:text-base font-extrabold text-white drop-shadow-xs leading-snug">
                {title}
              </h3>
            )}
            {body ? (
              <div
                dir="auto"
                className="rounded-2xl bg-black/20 backdrop-blur-xs border border-white/25 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-white/95 leading-relaxed whitespace-pre-line shadow-inner"
              >
                {body}
              </div>
            ) : (
              previewData && (
                <div className="rounded-2xl bg-black/15 border border-dashed border-white/30 px-3.5 py-2 text-xs text-white/75 italic">
                  Type a message above to preview how your notice looks to users...
                </div>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
