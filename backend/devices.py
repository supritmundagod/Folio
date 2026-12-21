"""Opt-in browser records. Separate from the portable report export."""
from contextlib import closing
import json
import re
import secrets
import sqlite3

from flask import abort, g, jsonify, request


KEY = re.compile(r"(?:folio\.(?:(?:note|position|brief|search)\.v1\..+|collections\.v1|preferences)|theme)")


def validate(items):
    if not isinstance(items, list) or len(items) > 10000:
        abort(400, "Invalid sync snapshot.")
    seen = set()
    for pair in items:
        if not isinstance(pair, list) or len(pair) != 2 or not all(isinstance(s, str) for s in pair):
            abort(400, "Invalid sync record.")
        key, raw = pair
        if not KEY.fullmatch(key) or key in seen or len(key) > 1024:
            abort(400, "Unexpected or repeated sync record.")
        seen.add(key)
        if key == "theme":
            if raw not in ("light", "dark"):
                abort(400, "Invalid theme.")
            continue
        try:
            value = json.loads(raw)
        except (ValueError, RecursionError):
            abort(400, "Unreadable sync record.")
        if not isinstance(value, dict):
            abort(400, "Invalid sync value.")
        if ".v1." in key:
            field = "source_pdf" if key.startswith("folio.position.") else "id"
            if value.get(field) != key.split(".v1.", 1)[1]:
                abort(400, "Sync record ID mismatch.")
    return json.dumps(items, separators=(",", ":"))


def register_devices(app):
    @app.route("/api/workspace/devices", methods=["GET", "POST"])
    def device_records():
        writing = request.method == "POST"
        data = request.get_json() if writing else {}
        clear = data.get("clear") is True
        content = validate(data.get("items")) if writing and not clear else "[]"
        with closing(sqlite3.connect(g.space.path)) as db, db:
            db.execute("BEGIN IMMEDIATE" if writing else "BEGIN")
            row = db.execute("SELECT generation, revision, items FROM device_records WHERE id=1").fetchone()
            generation, revision, records = row or ("", 0, "[]")
            if not writing:
                return jsonify(generation=generation, revision=revision, items=json.loads(records))
            if (data.get("generation") != generation or type(data.get("revision")) is not int
                    or data["revision"] != revision):
                abort(409, "Another device synced. Preview the changes again.")
            if clear or not generation:
                generation = secrets.token_hex(16)
            revision += 1
            db.execute("INSERT OR REPLACE INTO device_records VALUES(1,?,?,?)",
                       (generation, revision, content))
        return jsonify(generation=generation, revision=revision)
