"""Local billing rehearsal and optional Stripe test-mode adapter for live review hosting."""
from contextlib import closing
import os
import secrets
import sqlite3
from threading import RLock
import time

from flask import abort, g, jsonify, request
import stripe


def register_billing(app, path):
    mode = os.getenv("FOLIO_BILLING", "off")
    if mode not in ("off", "demo", "stripe_test"):
        raise RuntimeError("FOLIO_BILLING must be off, demo or stripe_test.")
    origin = app.config["FOLIO_ORIGIN"]
    if mode == "demo" and (origin or os.getenv("RAG_PASSWORD")):
        raise RuntimeError("Billing simulation is limited to the local, unmanaged server.")
    price = os.getenv("STRIPE_PRICE_ID", "")
    secret = os.getenv("STRIPE_WEBHOOK_SECRET", "")
    if mode == "stripe_test":
        key = os.getenv("STRIPE_SECRET_KEY", "")
        if not (key.startswith("sk_test_") and price.startswith("price_") and secret.startswith("whsec_")):
            raise RuntimeError("Configure a Stripe sandbox key, recurring price and webhook secret.")
        app.extensions["payments"] = stripe.StripeClient(key, http_client=stripe.RequestsClient(timeout=8))
    lock = RLock()
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS subscriptions (
            account TEXT, mode TEXT, customer TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'free',
            token TEXT NOT NULL, session TEXT, expires INTEGER, PRIMARY KEY(account,mode))""")

    def client():
        return app.extensions["payments"].v1

    def account(db, ident):
        db.row_factory = sqlite3.Row
        existing = db.execute("SELECT * FROM subscriptions WHERE account=? AND mode=?", (ident, mode)).fetchone()
        if existing:
            return existing
        db.execute("INSERT OR IGNORE INTO subscriptions(account,mode,token) VALUES(?,?,?)",
                   (ident, mode, secrets.token_hex(16)))
        return db.execute("SELECT * FROM subscriptions WHERE account=? AND mode=?", (ident, mode)).fetchone()

    def refresh(db, row):
        if mode != "stripe_test" or not row["customer"]:
            return row["status"]
        # Always ask for current state. Reordered and duplicate notifications are harmless.
        records = client().subscriptions.list(dict(customer=row["customer"], price=price,
                                                   status="all", limit=100)).data
        states = {item.status for item in records}
        status = next((s for s in ("active", "trialing", "past_due", "unpaid", "paused", "incomplete")
                       if s in states), "free")
        db.execute("UPDATE subscriptions SET status=? WHERE customer=?", (status, row["customer"]))
        return status

    def entitled(status):
        return status in ("active", "trialing")

    def can_host():
        if mode == "off":
            return True
        with lock, closing(sqlite3.connect(path)) as db, db:
            return entitled(refresh(db, account(db, g.account.id)))

    @app.errorhandler(stripe.StripeError)
    def provider_error(_error):
        return jsonify(error="Billing service unavailable. Try again later."), 503

    @app.get("/api/billing")
    def billing_status():
        if mode == "off":
            return jsonify(mode=mode, status="included", hosting=True, customer=False)
        with lock, closing(sqlite3.connect(path)) as db, db:
            row = account(db, g.account.id)
            status = refresh(db, row)
            return jsonify(mode=mode, status=status, hosting=entitled(status), customer=bool(row["customer"]))

    @app.post("/api/billing/demo")
    def simulate():
        if mode != "demo" or request.remote_addr not in ("127.0.0.1", "::1"):
            abort(404)
        status = request.get_json().get("status")
        if status not in ("active", "past_due", "free"):
            abort(400, "Invalid test state.")
        with lock, closing(sqlite3.connect(path)) as db, db:
            account(db, g.account.id)
            db.execute("UPDATE subscriptions SET status=? WHERE account=? AND mode=?", (status, g.account.id, mode))
        return jsonify(success=True)

    @app.post("/api/billing/<action>")
    def billing_link(action):
        if mode != "stripe_test" or action not in ("checkout", "portal"):
            abort(404)
        base = origin or request.host_url.rstrip("/")
        with lock, closing(sqlite3.connect(path)) as db, db:
            row = account(db, g.account.id)
            customer = row["customer"]
            if action == "portal":
                if not customer:
                    abort(409, "No billing account yet.")
                portal = client().billing_portal.sessions.create(dict(customer=customer, return_url=base+"/?billing=return"))
                return jsonify(url=portal.url)
            if refresh(db, row) != "free":
                abort(409, "Manage your current subscription in the billing portal.")
            if not customer:
                db.commit()
                customer = client().customers.create({}, options={"idempotency_key":"folio-"+row["token"]}).id
                db.execute("UPDATE subscriptions SET customer=? WHERE account=? AND mode=?",
                           (customer, g.account.id, mode))
                db.commit()
            if row["session"] and row["expires"] > time.time():
                current = client().checkout.sessions.retrieve(row["session"])
                if current.status == "open":
                    return jsonify(url=current.url)
                if current.status == "complete" and time.time() - current.created < 120:
                    abort(409, "Checkout is processing. Refresh the plan shortly.")
            token = row["session"] or row["token"]
            checkout = client().checkout.sessions.create(
                dict(customer=customer, mode="subscription", line_items=[dict(price=price, quantity=1)],
                     success_url=base+"/?billing=return", cancel_url=base+"/?billing=cancel"),
                options={"idempotency_key":"checkout-"+token})
            db.execute("UPDATE subscriptions SET session=?,expires=? WHERE customer=?",
                       (checkout.id, checkout.expires_at, customer))
            return jsonify(url=checkout.url)

    @app.post("/api/stripe/events")
    def provider_event():
        if mode != "stripe_test":
            abort(404)
        request.max_content_length = 1024 * 1024
        try:
            event = stripe.Webhook.construct_event(request.get_data(), request.headers.get("Stripe-Signature", ""), secret)
        except (ValueError, stripe.SignatureVerificationError):
            abort(400, "Invalid webhook.")
        if event.livemode:
            abort(400, "Only test events are accepted.")
        if event.type in ("checkout.session.completed", "customer.subscription.created",
                          "customer.subscription.updated", "customer.subscription.deleted",
                          "invoice.paid", "invoice.payment_failed"):
            with lock, closing(sqlite3.connect(path)) as db, db:
                db.row_factory = sqlite3.Row
                row = db.execute("SELECT * FROM subscriptions WHERE mode=? AND customer=?",
                                 (mode, event.data.object.customer)).fetchone()
                if row:
                    refresh(db, row)
        return jsonify(received=True)

    return can_host
