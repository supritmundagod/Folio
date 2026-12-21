"""Storage and portable exports for the signed-in account's research data."""
from contextlib import closing
from datetime import date
import json
from pathlib import Path
import sqlite3
import tempfile

from flask import g, send_file


# The account database can share the same path. Never export unrelated tables,
# free pages or a copy of the original SQLite file.
TABLES = {
    "conversations": """id TEXT PRIMARY KEY, source TEXT NOT NULL, digest TEXT NOT NULL,
        title TEXT NOT NULL, updated INTEGER NOT NULL, count INTEGER NOT NULL,
        turns TEXT NOT NULL""",
    "saved_reports": """id TEXT PRIMARY KEY, question TEXT NOT NULL, created INTEGER NOT NULL,
        versions TEXT NOT NULL, report TEXT NOT NULL, answers INTEGER NOT NULL DEFAULT 0""",
    "peer_feedback": """report_id TEXT NOT NULL REFERENCES saved_reports(id) ON DELETE CASCADE,
        id TEXT PRIMARY KEY, section INTEGER NOT NULL, author TEXT NOT NULL, verdict TEXT NOT NULL,
        note TEXT NOT NULL, added INTEGER NOT NULL, UNIQUE(report_id,section,author,verdict,note)""",
    "report_reviews": """report_id TEXT NOT NULL REFERENCES saved_reports(id) ON DELETE CASCADE,
        section INTEGER NOT NULL, verdict TEXT NOT NULL, note TEXT NOT NULL,
        revision INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(report_id, section)""",
}


def answer_count(report):
    return sum(bool(row and row.get("answer")) for row in [report["overview"], *report["sections"]])


def initialize(db):
    # Excluded from TABLES so research exports cannot contain synced browser records.
    db.execute("""CREATE TABLE IF NOT EXISTS device_records (
        id INTEGER PRIMARY KEY CHECK(id=1), generation TEXT NOT NULL,
        revision INTEGER NOT NULL, items TEXT NOT NULL)""")
    for name, columns in TABLES.items():
        db.execute(f"CREATE TABLE IF NOT EXISTS {name} ({columns})")
    db.execute("CREATE INDEX IF NOT EXISTS saved_question ON saved_reports(question,created)")
    if "answers" not in {r[1] for r in db.execute("PRAGMA table_info(saved_reports)")}:
        # Backfill once so Quick find never needs to read the saved passages.
        db.execute("ALTER TABLE saved_reports ADD COLUMN answers INTEGER NOT NULL DEFAULT 0")
        for key, raw in db.execute("SELECT id, report FROM saved_reports"):
            db.execute("UPDATE saved_reports SET answers=? WHERE id=?", (answer_count(json.loads(raw)), key))


def register_workspace(app):
    @app.get("/api/workspace/backup")
    def download_workspace():
        directory = tempfile.TemporaryDirectory()
        target = Path(directory.name) / "workspace.sqlite3"
        try:
            with closing(sqlite3.connect(target)) as out, out:
                out.execute("PRAGMA foreign_keys=ON")
                initialize(out)
                out.execute("ATTACH DATABASE ? AS original", (str(g.space.path),))
                out.execute("BEGIN")
                for table in TABLES:
                    # Select only the fields in the new database schema.
                    fields = ",".join(row[1] for row in out.execute(f"PRAGMA main.table_info({table})"))
                    out.execute(f"INSERT INTO main.{table} ({fields}) SELECT {fields} FROM original.{table}")
                out.commit()
                if out.execute("PRAGMA main.quick_check").fetchone() != ("ok",):
                    raise RuntimeError("Workspace export failed the integrity check")
            response = send_file(target, as_attachment=True, mimetype="application/octet-stream",
                                 download_name=f"folio-research-{date.today()}.sqlite3",
                                 conditional=False, etag=False)
            response.direct_passthrough = False
            response.call_on_close(directory.cleanup)
            return response
        except Exception:
            directory.cleanup()
            raise
