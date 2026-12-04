import { useState, useEffect } from "react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, PieChart, Pie, Cell } from "recharts";
import { api, inr } from "./api";

export const CATEGORIES = ["Food", "Travel", "Groceries", "Shopping", "Bills", "Entertainment", "Health", "Education", "Other"];
const COLORS = ["#f97316", "#10b981", "#3b82f6", "#8b5cf6", "#ef4444", "#eab308", "#14b8a6", "#ec4899", "#64748b"];
export const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const thisMonth = () => today().slice(0, 7);
const shift = (m, n) => { const [y, mo] = m.split("-").map(Number); const d = new Date(y, mo - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const label = (m, o = { month: "long", year: "numeric" }) => new Date(m + "-01T00:00").toLocaleDateString("en-IN", o);

function useLoad(path, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let ok = true;
    setState((s) => ({ ...s, error: null, loading: true }));
    api(path)
      .then((data) => ok && setState({ data, error: null, loading: false }))
      .catch((err) => ok && setState((s) => ({ ...s, error: err.message || "Failed to load data", loading: false })));
    return () => { ok = false; };
  }, [path, nonce, ...deps]);
  return { ...state, reload: () => setNonce((n) => n + 1) };
}
const Card = ({ title, right, children, className = "" }) => (
  <section className={`rounded-2xl border border-slate-100 bg-white p-5 shadow-sm transition hover:shadow-md ${className}`}>
    {title && <div className="mb-4 flex items-center justify-between"><h2 className="font-semibold">{title}</h2>{right}</div>}{children}</section>);
const Stat = ({ label, value, color = "text-slate-800" }) => (
  <Card><p className="text-sm text-slate-500">{label}</p><p className={`mt-1 text-2xl font-bold ${color}`}>{value}</p></Card>);
const Empty = ({ text }) => <p className="py-10 text-center text-sm text-slate-400">{text}</p>;
const Loading = () => <p className="py-20 text-center text-slate-400">Loading…</p>;
const LoadError = ({ message, onRetry }) => (
  <Card className="text-center">
    <p className="py-4 text-sm text-red-600">{message}</p>
    <button onClick={onRetry} className="btn">Retry</button>
  </Card>
);
const money = (v) => inr(v);

