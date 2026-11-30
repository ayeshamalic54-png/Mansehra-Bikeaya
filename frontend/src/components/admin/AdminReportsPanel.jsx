import React, { useEffect, useMemo, useState } from 'react';
import {
  Bike,
  Car,
  ChevronDown,
  ChevronUp,
  Download,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, downloadAuthenticatedCsv } from '../../api/client';
import { StatCard } from '../StatCard';

function getPktDateStr(offsetDays = 0) {
  const target = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(target);
}

function getPktMonthStartStr() {
  const todayStr = getPktDateStr(0);
  return `${todayStr.slice(0, 8)}01`;
}

function formatPkrSigned(value) {
  const num = Number(value || 0);
  if (num < 0) return `-Rs. ${Math.abs(num).toFixed(2).replace(/\.00$/, '')}`;
  return `Rs. ${num.toFixed(2).replace(/\.00$/, '')}`;
}

export function AdminReportsPanel({ onNotify, settings = {} }) {
  const topupRequired = String(settings?.rider_topup_required ?? 'true').toLowerCase() !== 'false';
  const pktToday = getPktDateStr(0);
  const pktThirtyDaysAgo = getPktDateStr(-30);

  const [startDate, setStartDate] = useState(pktThirtyDaysAgo);
  const [endDate, setEndDate] = useState(pktToday);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);

  const [riderFilter, setRiderFilter] = useState('active'); // active | all
  const [riderSearch, setRiderSearch] = useState('');
  const [selectedRiderId, setSelectedRiderId] = useState(null);

  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [savingExpense, setSavingExpense] = useState(false);
  const [expForm, setExpForm] = useState({
    title: '',
    category: 'other',
    amount: '',
    expense_date: pktToday,
    note: '',
  });

  const loadReport = async () => {
    setLoading(true);
    try {
      const data = await apiRequest(`/api/reports/pnl?start_date=${startDate}&end_date=${endDate}`);
      setReport(data);
    } catch (e) {
      onNotify(e.message, true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReport();
  }, [startDate, endDate]);

  const applyPreset = (preset) => {
    const t = getPktDateStr(0);
    if (preset === 'today') {
      setStartDate(t);
      setEndDate(t);
    } else if (preset === 'yesterday') {
      const y = getPktDateStr(-1);
      setStartDate(y);
      setEndDate(y);
    } else if (preset === '7d') {
      setStartDate(getPktDateStr(-6));
      setEndDate(t);
    } else if (preset === '30d') {
      setStartDate(getPktDateStr(-30));
      setEndDate(t);
    } else if (preset === 'month') {
      setStartDate(getPktMonthStartStr());
      setEndDate(t);
    }
  };

  const handleExportCsv = async (reportType) => {
    try {
      await downloadAuthenticatedCsv(
        `/api/reports/export-csv?start_date=${startDate}&end_date=${endDate}&report_type=${reportType}`,
        `safargo_${reportType}_${startDate}_to_${endDate}.csv`
      );
      onNotify(`CSV downloaded (${reportType})!`);
    } catch (e) {
      onNotify(e.message, true);
    }
  };

  const handleQuickExpenseSubmit = async (e) => {
    e.preventDefault();
    if (!expForm.title.trim() || Number(expForm.amount) <= 0) {
      onNotify('Enter expense title and amount > 0.', true);
      return;
    }
    setSavingExpense(true);
    try {
      await apiRequest('/api/finance/expenses', {
        method: 'POST',
        body: {
          title: expForm.title.trim(),
          category: expForm.category,
          amount: Number(expForm.amount),
          expense_date: expForm.expense_date,
          note: expForm.note.trim() || null,
        },
      });
      setExpForm({
        title: '',
        category: 'other',
        amount: '',
        expense_date: endDate || pktToday,
        note: '',
      });
      setShowExpenseForm(false);
      onNotify('Expense added and deducted from Profit & Loss!');
      await loadReport();
    } catch (err) {
      onNotify(err.message, true);
    } finally {
      setSavingExpense(false);
    }
  };

  const handleDeleteExpense = async (expenseId) => {
    try {
      await apiRequest(`/api/finance/expenses/${expenseId}`, { method: 'DELETE' });
      onNotify('Expense removed and Net Balance recalculated.');
      await loadReport();
    } catch (err) {
      onNotify(err.message, true);
    }
  };

  const filteredRiders = useMemo(() => {
    const all = report?.rider_performance || [];
    const q = riderSearch.trim().toLowerCase();
    return all.filter((r) => {
      if (riderFilter === 'active' && !r.has_activity) return false;
      if (!q) return true;
      return (
        (r.rider_name || '').toLowerCase().includes(q) ||
        (r.phone || '').toLowerCase().includes(q) ||
        (r.bike_plate || '').toLowerCase().includes(q)
      );
    });
  }, [report?.rider_performance, riderFilter, riderSearch]);

  const selectedRider = useMemo(
    () => (report?.rider_performance || []).find((r) => r.rider_id === selectedRiderId) || null,
    [report?.rider_performance, selectedRiderId]
  );

  if (!report) {
    return (
      <div className="p-6 bg-white rounded-2xl border border-slate-200/80 text-sm">
        Loading Profit &amp; Loss Accounting Report...
      </div>
    );
  }

  const s = report.summary || {};
  const netBalance = Number(s.net_balance ?? s.net_business_profit ?? 0);
  const allRiders = report.rider_performance || [];
  const activeRidersCount = allRiders.filter((r) => r.has_activity).length;

  const dailyTotals = (report.daily_trend || []).reduce(
    (acc, d) => {
      acc.trips += Number(d.trips || 0);
      acc.total_km = Number((acc.total_km + Number(d.total_km || 0)).toFixed(2));
      acc.gross_fare = Number((acc.gross_fare + Number(d.gross_fare || 0)).toFixed(2));
      acc.rider_earning = Number((acc.rider_earning + Number(d.rider_earning || 0)).toFixed(2));
      acc.admin_commission = Number((acc.admin_commission + Number(d.admin_commission || 0)).toFixed(2));
      acc.app_fee_income = Number((acc.app_fee_income + Number(d.app_fee_income || 0)).toFixed(2));
      acc.expenses = Number((acc.expenses + Number(d.expenses || 0)).toFixed(2));
      acc.net_balance = Number((acc.net_balance + Number(d.net_balance || 0)).toFixed(2));
      return acc;
    },
    {
      trips: 0,
      total_km: 0,
      gross_fare: 0,
      rider_earning: 0,
      admin_commission: 0,
      app_fee_income: 0,
      expenses: 0,
      net_balance: 0,
    }
  );

  const riderTotals = filteredRiders.reduce(
    (acc, r) => {
      acc.trips += Number(r.trips || 0);
      acc.total_km = Number((acc.total_km + Number(r.total_km || 0)).toFixed(2));
      acc.gross_fare = Number((acc.gross_fare + Number(r.gross_fare || 0)).toFixed(2));
      acc.rider_earning = Number((acc.rider_earning + Number(r.rider_earning || 0)).toFixed(2));
      acc.commission = Number((acc.commission + Number(r.commission || 0)).toFixed(2));
      acc.app_fee_paid = Number((acc.app_fee_paid + Number(r.app_fee_paid || 0)).toFixed(2));
      acc.total_admin = Number((acc.total_admin + Number(r.total_admin_from_rider || 0)).toFixed(2));
      acc.settled = Number((acc.settled + Number(r.settlements_paid || 0)).toFixed(2));
      acc.due = Number((acc.due + Number(r.current_balance_due || 0)).toFixed(2));
      return acc;
    },
    {
      trips: 0,
      total_km: 0,
      gross_fare: 0,
      rider_earning: 0,
      commission: 0,
      app_fee_paid: 0,
      total_admin: 0,
      settled: 0,
      due: 0,
    }
  );

  return (
    <div className="space-y-5">
      {/* Header & Quick Filter Toolbar */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-3 no-print text-xs shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'today', label: 'Today (PKT)' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: '7d', label: 'Last 7 Days' },
              { id: '30d', label: 'Last 30 Days' },
              { id: 'month', label: 'This Month' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-900 hover:text-white text-slate-800 font-bold transition"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="font-bold text-slate-600">
              From:{' '}
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="ml-1 px-2.5 py-1.5 rounded-lg border border-slate-200/80 bg-slate-50/80 mono-num"
              />
            </label>
            <label className="font-bold text-slate-600">
              To:{' '}
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="ml-1 px-2.5 py-1.5 rounded-lg border border-slate-200/80 bg-slate-50/80 mono-num"
              />
            </label>
            <button
              type="button"
              onClick={loadReport}
              disabled={loading}
              className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowExpenseForm((v) => !v)}
              className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              {showExpenseForm ? 'Close Expense Form' : 'Add Expense (Deduct from P&L)'}
            </button>
            <span className="text-[11px] text-slate-500">
              Period: <strong className="text-slate-700">{report.start_date}</strong> to{' '}
              <strong className="text-slate-700">{report.end_date}</strong> ({report.timezone || 'PKT'})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleExportCsv('daily')}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-200 font-bold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              Daily P&amp;L CSV
            </button>
            <button
              type="button"
              onClick={() => handleExportCsv('riders')}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-200 font-bold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              Riders CSV
            </button>
            <button
              type="button"
              onClick={() => handleExportCsv('rides')}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-200 font-bold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              Rides CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3 py-1.5 rounded-xl bg-[#009E4D] hover:bg-[#008540] text-white font-bold inline-flex items-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Statement
            </button>
          </div>
        </div>

        {/* Inline Quick Expense Entry */}
        {showExpenseForm && (
          <form
            onSubmit={handleQuickExpenseSubmit}
            className="p-3.5 rounded-xl bg-rose-50/70 border border-rose-200 grid grid-cols-1 sm:grid-cols-6 gap-2.5 items-end"
          >
            <div className="sm:col-span-2">
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Expense Title</label>
              <input
                type="text"
                required
                placeholder="e.g. Office Wi-Fi / Flyers / Tea"
                value={expForm.title}
                onChange={(e) => setExpForm({ ...expForm, title: e.target.value })}
                className="w-full px-2.5 py-2 rounded-lg border border-rose-200 bg-white"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Category</label>
              <select
                value={expForm.category}
                onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
                className="w-full px-2.5 py-2 rounded-lg border border-rose-200 bg-white"
              >
                <option value="office_rent">Office Rent</option>
                <option value="marketing">Marketing</option>
                <option value="staff">Staff</option>
                <option value="phone_internet">Phone &amp; Internet</option>
                <option value="rider_bonus">Rider Bonus</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Amount (Rs.)</label>
              <input
                type="number"
                required
                min="1"
                step="0.01"
                placeholder="500"
                value={expForm.amount}
                onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                className="w-full px-2.5 py-2 rounded-lg border border-rose-200 bg-white mono-num font-bold"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Date</label>
              <input
                type="date"
                required
                value={expForm.expense_date}
                onChange={(e) => setExpForm({ ...expForm, expense_date: e.target.value })}
                className="w-full px-2.5 py-2 rounded-lg border border-rose-200 bg-white mono-num"
              />
            </div>
            <button
              type="submit"
              disabled={savingExpense}
              className="px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-extrabold disabled:opacity-60"
            >
              {savingExpense ? 'Saving...' : 'Save & Deduct'}
            </button>
          </form>
        )}
      </div>

      {/* Executive P&L KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard
          label="Gross Fare & Distance"
          value={`Rs. ${s.gross_gmv ?? 0}`}
          subtext={`${s.completed_trips ?? 0} completed (${s.total_distance_km ?? 0} km) · Rider Amt: Rs. ${s.rider_net_earnings ?? 0}`}
        />
        <StatCard
          label="Admin Gross Income"
          value={`Rs. ${s.gross_admin_income ?? 0}`}
          subtext={`Ride Comm: Rs. ${s.admin_commission_earned ?? 0} + App Fees: Rs. ${s.topup_collected ?? 0} (${s.topup_count ?? 0}x)`}
          accent="green"
        />
        <StatCard
          label="Expenses Deducted"
          value={`-Rs. ${s.total_expenses ?? 0}`}
          subtext={`${(report.expenses_list || []).length} expenses · Ref Disc: Rs. ${s.referral_discounts_given ?? 0}`}
          accent="rose"
        />
        <StatCard
          label={netBalance >= 0 ? 'Net Balance (Profit)' : 'Net Balance (Loss)'}
          value={formatPkrSigned(netBalance)}
          subtext={`Income Rs. ${s.gross_admin_income ?? 0} − Exp Rs. ${s.total_expenses ?? 0}`}
          accent={netBalance >= 0 ? 'green' : 'rose'}
        />
      </div>

      {/* Accounting Equation Waterfall Strip */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 text-white rounded-2xl p-4 text-xs grid grid-cols-2 sm:grid-cols-5 gap-3 items-center mono-num">
        <div>
          <div className="text-[10px] uppercase text-slate-300 font-bold">1. Ride Commission</div>
          <div className="text-base font-extrabold text-emerald-300">+Rs. {s.admin_commission_earned ?? 0}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-300 font-bold">2. App Fee Purchases</div>
          <div className="text-base font-extrabold text-teal-300">
            +Rs. {s.topup_collected ?? 0} <span className="text-[11px] font-semibold">({s.topup_count ?? 0})</span>
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-300 font-bold">3. Total Admin Income</div>
          <div className="text-base font-extrabold text-white">= Rs. {s.gross_admin_income ?? 0}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-300 font-bold">4. Expenses Deducted</div>
          <div className="text-base font-extrabold text-rose-300">-Rs. {s.total_expenses ?? 0}</div>
        </div>
        <div className="col-span-2 sm:col-span-1 sm:text-right border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-700">
          <div className="text-[10px] uppercase text-amber-300 font-bold">5. Net Balance</div>
          <div className={`text-lg font-extrabold ${netBalance >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {formatPkrSigned(netBalance)}
          </div>
        </div>
      </div>

      {/* Daily Profit & Loss Statement Table */}
      <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden text-xs shadow-sm">
        <div className="p-4 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-extrabold text-sm text-slate-900">
              Daily Profit &amp; Loss (P&amp;L) Statement — Day by Day
            </div>
            <div className="text-[11px] text-slate-500">
              Net Balance = (Admin Ride Commission + Approved App Fee Purchases) − Daily Expenses
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-bold mono-num">
            {(report.daily_trend || []).length} active days
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-slate-50/90 text-slate-600 border-b border-slate-200/80">
              <tr>
                <th className="p-3">Date (PKT)</th>
                <th className="p-3">Rides</th>
                <th className="p-3">Total KM</th>
                <th className="p-3">Gross Fare</th>
                <th className="p-3">Rider Amount</th>
                <th className="p-3">Admin Comm.</th>
                <th className="p-3">App Fee Income</th>
                <th className="p-3">Expenses (−)</th>
                <th className="p-3 text-right">Net Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(report.daily_trend || []).length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-6 text-center text-slate-500">
                    No completed rides, app fee purchases, or expenses in this date range.
                  </td>
                </tr>
              ) : (
                report.daily_trend.map((d) => {
                  const dayNet = Number(d.net_balance || 0);
                  return (
                    <tr key={d.date} className="hover:bg-slate-50/70 align-top">
                      <td className="p-3 font-bold text-slate-900 mono-num whitespace-nowrap">
                        <div>{d.date}</div>
                        {d.expense_items?.length > 0 && (
                          <div className="mt-1 space-y-0.5 font-sans">
                            {d.expense_items.map((ex) => (
                              <div key={ex.id} className="text-[10px] text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded inline-block mr-1">
                                Exp: {ex.title} (-Rs. {ex.amount})
                              </div>
                            ))}
                          </div>
                        )}
                        {d.topup_items?.length > 0 && (
                          <div className="mt-1 space-y-0.5 font-sans">
                            {d.topup_items.map((tp) => (
                              <div key={tp.id} className="text-[10px] text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded inline-block mr-1">
                                App Fee: {tp.rider_name} (+Rs. {tp.amount})
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="p-3 mono-num font-semibold">{d.trips}</td>
                      <td className="p-3 mono-num text-slate-700">{d.total_km} km</td>
                      <td className="p-3 mono-num">Rs. {d.gross_fare}</td>
                      <td className="p-3 mono-num text-slate-700">Rs. {d.rider_earning}</td>
                      <td className="p-3 mono-num font-bold text-emerald-700">+Rs. {d.admin_commission}</td>
                      <td className="p-3 mono-num font-bold text-indigo-700">
                        +Rs. {d.app_fee_income}
                        {d.topup_count > 0 && (
                          <span className="ml-1 text-[10px] text-slate-500">({d.topup_count}x)</span>
                        )}
                      </td>
                      <td className="p-3 mono-num font-bold text-rose-600">
                        {d.expenses > 0 ? `-Rs. ${d.expenses}` : 'Rs. 0'}
                      </td>
                      <td
                        className={`p-3 mono-num font-extrabold text-right whitespace-nowrap ${
                          dayNet >= 0 ? 'text-[#009E4D]' : 'text-rose-600'
                        }`}
                      >
                        {formatPkrSigned(dayNet)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {(report.daily_trend || []).length > 0 && (
              <tfoot className="bg-slate-900 text-white font-extrabold mono-num">
                <tr>
                  <td className="p-3 font-sans">PERIOD TOTAL</td>
                  <td className="p-3">{dailyTotals.trips}</td>
                  <td className="p-3">{dailyTotals.total_km} km</td>
                  <td className="p-3">Rs. {dailyTotals.gross_fare}</td>
                  <td className="p-3">Rs. {dailyTotals.rider_earning}</td>
                  <td className="p-3 text-emerald-300">+Rs. {dailyTotals.admin_commission}</td>
                  <td className="p-3 text-indigo-300">+Rs. {dailyTotals.app_fee_income}</td>
                  <td className="p-3 text-rose-300">-Rs. {dailyTotals.expenses}</td>
                  <td className={`p-3 text-right ${dailyTotals.net_balance >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {formatPkrSigned(dailyTotals.net_balance)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Individual Captain Financial & KM Breakdown */}
      <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden text-xs shadow-sm">
        <div className="p-4 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-extrabold text-sm text-slate-900">
              Individual Captain Report — Rides, KM, Rider Amount, Admin Commission &amp; App Fees
            </div>
            <div className="text-[11px] text-slate-500">
              Click any captain row (&quot;View Detail&quot;) to inspect their daily log, individual rides, and app fee purchases.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 no-print">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                placeholder="Search captain / plate..."
                value={riderSearch}
                onChange={(e) => setRiderSearch(e.target.value)}
                className="pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs"
              />
            </div>
            <div className="inline-flex rounded-xl bg-slate-100 p-0.5 font-bold">
              <button
                type="button"
                onClick={() => setRiderFilter('active')}
                className={`px-2.5 py-1 rounded-lg ${
                  riderFilter === 'active' ? 'bg-slate-900 text-white' : 'text-slate-600'
                }`}
              >
                With Activity ({activeRidersCount})
              </button>
              <button
                type="button"
                onClick={() => setRiderFilter('all')}
                className={`px-2.5 py-1 rounded-lg ${
                  riderFilter === 'all' ? 'bg-slate-900 text-white' : 'text-slate-600'
                }`}
              >
                All Captains ({allRiders.length})
              </button>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-slate-50/90 text-slate-600 border-b border-slate-200/80">
              <tr>
                <th className="p-3">Captain</th>
                <th className="p-3">Rides</th>
                <th className="p-3">Distance (km)</th>
                <th className="p-3">Gross Fare</th>
                <th className="p-3">Rider Amount</th>
                <th className="p-3">Admin Comm.</th>
                <th className="p-3">App Fee Purchased</th>
                <th className="p-3">Total Admin Rev.</th>
                <th className="p-3">Balance Due</th>
                <th className="p-3 no-print">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRiders.length === 0 ? (
                <tr>
                  <td colSpan={10} className="p-6 text-center text-slate-500">
                    No matching captains found for this filter.
                  </td>
                </tr>
              ) : (
                filteredRiders.map((r) => {
                  const isOpen = selectedRiderId === r.rider_id;
                  return (
                    <tr
                      key={r.rider_id}
                      onClick={() => setSelectedRiderId(isOpen ? null : r.rider_id)}
                      className={`cursor-pointer transition ${
                        isOpen ? 'bg-emerald-50/70' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="p-3">
                        <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
                          {r.vehicle_type === 'car' ? (
                            <Car className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                          ) : (
                            <Bike className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          )}
                          <span>{r.rider_name}</span>
                          {topupRequired && r.is_topup_exempt && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-extrabold">
                              FEE WAIVED
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mono-num">
                          {r.bike_plate || 'No Plate'} {r.phone ? `· ${r.phone}` : ''}
                        </div>
                      </td>
                      <td className="p-3 mono-num font-bold">{r.trips}</td>
                      <td className="p-3 mono-num">
                        <div className="font-bold text-slate-900">{r.total_km} km</div>
                        {r.trips > 0 && (
                          <div className="text-[10px] text-slate-500">avg {r.avg_km_per_trip} km</div>
                        )}
                      </td>
                      <td className="p-3 mono-num">Rs. {r.gross_fare}</td>
                      <td className="p-3 mono-num font-bold text-slate-900">Rs. {r.rider_earning}</td>
                      <td className="p-3 mono-num font-bold text-[#009E4D]">Rs. {r.commission}</td>
                      <td className="p-3 mono-num font-bold text-indigo-700">
                        Rs. {r.app_fee_paid}
                        {r.topup_count > 0 && (
                          <span className="ml-1 text-[10px] text-slate-500">({r.topup_count}x)</span>
                        )}
                      </td>
                      <td className="p-3 mono-num font-extrabold text-emerald-800">
                        Rs. {r.total_admin_from_rider}
                      </td>
                      <td className="p-3 mono-num">
                        <div className="font-bold text-amber-700">Rs. {r.current_balance_due}</div>
                        {r.settlements_paid > 0 && (
                          <div className="text-[10px] text-slate-500">Settled: Rs. {r.settlements_paid}</div>
                        )}
                      </td>
                      <td className="p-3 no-print">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedRiderId(isOpen ? null : r.rider_id);
                          }}
                          className={`px-2.5 py-1.5 rounded-lg font-bold inline-flex items-center gap-1 ${
                            isOpen
                              ? 'bg-slate-900 text-white'
                              : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          }`}
                        >
                          {isOpen ? (
                            <>
                              Hide <ChevronUp className="w-3 h-3" />
                            </>
                          ) : (
                            <>
                              Detail <ChevronDown className="w-3 h-3" />
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {filteredRiders.length > 0 && (
              <tfoot className="bg-slate-900 text-white font-extrabold mono-num">
                <tr>
                  <td className="p-3 font-sans">CAPTAINS TOTAL ({filteredRiders.length})</td>
                  <td className="p-3">{riderTotals.trips}</td>
                  <td className="p-3">{riderTotals.total_km} km</td>
                  <td className="p-3">Rs. {riderTotals.gross_fare}</td>
                  <td className="p-3">Rs. {riderTotals.rider_earning}</td>
                  <td className="p-3 text-emerald-300">Rs. {riderTotals.commission}</td>
                  <td className="p-3 text-indigo-300">Rs. {riderTotals.app_fee_paid}</td>
                  <td className="p-3 text-emerald-300">Rs. {riderTotals.total_admin}</td>
                  <td className="p-3 text-amber-300">Rs. {riderTotals.due}</td>
                  <td className="p-3 no-print" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Selected Individual Captain Deep-Dive Statement */}
      {selectedRider && (
        <div className="bg-white border-2 border-emerald-500/70 rounded-2xl p-5 space-y-4 text-xs shadow-md">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <div className="text-[11px] uppercase tracking-wider font-extrabold text-emerald-700">
                Individual Captain Financial &amp; Distance Statement
              </div>
              <h3 className="text-base font-extrabold text-slate-900 mt-0.5">
                {selectedRider.rider_name} ({selectedRider.vehicle_type?.toUpperCase()} ·{' '}
                {selectedRider.bike_plate || 'No Plate'})
              </h3>
              <div className="text-slate-600 mt-0.5 mono-num">
                Phone: {selectedRider.phone || '—'} · Remaining Prepaid Rides:{' '}
                <strong>{selectedRider.remaining_paid_rides}</strong>
                {topupRequired && selectedRider.is_topup_exempt ? ' · App Fee Exempt (Waived)' : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedRiderId(null)}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 no-print"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 mono-num">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] text-slate-500 font-sans font-bold">Completed Rides</div>
              <div className="text-base font-extrabold text-slate-900">{selectedRider.trips}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] text-slate-500 font-sans font-bold">Distance Driven</div>
              <div className="text-base font-extrabold text-slate-900">{selectedRider.total_km} km</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] text-slate-500 font-sans font-bold">Gross Fare</div>
              <div className="text-base font-extrabold text-slate-900">Rs. {selectedRider.gross_fare}</div>
            </div>
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
              <div className="text-[10px] text-blue-700 font-sans font-bold">Rider Amount (Net)</div>
              <div className="text-base font-extrabold text-blue-900">Rs. {selectedRider.rider_earning}</div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
              <div className="text-[10px] text-emerald-700 font-sans font-bold">Admin Commission</div>
              <div className="text-base font-extrabold text-emerald-800">Rs. {selectedRider.commission}</div>
            </div>
            <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
              <div className="text-[10px] text-indigo-700 font-sans font-bold">App Fee Purchased</div>
              <div className="text-base font-extrabold text-indigo-800">
                Rs. {selectedRider.app_fee_paid} ({selectedRider.topup_count}x)
              </div>
            </div>
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
              <div className="text-[10px] text-amber-800 font-sans font-bold">Balance Due / Settled</div>
              <div className="text-sm font-extrabold text-amber-900">
                Rs. {selectedRider.current_balance_due} due
              </div>
              <div className="text-[10px] text-amber-700">Paid: Rs. {selectedRider.settlements_paid}</div>
            </div>
          </div>

          {/* Captain Daily Breakdown */}
          {(selectedRider.daily_breakdown || []).length > 0 && (
            <div className="space-y-2">
              <div className="font-extrabold text-slate-900">Captain Daily Summary (PKT)</div>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="p-2.5">Date</th>
                      <th className="p-2.5">Rides</th>
                      <th className="p-2.5">Distance (km)</th>
                      <th className="p-2.5">Gross Fare</th>
                      <th className="p-2.5">Rider Amount</th>
                      <th className="p-2.5">Admin Comm.</th>
                      <th className="p-2.5">App Fee</th>
                      <th className="p-2.5">Settled</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 mono-num">
                    {selectedRider.daily_breakdown.map((rd) => (
                      <tr key={rd.date}>
                        <td className="p-2.5 font-bold">{rd.date}</td>
                        <td className="p-2.5">{rd.trips}</td>
                        <td className="p-2.5">{rd.total_km} km</td>
                        <td className="p-2.5">Rs. {rd.gross_fare}</td>
                        <td className="p-2.5 font-bold">Rs. {rd.rider_earning}</td>
                        <td className="p-2.5 font-bold text-[#009E4D]">Rs. {rd.commission}</td>
                        <td className="p-2.5 font-bold text-indigo-700">Rs. {rd.app_fee_paid}</td>
                        <td className="p-2.5 text-slate-600">Rs. {rd.settlements_paid}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Captain Individual Rides List */}
          <div className="space-y-2">
            <div className="font-extrabold text-slate-900">
              Completed Rides History ({(selectedRider.rides || []).length})
            </div>
            {(selectedRider.rides || []).length === 0 ? (
              <div className="p-3 rounded-xl bg-slate-50 text-slate-500">
                No completed rides for this captain in selected dates.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-72 overflow-y-auto">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="p-2.5">Booking</th>
                      <th className="p-2.5">Date &amp; Time (PKT)</th>
                      <th className="p-2.5">Route</th>
                      <th className="p-2.5">KM</th>
                      <th className="p-2.5">Fare</th>
                      <th className="p-2.5">Rider Amount</th>
                      <th className="p-2.5">Admin Comm.</th>
                      <th className="p-2.5">Payment</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedRider.rides.map((ride) => (
                      <tr key={ride.id}>
                        <td className="p-2.5 font-bold mono-num">{ride.booking_code}</td>
                        <td className="p-2.5 mono-num text-[11px]">{ride.datetime_pkt}</td>
                        <td className="p-2.5">
                          <span className="font-semibold">{ride.pickup_zone}</span> &rarr;{' '}
                          <span className="font-semibold">{ride.drop_zone}</span>
                        </td>
                        <td className="p-2.5 mono-num">{ride.distance_km} km</td>
                        <td className="p-2.5 mono-num">Rs. {ride.final_fare}</td>
                        <td className="p-2.5 mono-num font-bold">Rs. {ride.rider_earning}</td>
                        <td className="p-2.5 mono-num font-bold text-[#009E4D]">Rs. {ride.commission_amount}</td>
                        <td className="p-2.5 uppercase text-[10px] font-bold text-slate-600">
                          {ride.payment_method} ({ride.payment_collector})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Captain Approved App Fee Purchases */}
          {(selectedRider.topup_purchases || []).length > 0 && (
            <div className="space-y-2">
              <div className="font-extrabold text-indigo-900">
                App Fee Purchases ({selectedRider.topup_purchases.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {selectedRider.topup_purchases.map((tp) => (
                  <div
                    key={tp.id}
                    className="p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-200 flex items-center justify-between mono-num"
                  >
                    <div>
                      <div className="font-bold text-indigo-950">{tp.rides_requested} Rides Pack</div>
                      <div className="text-[10px] text-slate-600">
                        {tp.datetime_pkt} · {tp.payment_channel}
                      </div>
                    </div>
                    <div className="font-extrabold text-indigo-700">+Rs. {tp.amount}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Lower Audit Section: Service Breakdown + App Fee Log + Deducted Expenses */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
        {/* Service Breakdown */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-3">
          <div className="font-extrabold text-sm text-slate-900">Service Breakdown</div>
          <table className="w-full text-left">
            <thead className="text-slate-500 border-b border-slate-100">
              <tr>
                <th className="py-2">Service</th>
                <th className="py-2">Trips</th>
                <th className="py-2">KM</th>
                <th className="py-2">Gross</th>
                <th className="py-2">Admin Comm.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(report.service_breakdown || []).map((row) => (
                <tr key={row.service_type}>
                  <td className="py-2 font-bold capitalize">{row.service_type.replace('_', ' ')}</td>
                  <td className="py-2 mono-num">{row.trips}</td>
                  <td className="py-2 mono-num">{row.total_km ?? 0} km</td>
                  <td className="py-2 mono-num">Rs. {row.gross_fare}</td>
                  <td className="py-2 mono-num font-bold text-[#009E4D]">Rs. {row.admin_profit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Approved App Fee Purchases Log */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="font-extrabold text-sm text-slate-900">App Fee Income Log</div>
            <span className="font-extrabold text-indigo-700 mono-num">+Rs. {s.topup_collected ?? 0}</span>
          </div>
          {(report.topup_purchases || []).length === 0 ? (
            <div className="text-slate-500 py-4 text-center">No app fee purchases approved in this period.</div>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {report.topup_purchases.map((tp) => (
                <div
                  key={tp.id}
                  className="p-2.5 rounded-xl bg-indigo-50/60 border border-indigo-100 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold text-slate-900">
                      {tp.rider_name} ({tp.rides_requested} rides)
                    </div>
                    <div className="text-[10px] text-slate-500 mono-num">
                      {tp.datetime_pkt} · {tp.payment_channel}
                      {tp.reference_no ? ` · Ref: ${tp.reference_no}` : ''}
                    </div>
                  </div>
                  <div className="font-extrabold text-indigo-700 mono-num whitespace-nowrap">+Rs. {tp.amount}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Deducted Expenses Log */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="font-extrabold text-sm text-slate-900">Expenses Deducted</div>
            <span className="font-extrabold text-rose-600 mono-num">-Rs. {s.total_expenses ?? 0}</span>
          </div>
          {(report.expenses_list || []).length === 0 ? (
            <div className="text-slate-500 py-4 text-center">No operating expenses deducted in this period.</div>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {report.expenses_list.map((ex) => (
                <div
                  key={ex.id}
                  className="p-2.5 rounded-xl bg-rose-50/60 border border-rose-100 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold text-slate-900">{ex.title}</div>
                    <div className="text-[10px] text-slate-500">
                      <span className="mono-num">{ex.expense_date}</span> · {ex.category.replace('_', ' ')}
                      {ex.note ? ` · ${ex.note}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-extrabold text-rose-600 mono-num">-Rs. {ex.amount}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteExpense(ex.id)}
                      title="Delete expense"
                      className="p-1 rounded-lg hover:bg-rose-200/70 text-rose-700 no-print"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
