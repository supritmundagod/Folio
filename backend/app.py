"""Local PDF search application. Run one server process per index directory."""
from collections import Counter, OrderedDict, deque
import csv
from datetime import datetime, timedelta
import io
import json
import os
import re
import secrets
from statistics import median
from threading import Lock
import time

from flask import Flask, Response, abort, g, jsonify, render_template, request, send_file, session, stream_with_context
from werkzeug.exceptions import HTTPException
from werkzeug.local import LocalProxy

from devices import register_devices
from billing import register_billing
from rooms import register_rooms

from spaces import Spaces
from workspace import register_workspace

from answers import generate
from accounts import Owner
from conversations import Conversations
from documents import register_documents
from reports import register_reports
from retrieval import Library, MODEL, COLLECTION, ROOT, ocr_directory


FOLLOW_UP = re.compile(
    r"\b(it|its|they|those|them|that|this|these)\b|"
    r"^(?:what about|how about|give (?:me )?an example|explain further|tell me more|why$)\b",
    re.I,
)


def chat_context(question, prior):
    """Retain the topic across short follow-ups, dropping it on topic changes."""
    if not FOLLOW_UP.search(question.rstrip("?.")):
        return None
    recent = []
    for prompt in prior:
        recent.append(prompt[:200])
        if not FOLLOW_UP.search(prompt.rstrip("?.")) or len(recent) == 3:
            break
    return " ".join(reversed(recent)) or None


def search_params(data):
    question = data.get("question", data.get("query", data.get("message")))
    if not isinstance(question, str) or not question.strip() or len(question) > 1000:
        abort(400, "Question is required and must be at most 1,000 characters")
    top_k = data.get("top_k", 5)
    threshold = data.get("similarity_threshold", 0.3)
    if type(top_k) is not int or not 1 <= top_k <= 20:
        abort(400, "top_k must be an integer from 1 to 20")
    if type(threshold) not in (float, int) or not 0 <= threshold <= 1:
        abort(400, "similarity_threshold must be between 0 and 1")
    if type(data.get("generate_answer", True)) is not bool:
        abort(400, "generate_answer must be a boolean")
    return question.strip(), top_k, threshold


