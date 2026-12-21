"""Research snapshots live in the signed-in account's conversation database."""
from contextlib import closing
import json
import re
import secrets
import sqlite3
import time

from workspace import answer_count
from flask import abort, g, jsonify, request


def _snapshot(data, library):
    question = data.get("question")
    sections = data.get("sections")
    overview = data.get("overview")
    if not isinstance(question, str) or not question.strip() or len(question) > 1000:
        abort(400, "Enter a report question.")
    if not isinstance(sections, list) or not 1 <= len(sections) <= 6:
        abort(400, "Choose one to six PDFs.")
    versions = {}
    ids = set()

    def section(raw, single):
        if not isinstance(raw, dict):
            abort(400, "Invalid report section.")
        part = {}
        if single:
            file, digest = raw.get("file"), raw.get("digest")
            if (not isinstance(file, str) or not file or file in versions or
                    not isinstance(digest, str) or not digest):
                abort(400, "Each PDF must have one versioned section.")
            part["file"] = file
            versions[file] = digest
        references = raw.get("ids")
        if (not isinstance(references, list) or len(references) > 5 or
                any(not isinstance(k, str) or not re.fullmatch(r"[a-f0-9]{32}-[0-9]{1,10}", k)
                    for k in references) or len(set(references)) != len(references)):
            abort(400, "Invalid report references.")
        answer = raw.get("answer")
        mode = raw.get("answer_mode")
        if mode not in ("none", "insufficient", "extractive", "ollama", "failed"):
            abort(400, "Unknown report section format.")
        if mode in ("extractive", "ollama"):
            if not isinstance(answer, str) or not answer.strip() or len(answer) > 16000:
                abort(400, "Invalid report text.")
            citations = re.findall(r"\[([0-9]+)\]", answer)
            if not citations or any(n not in {str(i+1) for i in range(len(references))} for n in citations):
                abort(400, "Some citations do not match the report's passages.")
        elif answer is not None:
            abort(400, "Unexpected text for an unanswered section.")
        if mode == "failed":
            part["error"] = "Search failed when this report was built."
        ids.update(references)
        return dict(part, answer=answer, answer_mode=mode, ids=references)

    parts = [section(row, True) for row in sections]
    combined = section(overview, False) if overview is not None else None
    if not ids:
        abort(400, "There are no passages to save.")
    # Do not trust page numbers or quotes posted by the browser. Use the index.
    evidence = library.report_passages(versions, ids)
    if evidence is None:
        abort(409, "A PDF or its index changed. Rebuild the report before saving.")
    for part in parts + ([combined] if combined else []):
        part["results"] = [evidence[k] for k in part.pop("ids")]
        if any(row["source_pdf"] not in versions or
               ("file" in part and row["source_pdf"] != part["file"]) for row in part["results"]):
            abort(400, "A passage belongs to a different PDF.")
    return question.strip(), versions, dict(sections=parts, overview=combined)


def _previous(db, key):
    row = db.execute("""SELECT p.id FROM saved_reports p JOIN saved_reports current ON p.question=current.question
                        WHERE current.id=? AND (p.created,p.rowid)<(current.created,current.rowid)
                        ORDER BY p.created DESC,p.rowid DESC LIMIT 1""", (key,)).fetchone()
    return row[0] if row else None


