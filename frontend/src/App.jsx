import { useState, useEffect, useCallback } from "react";
import { api } from "./api";
import { Dashboard, History, Summary, CATEGORIES, today } from "./Pages";

function useInstallPrompt() {
  const [deferred, setDeferred] = useState(null);
  const [installed, setInstalled] = useState(() =>
    window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true
  );
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);

  useEffect(() => {
    const onPrompt = (e) => { e.preventDefault(); setDeferred(e); };
    const onInstalled = () => { setInstalled(true); setDeferred(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function promptInstall() {
    if (!deferred) return false;
    deferred.prompt();
    const { outcome } = await deferred.userChoice;
    setDeferred(null);
    if (outcome === "accepted") setInstalled(true);
    return outcome === "accepted";
  }

  return { canInstall: Boolean(deferred) && !installed, isIos: isIos && !installed, promptInstall };
}

function Auth({ onAuth, notify, install }) {
  const [mode, setMode] = useState("login");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault();
    if (mode === "register" && !f.name.trim()) return notify("Please enter your name", "error");
    setBusy(true);
    try {
      const r = await api(`/auth/${mode}`, { method: "POST", body: f });
      localStorage.setItem("token", r.token); onAuth(r.user);
    } catch (err) { notify(err.message, "error"); } finally { setBusy(false); }
  }
  const toggleMode = () => {
    setMode((m) => (m === "login" ? "register" : "login"));
    setF((prev) => ({ ...prev, password: "" }));
  };
  return (
    <div className="min-h-screen grid place-items-center bg-gradient-to-br from-slate-900 to-blue-950 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-8 shadow-xl">
        <div><h1 className="text-2xl font-bold">💸 SpendWise</h1>
          <p className="text-sm text-slate-500">{mode === "login" ? "Welcome back! Log in to continue." : "Create your private expense tracker."}</p></div>
        {mode === "register" && <input className="inp" autoComplete="name" maxLength={50} placeholder="Name" value={f.name} onChange={set("name")} required />}
        <input className="inp" type="email" autoComplete="email" maxLength={120} placeholder="Email" value={f.email} onChange={set("email")} required />
        <input className="inp" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} placeholder={mode === "register" ? "Password (min 8 characters)" : "Password"} minLength={mode === "register" ? 8 : 1} maxLength={72} value={f.password} onChange={set("password")} required />
        <button className="btn w-full" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}</button>
        <p className="text-center text-sm text-slate-500">
          {mode === "login" ? "New here? " : "Already registered? "}
          <button type="button" className="font-semibold text-emerald-600" onClick={toggleMode}>
            {mode === "login" ? "Sign up" : "Log in"}</button></p>
        {install.canInstall && (
          <button type="button" onClick={install.promptInstall} className="w-full rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50">
            ⬇ Install SpendWise app
          </button>
        )}
        {!install.canInstall && install.isIos && (
          <p className="text-center text-xs text-slate-400">Tip: tap Share → “Add to Home Screen” to install as an app.</p>
        )}
      </form>
    </div>
  );
}

function ExpenseModal({ item, onClose, onSaved, notify }) {
  const [f, setF] = useState(item ? { ...item, category: item.category || "" } : { amount: "", description: "", category: "", expense_date: today() });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);
  async function save(e) {
    e.preventDefault();
    const amount = parseFloat(f.amount);
    if (!(amount > 0 && amount <= 10_000_000)) return notify("Amount must be between ₹0.01 and ₹1,00,00,000", "error");
    if (!f.description.trim()) return notify("Please enter a description", "error");
    setBusy(true);
    try {
      await api(item ? `/expenses/${item.id}` : "/expenses", { method: item ? "PUT" : "POST",
        body: { amount, description: f.description.trim(), category: f.category || null, expense_date: f.expense_date } });
      notify(item ? "Expense updated" : "Expense added"); onSaved();
    } catch (err) { notify(err.message, "error"); setBusy(false); }
  }
  return (
    <div className="fixed inset-0 z-40 grid place-items-end sm:place-items-center bg-slate-900/50 p-0 sm:p-4" onClick={() => !busy && onClose()}>
      <form onSubmit={save} onClick={(e) => e.stopPropagation()} className="w-full max-w-md space-y-4 rounded-t-2xl sm:rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{item ? "Edit expense" : "Add expense"}</h2>
          <button type="button" aria-label="Close" onClick={onClose} disabled={busy} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">✕</button>
        </div>
        <label className="block text-sm font-medium">Amount (₹)
          <input className="inp mt-1" type="number" step="0.01" min="0.01" max="10000000" inputMode="decimal" autoFocus value={f.amount} onChange={set("amount")} required /></label>
        <label className="block text-sm font-medium">What was it for?
          <input className="inp mt-1" maxLength={100} placeholder="Lunch, Petrol, Bus…" value={f.description} onChange={set("description")} required /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm font-medium">Date
            <input className="inp mt-1" type="date" value={f.expense_date} onChange={set("expense_date")} required /></label>
          <label className="block text-sm font-medium">Category
            <select className="inp mt-1" value={f.category} onChange={set("category")}>
              <option value="">None</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        </div>
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={busy} className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-medium hover:bg-slate-50">Cancel</button>
          <button className="btn flex-1" disabled={busy}>{busy ? "Saving…" : "Save"}</button></div>
      </form>
    </div>
  );
}