def create_app(library=None, *, account_path=None):
    frontend = ROOT / "frontend"
    app = Flask(__name__, template_folder=str(frontend), static_folder=str(frontend / "static"))
    password = os.getenv("RAG_PASSWORD")
    host = os.getenv("FOLIO_HOST") or os.getenv("RENDER_EXTERNAL_HOSTNAME", "")
    if host and (not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.-]{0,251}[A-Za-z0-9]", host)
                 or ".." in host or not password or len(password) < 15 or os.getenv("RAG_HTTPS") != "1"):
        raise RuntimeError("Hosted Folio requires a hostname, RAG_HTTPS=1 and a 15+ character RAG_PASSWORD.")
    app.config.update(
        FOLIO_ORIGIN="https://" + host.lower() if host else None,
        SECRET_KEY=os.getenv("RAG_SECRET_KEY") or secrets.token_hex(32),
        SESSION_COOKIE_SAMESITE="Strict", SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_NAME="folio_session",
        SESSION_COOKIE_SECURE=os.getenv("RAG_HTTPS") == "1",
        MAX_CONTENT_LENGTH=51 * 1024**2, MAX_FORM_MEMORY_SIZE=128 * 1024, MAX_FORM_PARTS=8,
        TRUSTED_HOSTS=["localhost", "127.0.0.1", "[::1]"] + ([host.lower()] if host else []),
    )
    histories = OrderedDict()
    history_lock = Lock()
    owner = Owner(account_path or os.getenv("RAG_ACCOUNT_DB") or ROOT / "data" / "owner.sqlite3", password)
    spaces = Spaces(owner.path.parent / "members", library if library is not None else Library(),
                    os.getenv("RAG_CONVERSATIONS_DB") or owner.path.with_name("conversations.sqlite3"))
    app.extensions["spaces"] = spaces
    library = LocalProxy(lambda: g.space.library)
    register_documents(app, library)
    conversations = Conversations(app, library)
    register_workspace(app)
    register_devices(app)
    register_rooms(app, register_billing(app, owner.path))
    register_reports(app, library)

    def forget_history(sid):
        with history_lock:
            histories.pop(sid, None)

    owner.register(app, forget_history)

    @app.before_request
    def protect():
        if not password and request.remote_addr not in ("::1", "127.0.0.1"):
            abort(403, "Remote access requires RAG_PASSWORD")
        if request.endpoint in ("static", "ready", "provider_event"):
            return
        public = request.endpoint in ("setup_owner", "login_owner", "join_member")
        g.account = owner.current()
        if not public and not g.account:
            if request.endpoint == "index":
                return render_template("signin.html", setup=not owner.username, managed=owner.managed)
            # Keep Basic auth for existing API clients only, never issue a login session for it.
            auth = request.authorization
            if (not password or not request.path.startswith("/api/") or request.path.startswith("/api/auth/")
                    or not auth or auth.type != "basic" or auth.username != "admin"
                    or not secrets.compare_digest((auth.password or "").encode(), password.encode())):
                abort(401, "Sign in to access this library.")
            g.account = owner.primary
            if not session.get("basic"):
                session.clear()
                session["basic"] = True
                session["sid"] = secrets.token_hex(16)
        if not public:
            expected = request.headers.get("X-Folio-Account") or request.args.get("_account")
            if expected and expected != g.account.id:
                abort(401, "Your account changed. Reload Folio.")
        if request.method in ("POST", "DELETE"):
            origin = app.config["FOLIO_ORIGIN"] or request.host_url.rstrip("/")
            if request.headers.get("Sec-Fetch-Site") == "cross-site" or request.headers.get("Origin", origin) != origin:
                abort(403, "Cross-origin changes are disabled")
            if request.endpoint == "documents.upload":
                if request.headers.get("X-Requested-With") != "PDFSearch":
                    abort(403, "Missing upload request header")
            elif request.method == "POST":
                request.max_content_length = 8192 if request.path.startswith("/api/auth/") else 2 * 1024**2
                if not isinstance(request.get_json(), dict):
                    abort(400, "Expected a JSON object")
        # Avoid loading a member's model index just to check a session, plan or discussion.
        if (not public and not request.path.startswith(("/api/auth/", "/api/billing"))
                and request.endpoint not in ("list_rooms", "join_room", "read_room", "post_message", "end_room")):
            g.space = spaces.get(g.account)

    @app.after_request
    def headers(response):
        response.headers.update({
            "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN",
            "Referrer-Policy": "no-referrer",
            "Cross-Origin-Resource-Policy": "same-origin",
            "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
            "Cache-Control": ("private, no-cache" if request.endpoint == "static" and response.status_code in (200, 304)
                              else "private, no-store"),
            "Content-Security-Policy": (
                "default-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; "
                "style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; font-src 'self' data:; "
                "script-src 'self'; connect-src 'self'; img-src 'self' blob:; "
                "frame-src 'self'; object-src 'none'"),
        })
        if host:
            response.headers["Strict-Transport-Security"] = "max-age=31536000"
        return response

    @app.get("/readyz")
    def ready():
        return jsonify(ready=True)

    @app.errorhandler(HTTPException)
    def invalid(error):
        return jsonify(error=error.description), error.code

    @app.errorhandler(Exception)
    def unexpected(error):
        app.logger.exception("Request failed")
        return jsonify(error="Request failed. Check the server log."), 500

    def history():
        with history_lock:
            return list(histories.get(session["sid"], ()))

    def remember(row):
        with history_lock:
            sid = session["sid"]
            histories.setdefault(sid, deque(maxlen=250)).append(row)
            histories.move_to_end(sid)
            if len(histories) > 128:
                histories.popitem(last=False)

    @app.get("/")
    def index():
        build = frontend / "static" / "build"
        return render_template("index.html", username=g.account.username, managed=g.account.managed,
                               account_id=g.account.id, admin=g.account.admin,
                               workspace_ready=(build / "workspace.js").is_file(),
                               compare_ready=(build / "compare.js").is_file())

    @app.get("/api/health")
    def health():
        return jsonify(status="healthy", rag_system=True,
                       storage="persistent" if library.client else "memory")

    @app.get("/api/stats")
    def stats():
        docs = library.documents()
        return jsonify(total_documents=len(docs), total_chunks=sum(docs.values()),
                       model_name=MODEL, runtime=getattr(library.model,"backend","pytorch"),
                       ocr=bool(ocr_directory()),
                       collection_name=COLLECTION, query_count=len(history()),
                       storage="persistent" if library.client else "memory")

    @app.post("/api/chat")
    @app.post("/api/query")
    @app.post("/api/query/stream")
    def query():
        data = request.get_json()
        question, top_k, threshold = search_params(data)
        sources = data.get("sources", [])
        if not isinstance(sources, list) or len(sources) > 250:
            abort(400, "Choose up to 250 indexed documents.")
        if sources:
            indexed = library.documents()
            if not all(isinstance(name, str) and name in indexed for name in sources):
                abort(400, "Choose indexed documents that are still in your library.")
            sources = list(dict.fromkeys(sources))
        is_chat = request.path == "/api/chat"
        thread = data.get("session_id", "default") if is_chat else None
        if is_chat and (not isinstance(thread, str) or not re.fullmatch(r"[\w-]{1,80}", thread)):
            abort(400, "Invalid chat session ID")
        prior = (q["question"] for q in reversed(history())
                 if q["session_id"] == thread and q["sources"] == sources) if is_chat else ()
        persistent = is_chat and data.get("persist") is True
        if persistent:
            thread, digest, turns = conversations.start(data.get("conversation_id"), sources)
            prior = (turn["question"] for turn in reversed(turns))
        previous = chat_context(question, prior)
        start = time.perf_counter()
        search = question + " " + previous if previous else question
        epoch = library.revision
        related = []
        results = library.search(search, top_k, threshold, sources=sources, related=related)
        base = dict(success=True, results=results, count=len(results), related=related,
                    retrieval_time=round(time.perf_counter()-start, 3))
        want_answer = data.get("generate_answer", True)

        def finish():
            def score(prompt, sentences):
                return library.sentence_scores(prompt, sentences, epoch)
            answer, mode = (generate(question, results, previous, score)
                            if want_answer else (None, "disabled"))
            elapsed = round(time.perf_counter() - start, 3)
            reply = answer or ("No relevant passages found." if not results else "")
            if persistent:
                conversations.append(thread, sources[0], digest, turns, dict(
                    question=question, answer=answer, answer_mode=mode, results=results))
            remember(dict(id=secrets.token_hex(12), question=question, result_count=len(results),
                          timestamp=datetime.now().isoformat(), query_time=elapsed,
                          retrieval_time=base["retrieval_time"], answer_mode=mode,
                          sources=sources, top_k=top_k, similarity_threshold=threshold,
                          generate_answer=want_answer, session_id=thread, response=reply if is_chat else None))
            return dict(answer=answer, answer_mode=mode, query_time=elapsed, session_id=thread, response=reply)

        if request.path != "/api/query/stream":
            return jsonify(**base, **finish())

        def events():
            yield json.dumps(dict(event="passages", **base)) + "\n"
            try:
                yield json.dumps(dict(event="complete", **finish())) + "\n"
            except Exception:
                app.logger.exception("Could not prepare answer")
                yield json.dumps(dict(event="error", error="Answer unavailable. The passages are still available.")) + "\n"
        return Response(stream_with_context(events()), mimetype="application/x-ndjson",
                        headers={"X-Accel-Buffering": "no"})

    @app.get("/api/chat/<thread>")
    def chat_history(thread):
        messages = []
        for row in history():
            if row["session_id"] == thread:
                messages.extend([dict(role="user", content=row["question"]),
                                 dict(role="assistant", content=row["response"])])
        return jsonify(success=True, messages=messages)

    @app.get("/api/query_history")
    def get_history():
        rows = history()
        limit = max(1, min(250, request.args.get("limit", 50, type=int)))
        return jsonify(success=True, queries=rows[-limit:], total=len(rows))

    @app.delete("/api/query_history")
    @app.delete("/api/query_history/<entry_id>")
    def clear(entry_id=None):
        with history_lock:
            rows = histories.get(session["sid"], deque())
            if entry_id:
                item = next((row for row in rows if row["id"] == entry_id), None)
                if not item:
                    abort(404, "Query not found")
                rows.remove(item)
            else:
                rows.clear()
            return jsonify(success=True, total=len(rows))

    @app.get("/api/analytics")
    def analytics():
        rows = history()
        now = datetime.now().replace(minute=0, second=0, microsecond=0)
        bins = Counter(datetime.fromisoformat(r["timestamp"]).replace(
            minute=0, second=0, microsecond=0) for r in rows)
        timeline = [dict(hour=t.strftime("%H:00"), count=bins[t])
                    for t in (now - timedelta(hours=i) for i in reversed(range(24)))]
        top = sorted(rows, key=lambda r: -r["result_count"])[:10]
        timed = [r for r in rows if r["answer_mode"] in ("extractive", "ollama")]
        performance = dict(
            retrieval_ms=round(1000 * median(r["retrieval_time"] for r in rows)) if rows else None,
            answer_ms=round(1000 * median(r["query_time"] for r in timed)) if timed else None,
            insufficient=sum(r["answer_mode"] in ("none", "insufficient") for r in rows))
        return jsonify(success=True, total_queries=len(rows), query_timeline=timeline,
                       performance=performance,
                       average_results=round(sum(r["result_count"] for r in rows) / max(1, len(rows)), 2),
                       top_queries=[dict(query=r["question"], result_count=r["result_count"],
                                         timestamp=r["timestamp"]) for r in top])

    @app.get("/api/suggestions")
    def suggestions():
        counts = Counter(q["question"] for q in history())
        return jsonify(success=True, suggestions=[q for q, _ in counts.most_common(5)] or [
            "What is supervised learning?", "How does k-means clustering work?",
            "Explain neural networks", "What is online gradient descent?"])

    @app.post("/api/export")
    def export():
        data = request.get_json()
        fmt = data.get("format", "json")
        rows = data.get("results")
        if (not isinstance(rows, list) or not 1 <= len(rows) <= 20 or
                not all(isinstance(row, dict) for row in rows)):
            abort(400, "Provide 1 to 20 search results")
        if fmt == "csv":
            def cell(value):
                value = str(value)
                return "'" + value if value.lstrip().startswith(("=", "+", "-", "@")) else value

            buf = io.StringIO(newline="")
            writer = csv.writer(buf)
            writer.writerow(["Query", "Source PDF", "Page", "Similarity", "Passage"])
            for row in rows:
                writer.writerow([cell(data.get("query", ""))] + [
                    cell(row.get(k, "")) for k in ("source_pdf", "page", "similarity_score", "chunk_text")])
            output = buf.getvalue()
        elif fmt == "json":
            output = json.dumps(dict(query=data.get("query", ""), results=rows,
                                     result_count=len(rows)), ensure_ascii=False, indent=2)
        else:
            abort(400, "Use csv or json")
        return send_file(io.BytesIO(output.encode()), download_name=f"results.{fmt}", as_attachment=True)

    return app


if __name__ == "__main__":
    create_app().run(host="127.0.0.1", port=5000, debug=False)
