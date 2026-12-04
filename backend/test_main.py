import datetime as dt
import importlib
import os
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient


class SpendWiseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmpdir = tempfile.TemporaryDirectory()
        cls.db_path = os.path.join(cls.tmpdir.name, "test_spendwise.db")
        os.environ["DB_PATH"] = cls.db_path
        os.environ["SECRET_KEY"] = "test-secret-key-at-least-32-bytes-long!"
        import main
        importlib.reload(main)
        cls.main = main
        cls.client = TestClient(main.app)

    @classmethod
    def tearDownClass(cls):
        cls.tmpdir.cleanup()

    def setUp(self):
        c = self.main.sqlite3.connect(self.db_path)
        c.execute("DELETE FROM expenses")
        c.execute("DELETE FROM users")
        c.commit()
        c.close()

    def register(self, name="Alice", email="alice@example.com", password="password123"):
        r = self.client.post("/api/auth/register", json={"name": name, "email": email, "password": password})
        self.assertEqual(r.status_code, 200, r.text)
        data = r.json()
        return data["token"], data["user"], {"Authorization": f"Bearer {data['token']}"}

    def test_health(self):
        r = self.client.get("/api/health")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), {"status": "ok"})

    def test_auth_flow_and_validation(self):
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        self.assertEqual(self.client.get("/api/auth/me", headers={"Authorization": "Bearer bad"}).status_code, 401)

        self.assertEqual(
            self.client.post("/api/auth/register", json={"name": "A", "email": "not-an-email", "password": "password123"}).status_code,
            400,
        )
        self.assertEqual(
            self.client.post("/api/auth/register", json={"name": "A", "email": "a@b.com", "password": "short"}).status_code,
            422,
        )

        _, user, headers = self.register()
        self.assertEqual(user["email"], "alice@example.com")

        # Duplicate email
        self.assertEqual(
            self.client.post("/api/auth/register", json={"name": "A2", "email": "ALICE@example.com", "password": "password123"}).status_code,
            400,
        )

        # Login & /me
        me = self.client.get("/api/auth/me", headers=headers)
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.json()["email"], "alice@example.com")

        bad_login = self.client.post("/api/auth/login", json={"email": "alice@example.com", "password": "wrong"})
        self.assertEqual(bad_login.status_code, 401)

        ok_login = self.client.post("/api/auth/login", json={"email": "ALICE@example.com", "password": "password123"})
        self.assertEqual(ok_login.status_code, 200)
        self.assertIn("token", ok_login.json())

        # Registration toggle
        os.environ["ALLOW_REGISTRATION"] = "false"
        try:
            closed = self.client.post("/api/auth/register", json={"name": "Bob", "email": "bob@example.com", "password": "password123"})
            self.assertEqual(closed.status_code, 403)
        finally:
            os.environ["ALLOW_REGISTRATION"] = "true"

    def test_expense_crud_filters_and_user_isolation(self):
        _, _, h1 = self.register("Alice", "alice@example.com")
        _, _, h2 = self.register("Bob", "bob@example.com")

        today = dt.date.today()
        month = today.strftime("%Y-%m")

        r1 = self.client.post("/api/expenses", json={"amount": 120.5, "description": "50% off lunch", "category": "Food", "expense_date": today.isoformat()}, headers=h1)
        self.assertEqual(r1.status_code, 201)
        eid1 = r1.json()["id"]

        r2 = self.client.post("/api/expenses", json={"amount": 40, "description": "Bus_ticket", "category": None, "expense_date": today.isoformat()}, headers=h1)
        self.assertEqual(r2.status_code, 201)

        # User B adds own expense
        self.client.post("/api/expenses", json={"amount": 999, "description": "Bob item", "category": "Travel", "expense_date": today.isoformat()}, headers=h2)

        # Isolation checks
        self.assertEqual(len(self.client.get("/api/expenses", headers=h1).json()), 2)
        self.assertEqual(len(self.client.get("/api/expenses", headers=h2).json()), 1)
        self.assertEqual(self.client.put(f"/api/expenses/{eid1}", json={"amount": 1, "description": "Hack", "category": None, "expense_date": today.isoformat()}, headers=h2).status_code, 404)
        self.assertEqual(self.client.delete(f"/api/expenses/{eid1}", headers=h2).status_code, 404)

        # Filters & SQL LIKE escaping
        uncat = self.client.get(f"/api/expenses?month={month}&category=Uncategorized", headers=h1).json()
        self.assertEqual(len(uncat), 1)
        self.assertEqual(uncat[0]["description"], "Bus_ticket")

        pct_search = self.client.get("/api/expenses?q=50%25", headers=h1).json()
        self.assertEqual(len(pct_search), 1)
        self.assertEqual(pct_search[0]["id"], eid1)

        under_search = self.client.get("/api/expenses?q=_", headers=h1).json()
        self.assertEqual(len(under_search), 1)
        self.assertEqual(under_search[0]["description"], "Bus_ticket")

        # Update & delete
        upd = self.client.put(f"/api/expenses/{eid1}", json={"amount": 150, "description": "Team lunch", "category": "Food", "expense_date": today.isoformat()}, headers=h1)
        self.assertEqual(upd.status_code, 200)
        self.assertEqual(upd.json()["amount"], 150.0)

        # Dashboard, summary, monthly
        dash = self.client.get("/api/dashboard", headers=h1).json()
        self.assertEqual(dash["today_total"], 190.0)
        self.assertEqual(dash["month_total"], 190.0)
        self.assertEqual(dash["month_count"], 2)

        summ = self.client.get(f"/api/summary?month={month}", headers=h1).json()
        self.assertEqual(summ["total"], 190.0)
        self.assertEqual(summ["count"], 2)
        self.assertEqual(len(summ["categories"]), 2)

        monthly = self.client.get("/api/monthly?n=6", headers=h1).json()
        self.assertEqual(len(monthly), 6)
        self.assertEqual(monthly[-1]["month"], month)
        self.assertEqual(monthly[-1]["total"], 190.0)

        self.assertEqual(self.client.delete(f"/api/expenses/{eid1}", headers=h1).status_code, 204)
        self.assertEqual(self.client.delete(f"/api/expenses/{eid1}", headers=h1).status_code, 404)

    def test_spa_mount(self):
        dist = Path(self.tmpdir.name) / "dist"
        (dist / "assets").mkdir(parents=True)
        (dist / "index.html").write_text("<html>SpendWise SPA</html>", encoding="utf-8")
        (dist / "manifest.webmanifest").write_text('{"name":"SpendWise"}', encoding="utf-8")
        (dist / "sw.js").write_text("self.addEventListener('fetch', () => {});", encoding="utf-8")
        (dist / "assets" / "app.js").write_text("console.log('ok');", encoding="utf-8")

        from fastapi import FastAPI
        test_app = FastAPI()

        @test_app.get("/api/ping")
        def ping():
            return {"ok": True}

        self.assertTrue(self.main.mount_frontend(test_app, dist))
        c = TestClient(test_app)
        self.assertEqual(c.get("/api/ping").json(), {"ok": True})
        self.assertEqual(c.get("/api/missing").status_code, 404)
        self.assertIn("SpendWise SPA", c.get("/").text)
        self.assertIn("SpendWise SPA", c.get("/history").text)
        self.assertIn("console.log", c.get("/assets/app.js").text)
        mf = c.get("/manifest.webmanifest")
        self.assertEqual(mf.status_code, 200)
        self.assertIn("application/manifest+json", mf.headers["content-type"])
        sw = c.get("/sw.js")
        self.assertEqual(sw.status_code, 200)
        self.assertIn("javascript", sw.headers["content-type"])
        self.assertEqual(sw.headers["cache-control"], "no-cache")


if __name__ == "__main__":
    unittest.main()