def register_reports(app, library):
    @app.post("/api/reports")
    def save_report():
        question, versions, report = _snapshot(request.get_json(), library)
        key = secrets.token_hex(16)
        created = time.time_ns() // 1_000_000
        with closing(sqlite3.connect(g.space.path)) as db, db:
            db.execute("INSERT INTO saved_reports (id,question,created,versions,report,answers) VALUES (?,?,?,?,?,?)",
                       (key, question, created, json.dumps(versions), json.dumps(report, ensure_ascii=False), answer_count(report)))
            previous = _previous(db, key)
        return jsonify(id=key, created=created, previous_id=previous), 201

    @app.get("/api/reports")
    def list_reports():
        with closing(sqlite3.connect(g.space.path)) as db:
            rows = db.execute("""
                SELECT r.id, r.question, r.created, r.versions, r.answers,
                       COUNT(v.section), COUNT(CASE WHEN v.verdict='supported' THEN 1 END),
                       COUNT(CASE WHEN v.verdict='partial' THEN 1 END),
                       COUNT(CASE WHEN v.verdict='unsupported' THEN 1 END)
                FROM saved_reports r LEFT JOIN report_reviews v
                ON r.id=v.report_id AND v.verdict!='pending'
                GROUP BY r.id ORDER BY r.created DESC
            """)
            return jsonify(reports=[dict(id=key, question=q, created=created, sources=list(json.loads(versions)),
                                         answers=answers, reviewed=reviewed, supported=supported,
                                         partial=partial, unsupported=unsupported)
                                    for key, q, created, versions, answers, reviewed, supported, partial, unsupported in rows])

    @app.get("/api/reports/<key>")
    def read_report(key):
        with closing(sqlite3.connect(g.space.path)) as db:
            db.execute("BEGIN")
            row = db.execute("SELECT question,created,versions,report FROM saved_reports WHERE id=?",
                             (key,)).fetchone()
            if row is None:
                abort(404, "This saved report no longer exists.")
            db.row_factory = sqlite3.Row
            feedback = db.execute("""SELECT id,section,author,verdict,note,added FROM peer_feedback
                                     WHERE report_id=? ORDER BY added DESC""", (key,))
            reviews = db.execute("""SELECT section,verdict,note,revision,updated FROM report_reviews
                                    WHERE report_id=?""", (key,))
            return jsonify(id=key, previous_id=_previous(db, key), question=row[0], created=row[1], versions=json.loads(row[2]),
                           feedback=[dict(item) for item in feedback],
                           reviews={str(v["section"]): dict(v) for v in reviews}, **json.loads(row[3]))

    @app.get("/api/reports/<key>/audit")
    def audit_report(key):
        with closing(sqlite3.connect(g.space.path)) as db:
            row = db.execute("SELECT versions,report FROM saved_reports WHERE id=?", (key,)).fetchone()
        if row is None:
            abort(404, "This saved report no longer exists.")
        report = json.loads(row[1])
        quotes = {}
        for index, part in enumerate([report["overview"], *report["sections"]], start=-1):
            if not part or not part["answer"]:
                continue
            for number in dict.fromkeys(int(x) for x in re.findall(r"\[([0-9]+)\]",part["answer"])):
                entry = part["results"][number-1]
                quotes.setdefault(entry["source_pdf"],[]).append(dict(section=index,number=number,
                    page=entry["page"],text=entry["chunk_text"]))
        if not library.writer.acquire(blocking=False):
            abort(409, "Indexing is in progress. Check citations again when it finishes.")
        try:
            checks = library.check_citations(json.loads(row[0]), quotes)
        finally:
            library.writer.release()
        return jsonify(checked=time.time_ns()//1_000_000, citations=checks)

    @app.post("/api/reports/<key>/review")
    def review_answer(key):
        data = request.get_json()
        index, revision = data.get("section"), data.get("revision")
        verdict, note = data.get("verdict"), data.get("note", "")
        if type(index) is not int or not -1 <= index < 6 or type(revision) is not int or revision < 0:
            abort(400, "Invalid section or review version.")
        if verdict not in ("supported", "partial", "unsupported", "pending"):
            abort(400, "Choose a review decision.")
        if not isinstance(note, str) or len(note) > 2000 or (verdict == "pending" and note.strip()):
            abort(400, "Use up to 2,000 characters and clear the note when resetting a review.")
        with closing(sqlite3.connect(g.space.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT report FROM saved_reports WHERE id=?", (key,)).fetchone()
            if not row:
                abort(404, "This saved report no longer exists.")
            report = json.loads(row[0])
            sections = report["sections"]
            part = report["overview"] if index == -1 else sections[index] if index < len(sections) else None
            if not part or not part["answer"]:
                abort(400, "Only sections with answers can be reviewed.")
            prior = db.execute("SELECT revision FROM report_reviews WHERE report_id=? AND section=?",
                               (key, index)).fetchone()
            if revision != (prior[0] if prior else 0):
                abort(409, "This review changed elsewhere. Copy your note, then reopen the report.")
            updated = time.time_ns() // 1_000_000
            db.execute("""INSERT OR REPLACE INTO report_reviews
                          (report_id,section,verdict,note,revision,updated) VALUES (?,?,?,?,?,?)""",
                       (key, index, verdict, note.strip(), revision+1, updated))
        return jsonify(section=index, verdict=verdict, note=note.strip(), revision=revision+1, updated=updated)

    @app.post("/api/reports/<key>/feedback")
    def add_feedback(key):
        data = request.get_json()
        section, author = data.get("section"), data.get("author")
        note, verdict = data.get("note"), data.get("verdict")
        if (type(section) is not int or not -1 <= section < 6
                or not isinstance(author, str) or not 1 <= len(author.strip()) <= 80
                or not isinstance(note, str) or not 1 <= len(note.strip()) <= 2000
                or verdict not in ("supported", "partial", "unsupported")):
            abort(400, "Invalid feedback.")
        with closing(sqlite3.connect(g.space.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT created,report FROM saved_reports WHERE id=?", (key,)).fetchone()
            if not row:
                abort(404, "Report not found.")
            snapshot = json.loads(row[1])
            parts = [snapshot["overview"], *snapshot["sections"]]
            part = parts[section+1] if section+1 < len(parts) else None
            if (data.get("report") != key or data.get("created") != row[0] or not part
                    or not part["answer"] or data.get("answer") != part["answer"]):
                abort(409, "This feedback is for a different report or answer.")
            if db.execute("SELECT count(*) FROM peer_feedback WHERE report_id=?", (key,)).fetchone()[0] >= 100:
                abort(409, "This report already has 100 comments.")
            item = dict(id=secrets.token_hex(16), section=section, author=author.strip(),
                        verdict=verdict, note=note.strip(), added=time.time_ns()//1_000_000)
            cursor = db.execute("""INSERT OR IGNORE INTO peer_feedback
                (report_id,id,section,author,verdict,note,added)
                VALUES (:report,:id,:section,:author,:verdict,:note,:added)""", dict(item, report=key))
            if not cursor.rowcount:
                abort(409, "This feedback was already imported.")
        return jsonify(item), 201

    @app.delete("/api/reports/<key>/feedback/<item>")
    def delete_feedback(key, item):
        with closing(sqlite3.connect(g.space.path)) as db, db:
            if not db.execute("DELETE FROM peer_feedback WHERE report_id=? AND id=?", (key, item)).rowcount:
                abort(404, "Feedback no longer exists.")
        return jsonify(success=True)

    @app.delete("/api/reports/<key>")
    def delete_report(key):
        with closing(sqlite3.connect(g.space.path)) as db, db:
            db.execute("PRAGMA foreign_keys=ON")
            if not db.execute("DELETE FROM saved_reports WHERE id=?", (key,)).rowcount:
                abort(404, "This saved report no longer exists.")
        app.extensions["close_reviews"](g.account.id, key)
        return jsonify(success=True)