function ConfirmDeleteModal({ item, busy, onCancel, onConfirm }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !busy && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, busy]);
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-slate-900/50 p-4" onClick={() => !busy && onCancel()}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-bold">Delete expense?</h2>
        <p className="text-sm text-slate-600">Remove <span className="font-semibold">"{item.description}"</span>? This can't be undone.</p>
        <div className="flex gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-medium hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={onConfirm} disabled={busy} className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-700 disabled:opacity-50">{busy ? "Deleting…" : "Delete"}</button>
        </div>
      </div>
    </div>
  );
}

const NAV = [["dashboard", "🏠", "Dashboard"], ["history", "🧾", "History"], ["summary", "📊", "Summary"]];

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState(null);
  const [page, setPage] = useState("dashboard");
  const [modal, setModal] = useState(null); // null | {} (new) | expense (edit)
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [ver, setVer] = useState(0);
  const [toasts, setToasts] = useState([]);
  const install = useInstallPrompt();

  const notify = useCallback((msg, type = "ok") => {
    const id = Math.random();
    setToasts((t) => [...t, { id, msg, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }, []);

  useEffect(() => {
    const onExpired = () => {
      setUser(null);
      setPage("dashboard");
      notify("Session expired. Please log in again.", "error");
    };
    window.addEventListener("auth:expired", onExpired);
    return () => window.removeEventListener("auth:expired", onExpired);
  }, [notify]);

  const checkAuth = useCallback(() => {
    if (!localStorage.getItem("token")) { setReady(true); setBootError(null); return; }
    setReady(false); setBootError(null);
    api("/auth/me")
      .then((u) => { setUser(u); setBootError(null); })
      .catch((err) => { if (localStorage.getItem("token")) setBootError(err.message); })
      .finally(() => setReady(true));
  }, []);

  useEffect(() => { checkAuth(); }, [checkAuth]);

  async function confirmRemove() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api(`/expenses/${deleteTarget.id}`, { method: "DELETE" });
      notify("Expense deleted");
      setDeleteTarget(null);
      setVer((v) => v + 1);
    } catch (e) {
      notify(e.message, "error");
    } finally {
      setDeleting(false);
    }
  }
  const logout = () => { localStorage.removeItem("token"); setUser(null); setPage("dashboard"); };

  const toast = (
    <div className="pointer-events-none fixed bottom-20 right-4 z-50 space-y-2 md:bottom-6 md:right-6">
      {toasts.map((t) => <div key={t.id} className={`pointer-events-auto rounded-xl px-4 py-3 text-sm text-white shadow-lg ${t.type === "error" ? "bg-red-500" : "bg-emerald-600"}`}>{t.msg}</div>)}
    </div>
  );
  if (!ready) return <div className="min-h-screen grid place-items-center bg-slate-50 text-sm text-slate-400">Loading SpendWise…</div>;
  if (bootError) return (
    <div className="min-h-screen grid place-items-center bg-slate-50 p-4">
      <div className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-xl font-bold">💸 SpendWise</h1>
        <p className="text-sm text-red-600">{bootError}</p>
        <div className="flex gap-2">
          <button onClick={checkAuth} className="btn flex-1">Retry</button>
          <button onClick={() => { localStorage.removeItem("token"); setBootError(null); }} className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-medium hover:bg-slate-50">Log out</button>
        </div>
      </div>
    </div>
  );
  if (!user) return <>{toast}<Auth onAuth={setUser} notify={notify} install={install} /></>;

  const ctx = { ver, edit: setModal, remove: setDeleteTarget };
  const View = { dashboard: Dashboard, history: History, summary: Summary }[page];
  return (
    <div className="min-h-screen md:pl-60">
      {toast}
      <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col bg-slate-900 p-5 text-slate-300 md:flex">
        <h1 className="mb-8 text-xl font-bold text-white">💸 SpendWise</h1>
        <nav className="flex-1 space-y-1">
          {NAV.map(([k, i, l]) => (
            <button key={k} onClick={() => setPage(k)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition ${page === k ? "bg-emerald-600 text-white" : "hover:bg-slate-800"}`}>{i} {l}</button>))}
        </nav>
        {install.canInstall && (
          <button onClick={install.promptInstall} className="mb-4 flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-emerald-400 transition hover:bg-slate-700">
            ⬇ Install app
          </button>
        )}
        <p className="truncate text-sm text-white">{user.name}</p>
        <button onClick={logout} className="mt-1 text-left text-xs text-slate-400 hover:text-white">Log out</button>
      </aside>

      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-100 bg-white/80 px-4 py-3 backdrop-blur md:px-8">
        <h2 className="font-semibold capitalize">{page}</h2>
        <div className="flex items-center gap-2 sm:gap-3">
          {install.canInstall && (
            <button onClick={install.promptInstall} className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 md:hidden">
              ⬇ Install
            </button>
          )}
          <button className="btn" onClick={() => setModal({})}>+ Add expense</button>
          <button onClick={logout} className="text-sm text-slate-500 md:hidden">Log out</button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl p-4 pb-24 md:p-8"><View {...ctx} /></main>

      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-3 border-t border-slate-100 bg-white md:hidden">
        {NAV.map(([k, i, l]) => (
          <button key={k} onClick={() => setPage(k)} className={`py-2.5 text-xs ${page === k ? "font-semibold text-emerald-600" : "text-slate-500"}`}><div className="text-lg">{i}</div>{l}</button>))}
      </nav>

      {modal && <ExpenseModal item={modal.id ? modal : null} notify={notify} onClose={() => setModal(null)}
        onSaved={() => { setModal(null); setVer((v) => v + 1); }} />}
      {deleteTarget && <ConfirmDeleteModal item={deleteTarget} busy={deleting} onCancel={() => setDeleteTarget(null)} onConfirm={confirmRemove} />}
    </div>
  );
}
