"""Local owner, invite-only members and revocable sessions for a single server."""
from collections import OrderedDict, deque
from contextlib import closing
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
import secrets
import sqlite3
from threading import RLock
import time

from flask import abort, g, jsonify, request, session
from werkzeug.security import check_password_hash, generate_password_hash


@dataclass(frozen=True)
class Account:
    id: str
    username: str
    managed: bool = False

    @property
    def admin(self):
        return self.id == "owner"


def validate_name(value):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 40 or not value.strip().isprintable():
        abort(400, "Use a username of 1 to 40 printable characters.")
    return value.strip()


def invite_digest(code):
    return sha256(code.encode()).hexdigest()


class Owner:
    def __init__(self, path, configured_password=None):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.managed = bool(configured_password)
        self.lock = RLock()
        self.sessions = OrderedDict()
        self._forget_history = None
        self.attempts = {}
        self.username = None
        self.password_hash = None
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS owner(
                id INTEGER PRIMARY KEY CHECK(id = 1), username TEXT NOT NULL,
                password_hash TEXT NOT NULL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS members(
                id TEXT PRIMARY KEY, username TEXT NOT NULL, normalized TEXT UNIQUE NOT NULL,
                password_hash TEXT, invite_hash TEXT, expires INTEGER, enabled INTEGER NOT NULL DEFAULT 1)""")
            if self.managed:
                self.username = "admin"
                self.password_hash = generate_password_hash(configured_password)
            else:
                row = db.execute("SELECT username,password_hash FROM owner WHERE id=1").fetchone()
                if row:
                    self.username, self.password_hash = row

    @property
    def primary(self):
        return Account("owner", self.username, self.managed)

    def current(self):
        with self.lock:
            sid = session.get("sid")
            expires, account = self.sessions.get(sid, (0, None))
            if expires <= time.monotonic():
                self._end(sid)
                return None
            return account

    def _end(self, sid):
        if self.sessions.pop(sid, None) and self._forget_history:
            self._forget_history(sid)

    def _start(self, account):
        self._end(session.get("sid"))
        session.clear()
        sid = session["sid"] = secrets.token_hex(32)
        self.sessions[sid] = (time.monotonic() + 12 * 3600, account)
        if len(self.sessions) > 128:
            self._end(next(iter(self.sessions)))
        return jsonify(success=True)

    def _limit(self, bucket):
        now = time.monotonic()
        attempts = self.attempts.setdefault(bucket, deque())
        while attempts and attempts[0] <= now - 60:
            attempts.popleft()
        if len(attempts) >= 8:
            abort(429, "Too many attempts. Wait a minute and try again.")
        attempts.append(now)
        return attempts

    @staticmethod
    def _new_hash(value):
        if not isinstance(value, str) or not 15 <= len(value) <= 256 or not value.strip():
            abort(400, "Use a password between 15 and 256 characters.")
        return generate_password_hash(value)

    def _verify(self, name, password):
        account = self.primary
        hashed = self.password_hash
        if name != self.username and isinstance(name, str) and self.username:
            with closing(sqlite3.connect(self.path)) as db:
                row = db.execute("""SELECT id,password_hash FROM members
                                    WHERE username=? AND enabled=1 AND password_hash IS NOT NULL""", (name,)).fetchone()
            if row:
                account, hashed = Account(row[0], name), row[1]
        attempts = self._limit(account.id if name == account.username else "unknown")
        if (not isinstance(password, str) or len(password) > 1024 or not hashed
                or not check_password_hash(hashed, password) or name != account.username):
            abort(401, "Incorrect username or password.")
        attempts.pop()
        return account

    def register(self, app, forget_history):
        self._forget_history = forget_history

        def revoke(account_id):
            for sid, (_, who) in list(self.sessions.items()):
                if who.id == account_id:
                    self._end(sid)

        def require_owner():
            if not g.account.admin:
                abort(403, "Only the owner can manage accounts.")

        @app.post("/api/auth/setup")
        def setup_owner():
            with self.lock:
                if self.username or self.managed:
                    abort(409, "This library has an owner. Reload to sign in.")
                if request.remote_addr not in ("127.0.0.1", "::1"):
                    abort(403, "Set up this library on the host computer.")
                body = request.get_json()
                name = validate_name(body.get("username"))
                hashed = self._new_hash(body.get("password"))
                try:
                    with closing(sqlite3.connect(self.path)) as db, db:
                        db.execute("INSERT INTO owner VALUES (1,?,?)", (name, hashed))
                except sqlite3.IntegrityError:
                    abort(409, "This library already has an owner.")
                self.username, self.password_hash = name, hashed
                return self._start(self.primary)

        @app.post("/api/auth/login")
        def login_owner():
            with self.lock:
                body = request.get_json()
                return self._start(self._verify(body.get("username"), body.get("password")))

        @app.get("/api/auth/session")
        def owner_session():
            who = g.account
            return jsonify(username=who.username, managed=who.managed, id=who.id, admin=who.admin)

        @app.post("/api/auth/logout")
        def logout_owner():
            with self.lock:
                sid = session.get("sid")
                self._end(sid)
                session.clear()
                return jsonify(success=True)

        @app.post("/api/auth/password")
        def change_password():
            with self.lock:
                if g.account.managed:
                    abort(403, "This password is managed through RAG_PASSWORD.")
                if self.current() != g.account:
                    abort(401, "Sign in again.")
                body = request.get_json()
                who = self._verify(g.account.username, body.get("current"))
                if who != g.account:
                    abort(401, "Sign in again.")
                hashed = self._new_hash(body.get("password"))
                with closing(sqlite3.connect(self.path)) as db, db:
                    if who.admin:
                        db.execute("UPDATE owner SET password_hash=? WHERE id=1", (hashed,))
                    else:
                        db.execute("UPDATE members SET password_hash=? WHERE id=?", (hashed, who.id))
                if who.admin:
                    self.password_hash = hashed
                revoke(who.id)
                return self._start(who)

        @app.get("/api/auth/members")
        def members():
            require_owner()
            with closing(sqlite3.connect(self.path)) as db:
                rows = db.execute("SELECT id,username,enabled,expires FROM members ORDER BY normalized")
                return jsonify(members=[dict(id=key,username=name,enabled=bool(enabled),expires=expires)
                                        for key, name, enabled, expires in rows])

        @app.post("/api/auth/members")
        def invite():
            require_owner()
            name = validate_name(request.get_json().get("username"))
            normalized = name.casefold()
            if normalized in (self.username.casefold(), "admin"):
                abort(409, "Choose another username.")
            key, code = secrets.token_hex(16), secrets.token_urlsafe(24)
            expires = int(time.time()) + 86400
            try:
                with self.lock, closing(sqlite3.connect(self.path)) as db, db:
                    db.execute("INSERT INTO members(id,username,normalized,invite_hash,expires) VALUES (?,?,?,?,?)",
                               (key,name,normalized,invite_digest(code),expires))
            except sqlite3.IntegrityError:
                abort(409, "That username already has an account or invitation.")
            return jsonify(id=key, username=name, code=code, expires=expires), 201

        @app.post("/api/auth/members/<key>")
        def change_member(key):
            require_owner()
            action = request.get_json().get("action")
            with self.lock, closing(sqlite3.connect(self.path)) as db, db:
                if action == "cancel":
                    changed = db.execute("DELETE FROM members WHERE id=? AND password_hash IS NULL", (key,))
                elif action in ("disable", "enable"):
                    changed = db.execute("""UPDATE members SET enabled=? WHERE id=? AND password_hash IS NOT NULL""",
                                         (action == "enable", key))
                else:
                    abort(400, "Choose an account action.")
                if not changed.rowcount:
                    abort(409, "Account changed. Refresh the list.")
                if action == "disable":
                    revoke(key)
                    app.extensions['close_reviews'](key)
            return jsonify(success=True)

        @app.post("/api/auth/join")
        def join_member():
            data = request.get_json()
            name = validate_name(data.get("username"))
            code = data.get("code")
            with self.lock, closing(sqlite3.connect(self.path)) as db, db:
                attempts = self._limit('invitations')
                row = db.execute("""SELECT id,invite_hash,expires FROM members
                                    WHERE username=? AND password_hash IS NULL AND enabled=1""", (name,)).fetchone()
                if (not self.username or not row or not isinstance(code, str) or row[2] <= time.time()
                        or not secrets.compare_digest(invite_digest(code), row[1])):
                    abort(400, "Use the exact username and an unused, unexpired invitation.")
                attempts.pop()
                hashed = self._new_hash(data.get("password"))
                db.execute("UPDATE members SET password_hash=?,invite_hash=NULL,expires=NULL WHERE id=?",
                           (hashed,row[0]))
                db.commit()
                return self._start(Account(row[0],name))
