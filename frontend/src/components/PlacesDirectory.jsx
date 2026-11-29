import React, { useMemo, useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Compass,
  Crosshair,
  FileText,
  GraduationCap,
  LayoutGrid,
  MapPin,
  Navigation,
  Plane,
  Printer,
  Route,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { LOCAL_LANDMARKS } from '../utils/geo';
import { getZoneCity } from '../utils/zones';

const CITY_TABS = [
  { id: 'mansehra', label: 'Mansehra City', short: 'MNS', dot: 'bg-emerald-500', activeCls: 'bg-[#009E4D] text-white border-[#009E4D] shadow-sm shadow-emerald-200' },
  { id: 'abbottabad', label: 'Abbottabad', short: 'ATD', dot: 'bg-sky-500', activeCls: 'bg-sky-600 text-white border-sky-600 shadow-sm shadow-sky-200' },
  { id: 'haripur', label: 'Haripur', short: 'HRP', dot: 'bg-violet-500', activeCls: 'bg-violet-600 text-white border-violet-600 shadow-sm shadow-violet-200' },
  { id: 'islamabad', label: 'Islamabad & Airport', short: 'ISB', dot: 'bg-amber-500', activeCls: 'bg-amber-500 text-slate-950 border-amber-500 shadow-sm shadow-amber-200' },
  { id: 'all', label: 'All Cities', short: 'ALL', dot: 'bg-slate-600', activeCls: 'bg-slate-900 text-white border-slate-900 shadow-sm' },
];

const CATEGORY_META = {
  chowk: {
    label: 'Chowk & Hub',
    pill: 'CHOWK',
    chipActive: 'bg-emerald-600 text-white border-emerald-600',
    card: 'bg-gradient-to-br from-emerald-50 via-teal-50/90 to-white border-emerald-200 hover:border-emerald-500 hover:from-emerald-100 hover:to-teal-100/90 hover:shadow-emerald-200/70',
    accentBar: 'bg-emerald-500',
    badge: 'bg-emerald-600 text-white',
    title: 'text-emerald-950',
    sub: 'text-emerald-800/80',
    Icon: Compass,
  },
  road: {
    label: 'Roads & Markets',
    pill: 'ROAD / BAZAR',
    chipActive: 'bg-sky-600 text-white border-sky-600',
    card: 'bg-gradient-to-br from-sky-50 via-blue-50/90 to-white border-sky-200 hover:border-sky-500 hover:from-sky-100 hover:to-blue-100/90 hover:shadow-sky-200/70',
    accentBar: 'bg-sky-500',
    badge: 'bg-sky-600 text-white',
    title: 'text-sky-950',
    sub: 'text-sky-800/80',
    Icon: Route,
  },
  colony: {
    label: 'Colonies & Mohallas',
    pill: 'AREA / COLONY',
    chipActive: 'bg-violet-600 text-white border-violet-600',
    card: 'bg-gradient-to-br from-violet-50 via-indigo-50/90 to-white border-violet-200 hover:border-violet-500 hover:from-violet-100 hover:to-indigo-100/90 hover:shadow-violet-200/70',
    accentBar: 'bg-violet-500',
    badge: 'bg-violet-600 text-white',
    title: 'text-violet-950',
    sub: 'text-violet-800/80',
    Icon: Building2,
  },
  campus: {
    label: 'Medical & Edu',
    pill: 'MED / EDU',
    chipActive: 'bg-amber-500 text-slate-950 border-amber-500',
    card: 'bg-gradient-to-br from-amber-50 via-orange-50/90 to-white border-amber-200 hover:border-amber-500 hover:from-amber-100 hover:to-orange-100/90 hover:shadow-amber-200/70',
    accentBar: 'bg-amber-500',
    badge: 'bg-amber-500 text-slate-950',
    title: 'text-amber-950',
    sub: 'text-amber-900/75',
    Icon: GraduationCap,
  },
  nearby: {
    label: 'Nearby & Transit',
    pill: 'SURROUNDING',
    chipActive: 'bg-rose-600 text-white border-rose-600',
    card: 'bg-gradient-to-br from-rose-50 via-pink-50/90 to-white border-rose-200 hover:border-rose-500 hover:from-rose-100 hover:to-pink-100/90 hover:shadow-rose-200/70',
    accentBar: 'bg-rose-500',
    badge: 'bg-rose-600 text-white',
    title: 'text-rose-950',
    sub: 'text-rose-800/80',
    Icon: MapPin,
  },
};

const DISTANT_TEHSIL_NAMES = new Set([
  'Mansehra — Pakhal / Chattar Plain / Battal',
  'Mansehra — Oghi / Susal Gali',
  'Mansehra — Balakot / Garhi Habibullah',
  'Mansehra — Shinkiari Town',
  'Mansehra — Lassan Nawab',
]);

const REDUNDANT_LEGACY_NAMES = new Set([
  'Mansehra — Dhangri / KKH',
  'Mansehra — Labarkot / Chakia',
]);

function mapCityId(zone) {
  const city = getZoneCity(zone);
  if (city === 'Abbottabad') return 'abbottabad';
  if (city === 'Haripur') return 'haripur';
  if (city === 'Islamabad Airport') return 'islamabad';
  if (city === 'Battagram') return 'distant';
  return 'mansehra';
}

function detectCategory(zone) {
  const text = `${zone.name || ''} ${zone.area_tag || ''}`.toLowerCase();
  if (/hospital|medical|university|college|comsats|pma|school|campus/.test(text)) return 'campus';
  if (/chowk|interchange|lari adda|city core|hub/.test(text)) return 'chowk';
  if (/colony|township|mohalla|saienabad|muftiabad|jinnahabad|mirpur|malikpura|sheikhulbandi|nawan shehr|bilal town|khalabat|data/.test(text)) {
    return 'colony';
  }
  if (/road|rd|highway|kkh|bypass|bazar|bazaar|mandi|mall|cantt|airport|corridor|g-7|link/.test(text)) {
    return 'road';
  }
  return 'nearby';
}

function cleanDisplayTitle(name = '') {
  return String(name)
    .replace(/^Mansehra\s*—\s*/i, '')
    .replace(/^Abbottabad\s*—\s*/i, '')
    .replace(/^Haripur\s*—\s*/i, '')
    .replace(/^Islamabad Airport\s*—\s*/i, '')
    .replace(/^Islamabad\s*—\s*/i, '')
    .trim();
}

export function PlacesDirectory({
  zones = [],
  mode = 'customer', // 'customer' | 'rider'
  pickupZoneName = '',
  dropZoneName = '',
  activeRiderZoneName = '',
  onSelectPlace,
  defaultExpanded = true,
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [viewMode, setViewMode] = useState('cards'); // 'cards' | 'written'
  const [cityTab, setCityTab] = useState('mansehra');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [targetSide, setTargetSide] = useState('drop'); // 'pickup' | 'drop' for customer mode
  const [justPickedNote, setJustPickedNote] = useState('');

  const aliasMap = useMemo(() => {
    const map = new Map();
    for (const lm of LOCAL_LANDMARKS) {
      if (!lm.zone) continue;
      const prev = map.get(lm.zone) || '';
      map.set(lm.zone, `${prev} ${lm.name} ${lm.shortName} ${lm.aliases || ''}`.trim());
    }
    return map;
  }, []);

  const catalog = useMemo(() => {
    return (zones || [])
      .filter((z) => z && z.lat != null && z.lng != null && !REDUNDANT_LEGACY_NAMES.has(z.name))
      .map((z) => {
        const cityId = mapCityId(z);
        const category = detectCategory(z);
        const shortName = cleanDisplayTitle(z.name);
        const aliases = aliasMap.get(z.name) || '';
        const isDistant = DISTANT_TEHSIL_NAMES.has(z.name) || cityId === 'distant';
        return {
          ...z,
          cityId,
          category,
          shortName,
          isDistant,
          searchHay: `${z.name} ${shortName} ${z.area_tag || ''} ${aliases}`.toLowerCase(),
        };
      });
  }, [zones, aliasMap]);

  const cityCounts = useMemo(() => {
    const counts = { mansehra: 0, abbottabad: 0, haripur: 0, islamabad: 0, all: 0 };
    for (const item of catalog) {
      if (item.cityId === 'mansehra' && item.isDistant) continue;
      if (counts[item.cityId] !== undefined) counts[item.cityId] += 1;
      if (item.cityId !== 'distant') counts.all += 1;
    }
    return counts;
  }, [catalog]);

  const filteredPlaces = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const searching = tokens.length > 0;

    return catalog.filter((item) => {
      if (searching) {
        if (!tokens.every((t) => item.searchHay.includes(t))) return false;
      } else {
        if (item.isDistant) return false;
        if (cityTab !== 'all' && item.cityId !== cityTab) return false;
      }
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      return true;
    });
  }, [catalog, cityTab, categoryFilter, searchQuery]);

  const writtenCitySections = useMemo(() => {
    const orderedCities = [
      { id: 'mansehra', title: '1. Mansehra City & Surrounding Areas', badge: 'Main City Hub', tone: 'border-emerald-200 bg-emerald-50/60 text-emerald-950' },
      { id: 'abbottabad', title: '2. Abbottabad City, Cantt & Surroundings', badge: 'Hazara Division', tone: 'border-sky-200 bg-sky-50/60 text-sky-950' },
      { id: 'haripur', title: '3. Haripur City, Chowks & Industrial Areas', badge: 'GT Rd & M-15', tone: 'border-violet-200 bg-violet-50/60 text-violet-950' },
      { id: 'islamabad', title: '4. Islamabad Airport & Motorway Corridor', badge: 'Airport & Link', tone: 'border-amber-200 bg-amber-50/60 text-amber-950' },
    ];
    const subOrder = [
      { id: 'chowk', label: 'A. Popular Chowks & Interchanges' },
      { id: 'road', label: 'B. Main Roads, Highways & Markets' },
      { id: 'colony', label: 'C. Colonies, Townships & Mohallas' },
      { id: 'campus', label: 'D. Hospitals, Colleges & Universities' },
      { id: 'nearby', label: 'E. Nearby Surrounding Towns & Villages' },
    ];
    const q = searchQuery.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const searching = tokens.length > 0;
    const targetCities =
      searching || cityTab === 'all'
        ? orderedCities
        : orderedCities.filter((c) => c.id === cityTab);

    return targetCities
      .map((cityMeta) => {
        const cityItems = catalog.filter((item) => {
          if (item.cityId !== cityMeta.id) return false;
          if (!searching && item.isDistant) return false;
          if (searching && !tokens.every((t) => item.searchHay.includes(t))) return false;
          if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
          return true;
        });
        const subGroups = subOrder
          .map((sg) => ({
            ...sg,
            items: cityItems.filter((item) => item.category === sg.id),
          }))
          .filter((sg) => sg.items.length > 0);
        return {
          ...cityMeta,
          totalCount: cityItems.length,
          subGroups,
        };
      })
      .filter((sec) => sec.totalCount > 0);
  }, [catalog, cityTab, categoryFilter, searchQuery]);

  const handleCardClick = (place) => {
    const activeSide = mode === 'customer' ? targetSide : 'rider';
    onSelectPlace?.(place, activeSide);
    setJustPickedNote(
      mode === 'customer'
        ? `${activeSide === 'pickup' ? 'Pickup' : 'Drop-off'} pinned: ${place.shortName}`
        : `Map standby pinned: ${place.shortName}`
    );
  };

  if (!catalog.length) return null;

  return (
    <section className="bg-white border border-slate-200/90 rounded-3xl p-4 sm:p-5 shadow-xs space-y-3.5 text-xs">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-[#009E4D] via-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-sm shadow-emerald-200 shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                SafarGo Service Areas &amp; Popular Places
              </h3>
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[#008741] text-[10px] font-extrabold mono-num">
                {cityCounts.all} Map Places
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {mode === 'customer'
                ? 'Search Mansehra chowks, roads & colonies or tap any colorful card to set Pickup or Drop-off.'
                : 'Browse verified Mansehra, Abbottabad, Haripur & Airport hotspots — tap any box to set standby position.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 transition-all ${
                viewMode === 'cards'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white'
              }`}
            >
              <LayoutGrid className="w-3 h-3" />
              Color Grid
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('written');
                if (cityTab === 'mansehra' && !searchQuery.trim()) {
                  setCityTab('all');
                }
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 transition-all ${
                viewMode === 'written'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white'
              }`}
            >
              <FileText className="w-3 h-3" />
              Written List
            </button>
          </div>

          {mode === 'customer' && (
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
              <span className="text-[10px] font-bold text-slate-500 px-1.5 hidden sm:inline">Tap sets:</span>
              <button
                type="button"
                onClick={() => setTargetSide('pickup')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 transition-all ${
                  targetSide === 'pickup'
                    ? 'bg-[#009E4D] text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white'
                }`}
              >
                <MapPin className="w-3 h-3" />
                Pickup
              </button>
              <button
                type="button"
                onClick={() => setTargetSide('drop')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 transition-all ${
                  targetSide === 'drop'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white'
                }`}
              >
                <Navigation className="w-3 h-3" />
                Drop
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold inline-flex items-center gap-1"
          >
            {expanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Hide</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Show Places</span>
              </>
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <>
          {/* City Tabs + Live Name Search Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-1">
            <div className="flex flex-wrap gap-1.5">
              {CITY_TABS.map((tab) => {
                const isActive = !searchQuery.trim() && cityTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setCityTab(tab.id);
                    }}
                    className={`px-3 py-1.5 rounded-xl border text-[11px] font-extrabold inline-flex items-center gap-1.5 transition-all duration-150 cursor-pointer hover:-translate-y-0.5 ${
                      isActive
                        ? tab.activeCls
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-white hover:border-slate-300'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${isActive ? 'bg-white' : tab.dot}`} />
                    <span>{tab.label}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-md text-[10px] mono-num ${
                        isActive ? 'bg-white/20 text-current' : 'bg-slate-200/80 text-slate-600'
                      }`}
                    >
                      {cityCounts[tab.id] ?? 0}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Search By Name */}
            <div className="relative w-full lg:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search area, chowk, road (e.g. Baidra, Dab 1)..."
                className="w-full pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#009E4D] focus:outline-none text-xs font-semibold text-slate-800 placeholder:text-slate-400 placeholder:font-normal transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  title="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Colorful Category Filter Chips */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-100">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`px-2.5 py-1 rounded-lg border text-[10px] font-extrabold transition cursor-pointer ${
                  categoryFilter === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                All Categories
              </button>
              {Object.entries(CATEGORY_META).map(([catId, meta]) => {
                const active = categoryFilter === catId;
                return (
                  <button
                    key={catId}
                    type="button"
                    onClick={() => setCategoryFilter(catId)}
                    className={`px-2.5 py-1 rounded-lg border text-[10px] font-extrabold inline-flex items-center gap-1 transition cursor-pointer ${
                      active
                        ? meta.chipActive
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-white' : meta.accentBar}`} />
                    {meta.label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold text-slate-500 mono-num">
                Showing {filteredPlaces.length} place{filteredPlaces.length === 1 ? '' : 's'}
              </span>
              {justPickedNote && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[#008741] text-[10px] font-extrabold">
                  ✓ {justPickedNote}
                </span>
              )}
            </div>
          </div>

          {/* Colorful Small Rectangle Cards Grid */}
          {viewMode === 'cards' && (
          filteredPlaces.length === 0 ? (
            <div className="p-6 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center space-y-2">
              <div className="text-xs font-bold text-slate-600">
                No matching place found for "{searchQuery}".
              </div>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setCategoryFilter('all');
                }}
                className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-[11px] font-bold hover:bg-slate-100"
              >
                Reset Search &amp; Filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 max-h-80 overflow-y-auto pr-1 py-0.5">
              {filteredPlaces.map((place) => {
                const meta = CATEGORY_META[place.category] || CATEGORY_META.nearby;
                const Icon = place.cityId === 'islamabad' && /airport/i.test(place.name) ? Plane : meta.Icon;
                const isPickup = mode === 'customer' && pickupZoneName === place.name;
                const isDrop = mode === 'customer' && dropZoneName === place.name;
                const isRiderActive = mode === 'rider' && activeRiderZoneName === place.name;
                const showCityPill = Boolean(searchQuery.trim()) || cityTab === 'all';
                const cityMeta = CITY_TABS.find((t) => t.id === place.cityId);

                return (
                  <button
                    key={place.id || place.name}
                    type="button"
                    onClick={() => handleCardClick(place)}
                    className={`group relative overflow-hidden rounded-xl border-2 px-3 py-2.5 text-left transition-all duration-200 ease-out cursor-pointer hover:-translate-y-0.5 hover:scale-[1.02] hover:shadow-md active:scale-[0.99] ${
                      meta.card
                    } ${
                      isPickup || isRiderActive
                        ? 'ring-2 ring-[#009E4D] ring-offset-1 border-[#009E4D]'
                        : isDrop
                        ? 'ring-2 ring-slate-900 ring-offset-1 border-slate-900'
                        : ''
                    }`}
                  >
                    {/* Left Vibrant Color Accent Bar */}
                    <span className={`absolute left-0 top-0 bottom-0 w-1 ${meta.accentBar} transition-all duration-200 group-hover:w-1.5`} />

                    <div className="pl-1 space-y-1">
                      {/* Top Mini Badge Row */}
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1 min-w-0">
                          <span className={`px-1.5 py-0.5 rounded-md text-[9px] font-extrabold tracking-wide inline-flex items-center gap-1 shrink-0 ${meta.badge}`}>
                            <Icon className="w-2.5 h-2.5" />
                            {meta.pill}
                          </span>
                          {showCityPill && cityMeta && (
                            <span className="px-1.5 py-0.5 rounded bg-white/80 border border-slate-200 text-slate-700 text-[9px] font-extrabold shrink-0">
                              {cityMeta.short}
                            </span>
                          )}
                        </div>

                        {isPickup ? (
                          <span className="px-1.5 py-0.5 rounded bg-[#009E4D] text-white text-[9px] font-extrabold shrink-0">
                            PICKUP ✓
                          </span>
                        ) : isDrop ? (
                          <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[9px] font-extrabold shrink-0">
                            DROP ✓
                          </span>
                        ) : isRiderActive ? (
                          <span className="px-1.5 py-0.5 rounded bg-[#009E4D] text-white text-[9px] font-extrabold shrink-0">
                            HERE ✓
                          </span>
                        ) : (
                          <Crosshair className="w-3 h-3 opacity-30 group-hover:opacity-90 group-hover:rotate-45 transition-all shrink-0" />
                        )}
                      </div>

                      {/* Place Name */}
                      <div className={`text-[12px] font-extrabold leading-snug line-clamp-2 ${meta.title}`}>
                        {place.shortName}
                      </div>

                      {/* Area / Tag Subtitle */}
                      <div className={`text-[10px] font-semibold truncate ${meta.sub}`}>
                        {cleanDisplayTitle(place.area_tag || 'Verified Map Point')}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )
          )}

          {viewMode === 'written' && (
            <div className="rounded-2xl border-2 border-slate-200 bg-white overflow-hidden shadow-xs print:border-none print:shadow-none">
              {/* Official SafarGo Header Banner */}
              <div className="px-4 py-3.5 bg-gradient-to-r from-emerald-950 via-emerald-900 to-slate-900 text-white flex flex-wrap items-center justify-between gap-3">
                <BrandLogo dark={true} size="sm" subtitle="Official City-Wise & Sub-City Service Directory" />
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 rounded-full bg-white/10 border border-white/20 text-[10px] font-extrabold tracking-wide">
                    Mansehra First • Abbottabad • Haripur • ISB Airport
                  </span>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="no-print px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print Written List
                  </button>
                </div>
              </div>

              {/* Structured City -> Sub-City Written List */}
              <div className="p-4 space-y-5 max-h-[32rem] overflow-y-auto print:max-h-none">
                {writtenCitySections.length === 0 ? (
                  <div className="py-6 text-center text-xs font-bold text-slate-500">
                    No matching places in written directory for "{searchQuery}".
                  </div>
                ) : (
                  writtenCitySections.map((section) => (
                    <div key={section.id} className="space-y-3 border border-slate-200 rounded-2xl overflow-hidden">
                      <div className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 ${section.tone}`}>
                        <h4 className="text-xs sm:text-sm font-extrabold">{section.title}</h4>
                        <span className="px-2 py-0.5 rounded-full bg-white/80 border border-slate-200 text-[10px] font-extrabold mono-num">
                          {section.totalCount} Places · {section.badge}
                        </span>
                      </div>

                      <div className="p-3.5 grid grid-cols-1 md:grid-cols-2 gap-3 bg-white">
                        {section.subGroups.map((sg) => {
                          const meta = CATEGORY_META[sg.id] || CATEGORY_META.nearby;
                          return (
                            <div key={sg.id} className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-2">
                              <div className="flex items-center justify-between border-b border-slate-200/80 pb-1.5">
                                <span className="font-extrabold text-[11px] text-slate-900 flex items-center gap-1.5">
                                  <span className={`w-2 h-2 rounded-full ${meta.accentBar}`} />
                                  {sg.label}
                                </span>
                                <span className="text-[10px] font-bold text-slate-500 mono-num">{sg.items.length}</span>
                              </div>
                              <ol className="space-y-1">
                                {sg.items.map((place, idx) => (
                                  <li key={place.id || place.name}>
                                    <button
                                      type="button"
                                      onClick={() => handleCardClick(place)}
                                      className="w-full text-left px-2 py-1 rounded-lg hover:bg-emerald-50 hover:text-[#008741] transition flex items-baseline justify-between gap-2 text-[11px] cursor-pointer"
                                    >
                                      <span className="font-bold text-slate-800">
                                        <span className="text-slate-400 mono-num mr-1.5">{idx + 1}.</span>
                                        {place.shortName}
                                      </span>
                                      <span className="text-[10px] text-slate-500 shrink-0">
                                        {cleanDisplayTitle(place.area_tag || '')}
                                      </span>
                                    </button>
                                  </li>
                                ))}
                              </ol>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
