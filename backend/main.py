"""SpendWise API - FastAPI + SQLite/PostgreSQL."""
import hmac, mimetypes, os, re, sqlite3, secrets, threading, datetime as dt
from calendar import monthrange
from pathlib import Path
from typing import Annotated, Optional

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/javascript", ".js")
import bcrypt, jwt
from fastapi import FastAPI, Depends, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.security import HTTPBearer
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, StringConstraints

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:  # pragma: no cover - optional when only SQLite is used
    psycopg = None
    dict_row = None

BASE_DIR = Path(__file__).resolve().parent
DB = os.getenv("DB_PATH", str(BASE_DIR / "spendwise.db"))
DATABASE_URL = os.getenv("DATABASE_URL") or os.getenv("POSTGRES_URL") or ""
IS_PG = DATABASE_URL.startswith(("postgres://", "postgresql://"))
MONTH = r"^\d{4}-(0[1-9]|1[0-2])$"
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

def _secret():  # JWT signing key: env var, or generated once and saved in .secret
    if os.getenv("SECRET_KEY"):
        return os.environ["SECRET_KEY"]
    secret_file = BASE_DIR / ".secret"
    if secret_file.exists():
        return secret_file.read_text(encoding="utf-8").strip()
    val = secrets.token_hex(32)
    try:
        secret_file.write_text(val, encoding="utf-8")
    except OSError:
        pass
    return val
SECRET = _secret()

SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL, hashed_password TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS expenses(id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount REAL NOT NULL CHECK(amount>0), description TEXT NOT NULL, category TEXT,
  expense_date TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_exp ON expenses(user_id, expense_date);"""

PG_STATEMENTS = [
    """CREATE TABLE IF NOT EXISTS users(
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        hashed_password TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )""",
    """CREATE TABLE IF NOT EXISTS expenses(
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        amount DOUBLE PRECISION NOT NULL CHECK(amount>0),
        description TEXT NOT NULL,
        category TEXT,
        expense_date TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )""",
    "CREATE INDEX IF NOT EXISTS idx_exp ON expenses(user_id, expense_date)",
]

_init_lock = threading.Lock()
_initialized_target = None

class DBConn:
    """Thin adapter supporting both sqlite3 and psycopg connections."""
    def __init__(self, conn, is_pg: bool):
        self.conn = conn
        self.is_pg = is_pg

    def _sql(self, sql: str) -> str:
        return sql.replace("?", "%s") if self.is_pg else sql

    def fetchone(self, sql: str, params=()):
        row = self.conn.execute(self._sql(sql), params).fetchone()
        return dict(row) if row is not None else None

    def fetchall(self, sql: str, params=()):
        return [dict(r) for r in self.conn.execute(self._sql(sql), params).fetchall()]

    def execute(self, sql: str, params=()):
        return self.conn.execute(self._sql(sql), params)

    def insert_id(self, sql: str, params=()):
        if self.is_pg:
            row = self.conn.execute(self._sql(sql) + " RETURNING id", params).fetchone()
            return row["id"]
        return self.conn.execute(sql, params).lastrowid

    def commit(self):
        self.conn.commit()

def init_db(db_path: str = DB):
    global _initialized_target
    target = ("pg", DATABASE_URL) if IS_PG else ("sqlite", db_path)
    with _init_lock:
        if _initialized_target == target:
            return
        if IS_PG:
            if psycopg is None:
                raise RuntimeError("psycopg is required when DATABASE_URL is set")
            with psycopg.connect(DATABASE_URL, autocommit=True) as c:
                for stmt in PG_STATEMENTS:
                    c.execute(stmt)
        else:
            if db_path != ":memory:":
                Path(db_path).parent.mkdir(parents=True, exist_ok=True)
            c = sqlite3.connect(db_path, timeout=10.0)
            c.execute("PRAGMA journal_mode=WAL")
            c.executescript(SQLITE_SCHEMA)
            c.close()
        _initialized_target = target

if not IS_PG:
    init_db()

def get_db():
    init_db()
    if IS_PG:
        c = psycopg.connect(DATABASE_URL, row_factory=dict_row)
        try: yield DBConn(c, True)
        finally: c.close()
    else:
        c = sqlite3.connect(DB, timeout=10.0, check_same_thread=False); c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys=ON")
        try: yield DBConn(c, False)
        finally: c.close()

# ---------- schemas ----------
Text = lambda n: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=n)]
class RegisterIn(BaseModel):
    name: Text(50); email: Text(120); password: str = Field(min_length=8, max_length=72)
class LoginIn(BaseModel):
    email: Text(120); password: str = Field(max_length=72)
class ExpenseIn(BaseModel):
    amount: float = Field(gt=0, le=10_000_000)
    description: Text(100)
    category: Optional[str] = Field(None, max_length=30)
    expense_date: dt.date

# ---------- auth ----------
app = FastAPI(title="SpendWise")
origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["*"], allow_headers=["*"])
bearer = HTTPBearer(auto_error=False)

@app.get("/api/health")
def health(db: DBConn = Depends(get_db)):
    db.fetchone("SELECT 1 AS ok")
    return {"status": "ok"}

@app.get("/api/admin/export", include_in_schema=False)
def admin_export(x_migration_secret: str = Header(""), db: DBConn = Depends(get_db)):
    expected = os.getenv("MIGRATION_SECRET", "")
    if not expected or not hmac.compare_digest(x_migration_secret, expected):
        raise HTTPException(404, "Not found")
    return {
        "users": db.fetchall("SELECT id, name, email, hashed_password, created_at FROM users ORDER BY id"),
        "expenses": db.fetchall("SELECT id, user_id, amount, description, category, expense_date, created_at, updated_at FROM expenses ORDER BY id"),
    }

def token_for(u):
    exp = dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=7)
    return jwt.encode({"sub": str(u["id"]), "exp": exp}, SECRET, "HS256")

def user(cred=Depends(bearer), db: DBConn = Depends(get_db)):
    if not cred or not cred.credentials:
        raise HTTPException(401, "Please log in again")
    try:
        uid = int(jwt.decode(cred.credentials, SECRET, algorithms=["HS256"])["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(401, "Please log in again")
    r = db.fetchone("SELECT id,name,email FROM users WHERE id=?", (uid,))
    if not r: raise HTTPException(401, "Please log in again")
    return r

@app.post("/api/auth/register")
def register(b: RegisterIn, db: DBConn = Depends(get_db)):
    if os.getenv("ALLOW_REGISTRATION", "true").lower() == "false":
        raise HTTPException(403, "Registration is closed")
    email = b.email.lower()
    if not EMAIL.match(email): raise HTTPException(400, "Enter a valid email address")
    if db.fetchone("SELECT 1 FROM users WHERE email=?", (email,)):
        raise HTTPException(400, "Email already registered")
    h = bcrypt.hashpw(b.password.encode()[:72], bcrypt.gensalt()).decode()
    uid = db.insert_id("INSERT INTO users(name,email,hashed_password) VALUES(?,?,?)", (b.name, email, h)); db.commit()
    u = {"id": uid, "name": b.name, "email": email}
    return {"token": token_for(u), "user": u}

@app.post("/api/auth/login")
def login(b: LoginIn, db: DBConn = Depends(get_db)):
    r = db.fetchone("SELECT * FROM users WHERE email=?", (b.email.lower(),))
    if not r or not bcrypt.checkpw(b.password.encode()[:72], r["hashed_password"].encode()):
        raise HTTPException(401, "Incorrect email or password")
    u = {"id": r["id"], "name": r["name"], "email": r["email"]}
    return {"token": token_for(u), "user": u}

@app.get("/api/auth/me")
def me(u=Depends(user)): return u

# ---------- expenses (every query is scoped to the logged-in user) ----------
def span(month):
    y, m = map(int, month.split("-"))
    return f"{month}-01", f"{month}-{monthrange(y, m)[1]:02d}"

def tot(db: DBConn, uid, a, b):
    r = db.fetchone("SELECT COALESCE(SUM(amount),0) s, COUNT(*) n FROM expenses WHERE user_id=? AND expense_date BETWEEN ? AND ?", (uid, a, b))
    return round(float(r["s"]), 2), int(r["n"])

def norm(b): return (round(b.amount, 2), b.description, (b.category or "").strip() or None, b.expense_date.isoformat())
def get_one(db: DBConn, eid): return db.fetchone("SELECT * FROM expenses WHERE id=?", (eid,))

@app.get("/api/expenses")
def list_expenses(month: Optional[str] = Query(None, pattern=MONTH), category: Optional[str] = None,
                  q: Optional[str] = None, u=Depends(user), db: DBConn = Depends(get_db)):
    sql, a = "SELECT * FROM expenses WHERE user_id=?", [u["id"]]
    if month: sql += " AND expense_date BETWEEN ? AND ?"; a += span(month)
    if category == "Uncategorized": sql += " AND category IS NULL"
    elif category: sql += " AND category=?"; a.append(category)
    if q:
        esc = q.replace("!", "!!").replace("%", "!%").replace("_", "!_")
        op = "ILIKE" if db.is_pg else "LIKE"
        sql += f" AND description {op} ? ESCAPE '!'"
        a.append(f"%{esc}%")
    return db.fetchall(sql + " ORDER BY expense_date DESC, id DESC", a)

@app.post("/api/expenses", status_code=201)
def add(b: ExpenseIn, u=Depends(user), db: DBConn = Depends(get_db)):
    eid = db.insert_id("INSERT INTO expenses(user_id,amount,description,category,expense_date) VALUES(?,?,?,?,?)", (u["id"], *norm(b))); db.commit()
    return get_one(db, eid)

@app.put("/api/expenses/{eid}")
def edit(eid: int, b: ExpenseIn, u=Depends(user), db: DBConn = Depends(get_db)):
    cur = db.execute("UPDATE expenses SET amount=?,description=?,category=?,expense_date=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?", (*norm(b), eid, u["id"])); db.commit()
    if not cur.rowcount: raise HTTPException(404, "Expense not found")
    return get_one(db, eid)

@app.delete("/api/expenses/{eid}", status_code=204)
def delete(eid: int, u=Depends(user), db: DBConn = Depends(get_db)):
    cur = db.execute("DELETE FROM expenses WHERE id=? AND user_id=?", (eid, u["id"])); db.commit()
    if not cur.rowcount: raise HTTPException(404, "Expense not found")

# ---------- calculations ----------
@app.get("/api/dashboard")
def dashboard(u=Depends(user), db: DBConn = Depends(get_db)):
    t = dt.date.today(); wk = t - dt.timedelta(days=t.weekday())  # week starts Monday
    mt, mn = tot(db, u["id"], *span(t.strftime("%Y-%m")))
    recent = db.fetchall("SELECT * FROM expenses WHERE user_id=? ORDER BY expense_date DESC, id DESC LIMIT 6", (u["id"],))
    return {"today_total": tot(db, u["id"], t.isoformat(), t.isoformat())[0],
            "week_total": tot(db, u["id"], wk.isoformat(), t.isoformat())[0],
            "month_total": mt, "month_count": mn, "recent": recent}

@app.get("/api/summary")
def summary(month: str = Query(..., pattern=MONTH), u=Depends(user), db: DBConn = Depends(get_db)):
    a, b = span(month); total, n = tot(db, u["id"], a, b)
    days = int(b[-2:]); cur = dt.date.today().strftime("%Y-%m")
    elapsed = dt.date.today().day if month == cur else days  # current month: average over days so far
    cats = [{"category": r["c"], "total": round(float(r["s"]), 2)} for r in db.fetchall(
        "SELECT COALESCE(category,'Uncategorized') c, SUM(amount) s FROM expenses WHERE user_id=? AND expense_date BETWEEN ? AND ? GROUP BY c ORDER BY s DESC", (u["id"], a, b))]
    by_day = {r["d"]: float(r["s"]) for r in db.fetchall(
        "SELECT expense_date d, SUM(amount) s FROM expenses WHERE user_id=? AND expense_date BETWEEN ? AND ? GROUP BY d", (u["id"], a, b))}
    daily = [{"day": i, "total": round(by_day.get(f"{month}-{i:02d}", 0), 2)} for i in range(1, days + 1)]
    return {"month": month, "total": total, "count": n, "daily_average": round(total / elapsed, 2),
            "categories": cats, "daily": daily}

@app.get("/api/monthly")
def monthly(n: int = Query(6, ge=1, le=24), u=Depends(user), db: DBConn = Depends(get_db)):
    t = dt.date.today(); y, m, months = t.year, t.month, []
    for _ in range(n):
        months.append(f"{y:04d}-{m:02d}"); m -= 1
        if m == 0: y, m = y - 1, 12
    months.reverse()
    rows = {r["m"]: float(r["s"]) for r in db.fetchall(
        "SELECT substr(expense_date,1,7) m, SUM(amount) s FROM expenses WHERE user_id=? AND expense_date BETWEEN ? AND ? GROUP BY m",
        (u["id"], months[0] + "-01", span(months[-1])[1]))}
    return [{"month": x, "total": round(rows.get(x, 0), 2)} for x in months]

# ---------- optional built frontend serving (single-server deployment) ----------
def mount_frontend(target_app: FastAPI, dist_dir: Path):
    if not (dist_dir.is_dir() and (dist_dir / "index.html").is_file()):
        return False
    root = dist_dir.resolve()
    assets_dir = root / "assets"
    if assets_dir.is_dir():
        target_app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @target_app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(404, "Not found")
        candidate = (root / full_path).resolve()
        if full_path and candidate.is_file() and candidate.is_relative_to(root):
            headers = {"Cache-Control": "no-cache"} if full_path in {"sw.js", "manifest.webmanifest"} else None
            media_type = "application/manifest+json" if candidate.suffix == ".webmanifest" else None
            return FileResponse(candidate, headers=headers, media_type=media_type)
        return FileResponse(root / "index.html")
    return True

DIST_DIR = Path(os.getenv("STATIC_DIR", str(BASE_DIR.parent / "frontend" / "dist")))
mount_frontend(app, DIST_DIR)