function TxList({ items, edit, remove, emptyText = "No expenses here yet. Tap “+ Add expense” to record one." }) {
  if (!items.length) return <Empty text={emptyText} />;
  return (
    <ul className="divide-y divide-slate-100">
      {items.map((x) => (
        <li key={x.id} className="flex items-center gap-2 py-3">
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{x.description}</p>
            <p className="text-xs text-slate-500">{new Date(x.expense_date + "T00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
              {" · "}<span className="rounded-full bg-slate-100 px-2 py-0.5">{x.category || "Uncategorized"}</span></p>
          </div>
          <p className="whitespace-nowrap font-semibold text-orange-600">−{inr(x.amount)}</p>
          <button aria-label="Edit" onClick={() => edit(x)} className="rounded-lg p-1.5 hover:bg-slate-100">✏️</button>
          <button aria-label="Delete" onClick={() => remove(x)} className="rounded-lg p-1.5 hover:bg-red-50">🗑️</button>
        </li>))}
    </ul>);
}

const MonthlyBars = ({ data }) => (
  <div className="h-64"><ResponsiveContainer>
    <BarChart data={data}><CartesianGrid strokeDasharray="3 3" vertical={false} />
      <XAxis dataKey="month" tickFormatter={(m) => label(m, { month: "short" })} tickLine={false} fontSize={12} />
      <YAxis tickFormatter={(v) => (v >= 1000 ? v / 1000 + "k" : v)} tickLine={false} axisLine={false} fontSize={12} width={40} />
      <Tooltip formatter={money} labelFormatter={(m) => label(m)} />
      <Bar dataKey="total" name="Spent" fill="#f97316" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div>);

export function Dashboard({ ver, edit, remove }) {
  const d = useLoad("/dashboard", [ver]);
  const m = useLoad("/monthly?n=6", [ver]);
  if (d.error) return <LoadError message={d.error} onRetry={d.reload} />;
  if (m.error) return <LoadError message={m.error} onRetry={m.reload} />;
  if (!d.data || !m.data) return <Loading />;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Stat label="This month" value={inr(d.data.month_total)} color="text-orange-600" />
        <Stat label="Today" value={inr(d.data.today_total)} color="text-orange-500" />
        <Stat label="This week" value={inr(d.data.week_total)} color="text-orange-500" />
        <Stat label="Transactions this month" value={d.data.month_count} color="text-emerald-600" />
      </div>
      <div className="grid gap-6 lg:grid-cols-5">
        <Card title="Monthly spending" className="lg:col-span-3"><MonthlyBars data={m.data} /></Card>
        <Card title="Recent transactions" className="lg:col-span-2"><TxList items={d.data.recent} edit={edit} remove={remove} /></Card>
      </div>
    </div>);
}

export function History({ ver, edit, remove }) {
  const [month, setMonth] = useState(thisMonth());
  const [cat, setCat] = useState("");
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  useEffect(() => { const t = setTimeout(() => setDq(q), 250); return () => clearTimeout(t); }, [q]);
  const p = new URLSearchParams(Object.entries({ month, category: cat, q: dq }).filter(([, v]) => v));
  const items = useLoad(`/expenses?${p}`, [ver]);
  const hasFilters = Boolean(cat || q || month !== thisMonth());
  const clearFilters = () => { setMonth(thisMonth()); setCat(""); setQ(""); setDq(""); };
  return (
    <Card
      title="Expense history"
      right={
        <div className="flex items-center gap-3">
          {hasFilters && <button onClick={clearFilters} className="text-xs font-medium text-emerald-600 hover:underline">Reset filters</button>}
          {items.data && <span className="text-sm font-semibold text-orange-600">{inr(items.data.reduce((s, x) => s + x.amount, 0))}</span>}
        </div>
      }
    >
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="flex min-w-0 items-center gap-2">
          <input className="inp min-w-0 flex-1" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          {month && <button type="button" onClick={() => setMonth("")} className="shrink-0 whitespace-nowrap text-xs font-medium text-emerald-600 hover:underline">All time</button>}
        </div>
        <select className="inp min-w-0" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">All categories</option>{[...CATEGORIES, "Uncategorized"].map((c) => <option key={c}>{c}</option>)}</select>
        <div className="relative min-w-0 sm:col-span-2 lg:col-span-1">
          <input className="inp pr-8" placeholder="🔍 Search description" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && <button type="button" aria-label="Clear search" onClick={() => { setQ(""); setDq(""); }} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600">✕</button>}
        </div>
      </div>
      {items.error ? <LoadError message={items.error} onRetry={items.reload} /> : items.data ? (
        <TxList items={items.data} edit={edit} remove={remove} emptyText={cat || dq ? "No expenses match your filters." : "No expenses here yet. Tap “+ Add expense” to record one."} />
      ) : <Loading />}
    </Card>);
}

export function Summary({ ver }) {
  const [month, setMonth] = useState(thisMonth());
  const s = useLoad(`/summary?month=${month}`, [ver]);
  const m = useLoad("/monthly?n=12", [ver]);
  const nav = "rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-40";
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <button className={nav} onClick={() => setMonth(shift(month, -1))}>‹ Prev</button>
        <div className="text-center"><h2 className="text-lg font-bold">{label(month)}</h2>
          {month !== thisMonth() && <button className="text-xs text-emerald-600" onClick={() => setMonth(thisMonth())}>Jump to this month</button>}</div>
        <button className={nav} disabled={month >= thisMonth()} onClick={() => setMonth(shift(month, 1))}>Next ›</button>
      </div>
      {s.error ? <LoadError message={s.error} onRetry={s.reload} /> : !s.data ? <Loading /> : (<>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Stat label="Total spent" value={inr(s.data.total)} color="text-orange-600" />
          <Stat label="Transactions" value={s.data.count} color="text-emerald-600" />
          <Stat label="Daily average" value={inr(s.data.daily_average)} color="text-orange-500" />
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="By category">
            {!s.data.categories.length ? <Empty text="No spending this month." /> : (<>
              <div className="h-52"><ResponsiveContainer><PieChart>
                <Pie data={s.data.categories} dataKey="total" nameKey="category" innerRadius={50} outerRadius={85} paddingAngle={2}>
                  {s.data.categories.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip formatter={money} /></PieChart></ResponsiveContainer></div>
              <ul className="mt-3 space-y-1.5 text-sm">{s.data.categories.map((c, i) => (
                <li key={c.category} className="flex items-center gap-2"><span className="h-3 w-3 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                  <span className="flex-1">{c.category}</span><span className="font-medium">{inr(c.total)}</span>
                  <span className="w-10 text-right text-slate-400">{s.data.total > 0 ? Math.round((c.total / s.data.total) * 100) : 0}%</span></li>))}</ul></>)}
          </Card>
          <Card title="Daily spending">
            <div className="h-72"><ResponsiveContainer><BarChart data={s.data.daily}><CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="day" tickLine={false} fontSize={11} interval={2} />
              <YAxis tickFormatter={(v) => (v >= 1000 ? v / 1000 + "k" : v)} tickLine={false} axisLine={false} fontSize={11} width={40} />
              <Tooltip formatter={money} labelFormatter={(d) => `Day ${d}`} />
              <Bar dataKey="total" name="Spent" fill="#10b981" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
          </Card>
        </div>
        <Card title="Last 12 months">{m.error ? <LoadError message={m.error} onRetry={m.reload} /> : m.data ? <MonthlyBars data={m.data} /> : <Loading />}</Card>
      </>)}
    </div>);
}
