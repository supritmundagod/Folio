"""Account-scoped PDF study conversations. No raw PDF bytes are stored."""
from contextlib import closing
import json
import secrets
import sqlite3
import time

from flask import abort, g, jsonify, request


class Conversations:
    def __init__(self, app, library):
        self.library = library

        @app.get("/api/conversations")
        def conversations():
            name = request.args.get("source")
            with closing(sqlite3.connect(g.space.path)) as db:
                db.row_factory = sqlite3.Row
                rows = db.execute("""SELECT id,source,title,updated,count,digest FROM conversations
                                     WHERE (? IS NULL OR source=?) ORDER BY updated DESC""", (name,name))
                entries = []
                for raw in rows:
                    entry = dict(raw)
                    entry["available"] = library.digests.get(entry["source"]) == entry.pop("digest")
                    entries.append(entry)
            return jsonify(conversations=entries)

        @app.get("/api/conversations/<key>")
        def read_conversation(key):
            source, digest, turns = self.read(key)
            return jsonify(id=key, source=source, turns=turns)

        @app.delete("/api/conversations/<key>")
        def delete_conversation(key):
            with closing(sqlite3.connect(g.space.path)) as db, db:
                if not db.execute("DELETE FROM conversations WHERE id=?", (key,)).rowcount:
                    abort(404, "Conversation no longer exists.")
            return jsonify(success=True)

    def read(self, key):
        with closing(sqlite3.connect(g.space.path)) as db:
            row = db.execute("SELECT source,digest,turns FROM conversations WHERE id=?", (key,)).fetchone()
        if not row:
            abort(404, "Conversation no longer exists.")
        source, digest, turns = row
        if self.library.digests.get(source) != digest:
            abort(409, "Restore the original PDF to reopen this conversation.")
        return source, digest, json.loads(turns)

    def start(self, key, sources):
        if len(sources) != 1 or (key is not None and not isinstance(key, str)):
            abort(400, "Select exactly one PDF for a saved conversation.")
        if key is None:
            digest = self.library.digests.get(sources[0])
            if not digest:
                abort(409, "The source changed. Reopen the PDF.")
            return secrets.token_hex(16), digest, []
        source, digest, turns = self.read(key)
        if source != sources[0]:
            abort(409, "This conversation belongs to another PDF.")
        if len(turns) >= 100:
            abort(409, "This conversation has 100 turns. Start a new one.")
        return key, digest, turns

    def append(self, key, source, digest, turns, message):
        if self.library.digests.get(source) != digest:
            abort(409, "The source changed while answering. Reopen the PDF.")
        encoded = json.dumps([*turns, message], ensure_ascii=False)
        now = time.time_ns() // 1_000_000
        with closing(sqlite3.connect(g.space.path)) as db, db:
            if turns:
                update = db.execute("""UPDATE conversations SET turns=?, count=count+1, updated=?
                                       WHERE id=? AND count=? AND digest=?""",
                                    (encoded, now, key, len(turns), digest))
                if not update.rowcount:
                    abort(409, "This conversation changed in another tab. Reopen it to continue.")
            else:
                db.execute("INSERT INTO conversations VALUES (?,?,?,?,?,1,?)",
                           (key, source, digest, message["question"][:120], now, encoded))
