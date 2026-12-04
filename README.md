# 💸 SpendWise – Personal Expense Tracker
React + Tailwind + Recharts frontend, FastAPI + SQLite backend, JWT auth (bcrypt-hashed passwords).

## Requirements
- Python 3.10+
- Node.js 18+

## Run locally (development)
**1. Backend**
```bash
cd backend
pip install -r requirements.txt
python -m uvicorn main:app --reload --port 8000
```
Creates `backend/spendwise.db` and `backend/.secret` on first run (keep both; don't share `.secret`).
API docs: http://localhost:8000/docs · Health check: http://localhost:8000/api/health

**2. Frontend**
```bash
cd frontend
npm install
npm run dev
```
Open http://localhost:5173, register, and start adding expenses.

## Run tests
```bash
cd backend
python -m unittest -v test_main.py
```

## Production / Deployment
### Single-server build (FastAPI serves built React SPA + API)
```bash
cd frontend
npm run build
cd ../backend
python -m uvicorn main:app --host 0.0.0.0 --port 8000
```
Open http://localhost:8000. When `frontend/dist` exists (or `STATIC_DIR` points to it), FastAPI automatically serves the built SPA alongside `/api/*`.

### Docker
```bash
docker build -t spendwise .
docker run -p 8000:8000 -v spendwise_data:/data -e SECRET_KEY="your-32+-char-secret" spendwise
```

## Install as an App (PWA)
SpendWise includes a Web App Manifest, PNG icons, and a Service Worker (`frontend/public/manifest.webmanifest` & `sw.js`).
- **Desktop (Chrome / Edge)**: open http://localhost:8000 (or your HTTPS URL) and click the **Install** icon in the address bar or the **Install app** button inside SpendWise.
- **Android (Chrome)**: tap **Install app** or browser menu → **Add to Home screen**.
- **iOS (Safari)**: tap **Share** → **Add to Home Screen**.

## Environment variables (see `.env.example`)
- `SECRET_KEY`: JWT signing key (recommended 32+ chars in production). Tokens last 7 days.
- `DB_PATH`: SQLite file path (defaults to `backend/spendwise.db`).
- `ALLOW_REGISTRATION`: Set to `false` to disable new user signups.
- `CORS_ORIGINS`: Comma-separated allowed origins for split frontend/backend hosting.
- `STATIC_DIR`: Path to built frontend assets (defaults to `frontend/dist`).
