import React, { useState } from 'react';
import { ChevronDown, ChevronUp, History, Star } from 'lucide-react';
import { StatusBadge } from './StatusBadge';

export function CustomerHistoryBadge({
  history,
  rating = null,
  feedback = null,
  dark = false,
  compact = false,
}) {
  const [expanded, setExpanded] = useState(false);

  const hasCurrentFeedback = rating != null || Boolean((feedback || '').trim());
  if (!history && !hasCurrentFeedback) return null;

  const isRepeat = Boolean(history?.is_repeat_customer);
  const prevCount = Number(history?.previous_bookings_count || 0);
  const compCount = Number(history?.completed_count || 0);
  const cancCount = Number(history?.cancelled_count || 0);
  const avgRating = history?.avg_rating;
  const ratingCount = Number(history?.rating_count || 0);
  const latestFeedback = history?.latest_feedback;
  const recentRecords = history?.recent_records || [];

  return (
    <div className="space-y-1.5 text-[11px]">
      <div className="flex flex-wrap items-center gap-1.5">
        {history &&
          (isRepeat ? (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-extrabold border ${
                dark
                  ? 'bg-amber-300 text-slate-950 border-amber-200'
                  : 'bg-amber-100 text-amber-950 border-amber-300'
              }`}
            >
              <History className="w-3 h-3 shrink-0" />
              Repeat Customer · {prevCount} {prevCount === 1 ? 'Prior Ride' : 'Prior Rides'}
              {!compact && ` (${compCount} Done${cancCount > 0 ? `, ${cancCount} Canc` : ''})`}
            </span>
          ) : (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold border ${
                dark
                  ? 'bg-white/15 text-emerald-100 border-white/25'
                  : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
            >
              New Customer (1st Booking)
            </span>
          ))}

        {avgRating != null && (
          <span
            className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full font-extrabold mono-num border ${
              dark
                ? 'bg-emerald-950/60 text-amber-300 border-emerald-300/30'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
            {avgRating}/5 ({ratingCount})
          </span>
        )}

        {rating != null && (
          <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full font-extrabold bg-teal-50 text-teal-800 border border-teal-200 mono-num">
            <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
            Rated {rating}/5
          </span>
        )}

        {isRepeat && recentRecords.length > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((v) => !v);
            }}
            className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full font-extrabold border transition ${
              dark
                ? 'bg-slate-950/40 text-white border-white/30 hover:bg-slate-950/70'
                : 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'
            }`}
          >
            {expanded ? 'Hide Record' : `View Record (${recentRecords.length})`}
            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        )}
      </div>

      {!expanded && (feedback || latestFeedback) && (
        <div
          className={`text-[11px] font-semibold italic ${
            dark ? 'text-emerald-100' : 'text-slate-600'
          }`}
        >
          {feedback ? `Feedback: “${feedback}”` : `Last Feedback: “${latestFeedback}”`}
        </div>
      )}

      {expanded && recentRecords.length > 0 && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 space-y-1.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 font-extrabold text-[10px] uppercase tracking-wide text-slate-500">
            <span>Customer Previous Booking Record</span>
            <span className="mono-num text-emerald-700">
              Total Spent: Rs. {Number(history?.total_spent || 0).toFixed(0)} · {Number(history?.total_km || 0)} km
            </span>
          </div>
          <div className="space-y-1 max-h-44 overflow-y-auto">
            {recentRecords.map((rec) => (
              <div
                key={rec.id}
                className="p-2 rounded-lg bg-white border border-slate-200/80 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mono-num font-extrabold text-slate-900">{rec.booking_code}</span>
                    <StatusBadge value={rec.status} />
                    <span className="mono-num text-slate-600">{rec.distance_km} km</span>
                    <span className="mono-num font-bold text-slate-900">Rs. {rec.final_fare}</span>
                  </div>
                  <div className="text-[10px] text-slate-600">
                    {rec.pickup_zone} &rarr; {rec.drop_zone}
                    {rec.rider_name ? ` · Captain: ${rec.rider_name}` : ''}
                  </div>
                  {rec.customer_feedback && (
                    <div className="text-[10px] text-teal-800 font-semibold italic">
                      “{rec.customer_feedback}”
                    </div>
                  )}
                </div>
                {rec.customer_rating != null && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-extrabold mono-num text-[10px] inline-flex items-center gap-0.5">
                    <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-500" />
                    {rec.customer_rating}/5
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
