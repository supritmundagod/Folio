"""Short-lived two-person reviews. One worker owns both sessions and rooms."""
from contextlib import closing
import json
import re
import secrets
import sqlite3
from threading import RLock
import time

from flask import abort, g, jsonify, request


def excerpt(key, section):
    if not isinstance(key, str) or not re.fullmatch("[0-9a-f]{32}", key) or type(section) is not int:
        abort(400, "Select a saved answer.")
    with closing(sqlite3.connect(g.space.path)) as db:
        row = db.execute("SELECT question,report FROM saved_reports WHERE id=?", (key,)).fetchone()
    if not row:
        abort(404, "Saved report unavailable.")
    report = json.loads(row[1])
    parts = [report["overview"], *report["sections"]]
    part = parts[section+1] if -1 <= section < len(parts)-1 else None
    if not part or not part["answer"]:
        abort(400, "Choose an answer with citations.")
    quotes = []
    for n in dict.fromkeys(int(s) for s in re.findall(r"\[(\d+)\]", part["answer"])):
        source = part["results"][n-1]
        quotes.append(dict(number=n, file=source["source_pdf"], page=source["page"], text=source["chunk_text"]))
    return dict(question=row[0], answer=part["answer"], quotes=quotes)


def register_rooms(app, can_host):
    rooms = {}
    lock = RLock()

    def expire():
        for key, room in list(rooms.items()):
            if room["expires"] <= time.time():
                del rooms[key]

    def close_for(account, report=None):
        with lock:
            for key, room in list(rooms.items()):
                if (report is None and account in (room["host"], room["guest"])) or (
                        account == room["host"] and room["report"] == report):
                    del rooms[key]

    app.extensions["close_reviews"] = close_for

    def access(key):
        expire()
        room = rooms.get(key)
        if not room or g.account.id not in (room["host"], room["guest"]):
            abort(404, "This review is closed, expired or unavailable.")
        return room

    def info(key, room):
        hosting = g.account.id == room["host"]
        return dict(id=key, hosting=hosting, expires=room["expires"], joined=bool(room["guest"]),
                    question=room["excerpt"]["question"], messages=len(room["posts"]),
                    code=room["code"] if hosting else None)

    @app.get("/api/rooms")
    def list_rooms():
        with lock:
            expire()
            return jsonify(rooms=[info(key, r) for key, r in rooms.items()
                                  if g.account.id in (r["host"], r["guest"])])

    @app.post("/api/rooms")
    def start_room():
        data = request.get_json()
        if data.get("confirm") is not True:
            abort(400, "Confirm the selected answer before sharing.")
        if not can_host():
            return jsonify(error="Hosting live reviews requires an active subscription."), 402
        with lock:
            expire()
            if len(rooms) >= 100 or sum(r["host"] == g.account.id for r in rooms.values()) >= 5:
                abort(429, "Close another review before starting one.")
            key = secrets.token_hex(16)
            quoted = excerpt(data.get("report"), data.get("section"))
            rooms[key] = room = dict(host=g.account.id, guest=None, report=data["report"], excerpt=quoted,
                                     code=secrets.token_urlsafe(18), posts=[], expires=int(time.time())+1800)
            return jsonify(info(key, room)), 201

    @app.post("/api/rooms/join")
    def join_room():
        code = request.get_json().get("code")
        if not isinstance(code, str) or not re.fullmatch("[a-zA-Z0-9_-]{24}", code):
            abort(400, "Enter a complete invitation code.")
        with lock:
            expire()
            for key, room in rooms.items():
                if room["code"] and secrets.compare_digest(code, room["code"]):
                    if room["host"] == g.account.id:
                        abort(400, "Use a different account to join this review.")
                    room.update(guest=g.account.id, code=None, expires=int(time.time())+14400)
                    return jsonify(info(key, room))
            abort(404, "Invalid, used or expired invitation.")

    @app.get("/api/rooms/<key>")
    def read_room(key):
        since = request.args.get("after", type=int)
        with lock:
            room = access(key)
            answer = info(key, room)
            if since is None:
                answer["excerpt"] = room["excerpt"]
            answer["posts"] = room["posts"][max(0, since or 0):]
            return jsonify(answer)

    @app.post("/api/rooms/<key>")
    def post_message(key):
        data = request.get_json()
        text, verdict = data.get("text"), data.get("verdict", "")
        if not isinstance(text, str) or not 1 <= len(text.strip()) <= 1500 or verdict not in (
                "", "supported", "partial", "unsupported"):
            abort(400, "Write a comment of up to 1,500 characters.")
        with lock:
            room = access(key)
            if len(room["posts"]) >= 200:
                abort(409, "Review full. Save a transcript before ending it.")
            room["posts"].append(dict(text=text.strip(), verdict=verdict, author=g.account.username,
                                      hosting=g.account.id == room["host"], time=int(time.time())))
            return jsonify(success=True), 201

    @app.delete("/api/rooms/<key>")
    def end_room(key):
        with lock:
            access(key)
            del rooms[key]
            return jsonify(success=True)
