export async function api(path, opts = {}) {
  const token = localStorage.getItem("token");
  let res;
  try {
    res = await fetch("/api" + path, {
      ...opts,
      headers: {
        ...(opts.body !== undefined && { "Content-Type": "application/json" }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...opts.headers,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new Error("Cannot reach SpendWise server. Make sure the backend is running on port 8000.");
  }
  if (res.status === 401 && token) {
    localStorage.removeItem("token");
    window.dispatchEvent(new Event("auth:expired"));
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const d = data?.detail;
    const msg = typeof d === "string"
      ? d
      : Array.isArray(d) && d[0]?.msg
        ? `Invalid input: ${d[0].loc?.slice(-1)[0] ?? "field"} – ${d[0].msg}`
        : "Something went wrong";
    throw new Error(msg);
  }
  return data;
}
export const inr = (n) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(n || 0);
