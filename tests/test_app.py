"""Integration tests use real PDFs, an isolated index and a deterministic encoder."""
from contextlib import closing
import sqlite3
import io
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import fitz
import numpy as np
import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from answers import generate
from app import create_app
from retrieval import Cancelled, Library, MemoryIndex, chunks, ocr_directory, rerank_passages, terms


class Tokenizer:
    def num_special_tokens_to_add(self, pair):
        return 2

    def __call__(self, text, **kwargs):
        spans = [m.span() for m in re.finditer(r"\S+", text)]
        return {"input_ids": [0] * (len(spans) + 2), "offset_mapping": spans}


class Encoder:
    tokenizer = Tokenizer()
    max_seq_length = 64

    def encode(self, texts, **kwargs):
        return np.array([[1., 0.] if "clustering" in text.lower() else [0., 1.]
                         for text in texts], dtype=np.float32)


def sample_pdf(text="Clustering is a way to group similar data points together."):
    with fitz.open() as pdf:
        pdf.new_page()
        pdf.new_page().insert_text((40, 40), text)
        return pdf.tobytes()


class LibraryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        env = patch.dict(os.environ, OLLAMA_MODEL="", RAG_PASSWORD="", RAG_CONVERSATIONS_DB="",
                         FOLIO_HOST="", RENDER_EXTERNAL_HOSTNAME="", FOLIO_BILLING="off", RAG_HTTPS="")
        env.start()
        self.addCleanup(env.stop)
        self.library = Library(self.folder, model=Encoder(), collection=MemoryIndex())
        self.addCleanup(self.library.close)
        self.db = self.folder / "owner.sqlite3"
        self.credentials = {"username":"Reader", "password":"fixture-only long passphrase"}
        self.app = create_app(self.library, account_path=self.db)
        self.addCleanup(self.app.extensions["spaces"].close_members)
        self.c = self.app.test_client()
        self.assertEqual(self.c.post("/api/auth/setup", json=self.credentials).status_code, 200)

    def upload(self, content=None):
        return self.c.post("/api/upload", headers={"X-Requested-With": "PDFSearch"},
                           data={"file": (io.BytesIO(content or sample_pdf()), "demo.pdf")})

    def test_index_and_static_assets(self):
        for url in ("/", "/static/app.js", "/static/styles.css", "/static/theme.js"):
            with self.c.get(url) as response:
                self.assertEqual(response.status_code, 200)

    def test_chunk_coverage_and_limit(self):
        words = [f"term{i}" for i in range(400)]
        parts = list(chunks(" ".join(words), Encoder()))
        self.assertEqual(set(words), set(" ".join(parts).split()))
        self.assertTrue(all(len(p.split()) + 2 <= 64 for p in parts))
        self.assertEqual(parts[0].split()[-40:], parts[1].split()[:40])

    def test_upload_query_and_citation(self):
        self.assertEqual(self.upload().status_code, 201)
        result = self.c.post("/api/query", json={"query": "What is clustering?"}).json
        self.assertEqual(result["answer_mode"], "extractive")
        self.assertIn("[1]", result["answer"])
        self.assertEqual(result["results"][0]["page"], 2)
        self.assertEqual(self.c.post("/api/query", json={"question": "regression"}).json["count"], 0)
        times = self.c.get("/api/analytics").json["performance"]
        self.assertEqual(times["insufficient"], 1)
        self.assertGreaterEqual(times["retrieval_ms"], 0)
        self.assertGreaterEqual(times["answer_ms"], 0)
        with self.c.get("/api/pdf/demo.pdf") as pdf:
            self.assertEqual(pdf.mimetype, "application/pdf")

    def test_no_overwrite_or_invalid_files(self):
        self.assertEqual(self.upload(b"invalid").status_code, 400)
        self.assertEqual(self.upload(b"%PDF-1.4\ntruncated").status_code, 400)
        self.assertFalse((self.folder / "demo.pdf").exists())
        self.upload()
        self.assertEqual(self.upload(b"invalid").status_code, 409)
        self.assertEqual(self.c.get("/api/stats").json["total_chunks"], 1)

    def mixed_pdf(self):
        with fitz.open(stream=sample_pdf("Original searchable page."), filetype="pdf") as pdf:
            page = pdf.new_page()
            page.insert_text((40, 72), "Clustering groups similar data points.", fontsize=20)
            image = page.get_pixmap(dpi=160).tobytes()
            pdf.delete_page(2)
            page = pdf.new_page()
            page.insert_image(page.rect, stream=image)
            return pdf.tobytes(deflate=True)

    def test_only_image_pages_use_ocr(self):
        with patch("retrieval.ocr_directory", return_value=self.folder), \
                patch("retrieval.scan_text", return_value="Clustering groups similar data points.") as scan:
            self.assertEqual(self.upload(self.mixed_pdf()).status_code, 201)
            scan.assert_called_once()
        self.assertEqual(self.c.get("/api/scans/demo.pdf").json["pages"],
                         {"3": "Clustering groups similar data points."})
        self.assertEqual(self.library.search("clustering")[0]["page"], 3)
        self.assertEqual(self.library.search("original")[0]["page"], 2)

    @unittest.skipUnless(ocr_directory(), "English OCR language data not installed")
    def test_english_scan_recognition(self):
        self.assertEqual(self.upload(self.mixed_pdf()).status_code, 201)
        self.assertIn("Clustering groups", self.library.scanned_pages("demo.pdf")[3])

    def test_passages_stream_before_answer_and_history_records_once(self):
        self.upload()
        with patch("app.generate",return_value=("Sentence. [1]", "extractive")) as generate:
            with self.c.post("/api/query/stream",json={"question":"clustering"},buffered=False) as r:
                self.assertEqual(r.mimetype,"application/x-ndjson")
                events = iter(r.response)
                first = json.loads(next(events))
                self.assertEqual(first["event"],"passages")
                self.assertEqual(first["results"][0]["page"],2)
                generate.assert_not_called()
                self.assertEqual(json.loads(next(events))["answer"],"Sentence. [1]")
                self.assertFalse(list(events))
            generate.assert_called_once()
        self.assertEqual(self.c.get("/api/query_history").json["total"],1)

    def test_weak_matches_keep_passages_but_skip_generation(self):
        rows=[dict(chunk_text="Unrelated paragraph",similarity_score=.34)]
        self.assertEqual(generate("Opening hours?",rows),(None,"insufficient"))

    def test_cache_reuse_invalidation_and_stale_request(self):
        lib=self.library
        sentences=["clustering","example","clustering"]
        with patch.object(lib, "_encode", wraps=lib._encode) as encode:
            before=lib.sentence_scores("one",sentences)
            self.assertEqual(len(encode.call_args.args[0]),3)
            after=lib.sentence_scores("two",sentences)
            np.testing.assert_allclose(before,after)
            self.assertEqual(encode.call_args.args[0],["two"])
        epoch=lib.revision
        self.upload()
        lib.sentence_scores("one",sentences,epoch)
        self.assertFalse(lib._sentences)
        lib.sentence_scores("one",sentences)
        self.assertTrue(lib._sentences)
        lib.forget("demo.pdf")
        self.assertFalse(lib._sentences)

    def test_retrieval_cache_is_scoped_bounded_and_invalidated(self):
        self.upload()
        second = self.folder / "second.pdf"
        second.write_bytes(sample_pdf("Clustering is useful for predicting customer groups."))
        self.library.ingest(second)
        lib = self.library
        q = "What is clustering?"
        with patch.object(lib.collection, "query", wraps=lib.collection.query) as find:
            first = lib.search(q, sources=["demo.pdf"])
            count = find.call_count
            first[0]["chunk_text"] = "changed by caller"
            again = lib.search(q, sources=["demo.pdf"])
            self.assertIn("group similar",again[0]["chunk_text"])
            self.assertEqual(find.call_count, count)
            self.assertEqual(lib.search(q,sources=[second.name])[0]["source_pdf"], second.name)
            self.assertEqual(len(lib.search(q)), 2)
            self.assertEqual(len(lib.search(q,top_k=1)), 1)
            self.assertEqual(lib.search("regression", threshold=.1), [])
            self.assertTrue(lib.search("regression", threshold=0))
            for i in range(130):
                lib.search(f"clustering question {i}")
            self.assertLessEqual(len(lib._searches),64)
            self.assertLessEqual(len(lib._questions),128)
        lib.forget("demo.pdf")
        self.assertFalse(lib._searches)
        self.assertFalse(lib._questions)
        self.assertFalse(lib.search(q,sources=["demo.pdf"]))

    def test_report_reuses_vector_and_ignores_stale_search_results(self):
        self.upload()
        lib = self.library
        q = "clustering"
        with patch.object(lib,"_encode",wraps=lib._encode) as encode:
            lib.search(q)
            lib.search(q,sources=["demo.pdf"])
            lib.sentence_scores(q,["related passage"])
            self.assertEqual(sum(call.args[0]==[q] for call in encode.call_args_list),1)
        lib._invalidate()
        def invalidate_during_search(*args):
            lib._invalidate()
            return np.array([[1.,0.]])
        with patch.object(lib,"_question",side_effect=invalidate_during_search):
            lib.search(q)
        self.assertFalse(lib._searches)

    def test_reranker_rewards_definition_phrase_and_local_context(self):
        def pick(query, *examples):
            rows=[dict(chunk_text=text,similarity_score=.5) for text in examples]
            result=rerank_passages(rows,query,terms(query),lambda row:row["similarity_score"])
            self.assertTrue(all(row["similarity_score"]==.5 for row in result))
            return result[0]["chunk_text"]
        definition="Clustering is a way to group similar observations."
        self.assertEqual(pick("What is clustering?", "We explore clustering and its history.", definition),definition)
        phrase="Applications of partial matching in archives."
        self.assertEqual(pick('Explain "partial matching"', "Matching these partial rows can be difficult.",phrase),phrase)
        close="Density estimates can guide clustering choices."
        self.assertEqual(pick("density clustering","Density estimates may be unreliable. We provide several clustering examples.", close),close)

    def test_unsupported_dates_and_weak_topic_overlap(self):
        rows = [dict(chunk_text="The tournament was held in 1997.", similarity_score=.82)]
        self.assertEqual(generate("Who won the 2026 tournament?", rows), (None, "insufficient"))
        self.assertEqual(generate("Where was the 1997 tournament?", rows)[1], "extractive")
        rows = [dict(chunk_text="Machine learning is a branch of AI.", similarity_score=.41)]
        self.assertEqual(generate("Where is the machine learning lab access code?", rows),
                         (None, "insufficient"))
        self.assertEqual(generate("What is machine learning?", rows)[1], "extractive")

    def test_trash_restore_no_overwrite(self):
        self.upload()
        self.c.post("/api/pdf/remove",json={"filename":"demo.pdf"})
        archived=self.c.get("/api/pdf/trash").json["files"][0]
        self.assertEqual(self.c.post("/api/pdf/restore",json={"id":"../foo"}).status_code,404)
        self.assertEqual(self.c.post("/api/pdf/restore",json=archived).status_code,200)
        self.assertTrue(self.library.search("clustering"))
        self.assertEqual(self.c.get("/api/pdf/trash").json["files"],[])
        self.c.post("/api/pdf/remove",json={"filename":"demo.pdf"})
        archived=self.c.get("/api/pdf/trash").json["files"][0]
        self.upload(sample_pdf("Newer document."))
        self.assertEqual(self.c.post("/api/pdf/restore",json=archived).status_code,409)
        self.assertFalse(self.library.search("clustering"))

    def test_preview_returns_physical_page(self):
        self.upload()
        with self.c.get("/api/preview/2/demo.pdf") as image:
            self.assertEqual(image.mimetype, "image/png")
            self.assertEqual(image.headers["X-Page-Count"], "2")
            self.assertTrue(image.data.startswith(b"\x89PNG"))
        self.assertEqual(self.c.get("/api/preview/3/demo.pdf").status_code, 404)
        self.assertEqual(self.c.get("/api/preview/1/unknown.pdf").status_code, 404)

    def test_source_scope_and_history(self):
        self.upload()
        other = self.folder / "second.pdf"
        other.write_bytes(sample_pdf("Another text about clustering and regression."))
        self.library.ingest(other)
        for sources in [["demo.pdf"], [other.name], [other.name, "demo.pdf"]]:
            payload = {"question": "clustering", "sources": sources}
            data = self.c.post("/api/query", json=payload).json
            self.assertEqual({r["source_pdf"] for r in data["results"]}, set(sources))
            self.assertEqual(self.c.get("/api/query_history").json["queries"][-1]["sources"], sources)
        for invalid in [["missing.pdf"], "demo.pdf", [None]]:
            self.assertEqual(self.c.post("/api/query", json={"question":"a", "sources":invalid}).status_code, 400)

    def test_bm25_finds_a_passage_outside_nearest_neighbors(self):
        # The synthetic encoder ties all these passages. Force an unrelated dense shortlist.
        self.upload(sample_pdf("Clustering example showing the term azimuth."))
        other = self.folder / "other.pdf"
        other.write_bytes(sample_pdf())
        self.library.ingest(other)
        dense = self.library.collection.query(np.array([[1., 0.]]), 1, [],
                                              where={"source_pdf": {"$in": [other.name]}})
        with patch.object(self.library.collection, "query", return_value=dense):
            rows = self.library.search("azimuth clustering")
            self.assertEqual(rows[0]["source_pdf"], "demo.pdf")
        self.library.forget("demo.pdf")
        self.assertEqual(self.library.lexical.find({"azimuth"}, None), {})

    def test_upload_requires_same_origin_header(self):
        reply = self.c.post("/api/upload", data={"file": (io.BytesIO(sample_pdf()), "x.pdf")})
        self.assertEqual(reply.status_code, 403)
        self.assertFalse(self.library.documents())

    def test_reconcile_stale_documents(self):
        self.upload()
        (self.folder / "demo.pdf").rename(self.folder / "other.pdf")
        self.library.reconcile()
        self.assertEqual(self.library.documents(), {})
        self.assertFalse(self.library.search("clustering"))

    def test_unavailable_generator_is_not_needed_for_search_only(self):
        self.upload()
        with patch("app.generate", side_effect=AssertionError("Unexpected generation")):
            response = self.c.post("/api/query", json={"question": "clustering", "generate_answer": False})
        self.assertEqual(response.json["answer_mode"], "disabled")
        self.assertIsNone(response.json["answer"])
        self.assertEqual(response.json["count"], 1)

    def test_skip_change_and_cancel(self):
        self.upload()
        path = self.folder / "demo.pdf"
        self.assertEqual(self.library.ingest(path), "skipped")
        path.write_bytes(sample_pdf("Regression models predict a continuous value."))
        cancel = threading.Event()
        cancel.set()
        with self.assertRaises(Cancelled):
            self.library.ingest(path, cancel)
        self.assertEqual(len(self.library.search("clustering")), 1)
        self.assertEqual(self.library.ingest(path), "indexed")
        self.assertFalse(self.library.search("clustering"))
        self.assertEqual(len(self.library.search("regression")), 1)

    def test_failure_preserves_previous_version(self):
        self.upload()
        path = self.folder / "demo.pdf"
        path.write_bytes(sample_pdf("Replacement passage"))
        with patch.object(self.library.collection, "upsert", side_effect=RuntimeError("DB error")):
            with self.assertRaises(RuntimeError):
                self.library.ingest(path)
        self.assertEqual(len(self.library.search("clustering")), 1)

    def test_recoverable_remove(self):
        self.upload()
        self.assertEqual(self.c.post("/api/pdf/remove_all", json={}).status_code, 400)
        self.assertEqual(self.c.post("/api/pdf/remove", json={"filename": "demo.pdf"}).status_code, 200)
        self.assertFalse(self.library.documents())
        self.assertEqual(len(list((self.folder / ".trash").glob("*.pdf"))), 1)

    def test_background_index_and_conflict(self):
        self.upload()
        with self.library.writer:
            self.assertEqual(self.c.post("/api/process_pdfs", json={}).status_code, 409)
        self.assertEqual(self.c.post("/api/process_pdfs", json={}).status_code, 202)
        for _ in range(100):
            state = self.c.get("/api/process_pdfs/status").json
            if state["done"]:
                break
            time.sleep(0.01)
        self.assertEqual(state["skipped"], 1)
        self.assertFalse(state["running"])

    def test_bad_input(self):
        for data in ([], {}, {"question": " "}, {"question": "a", "top_k": -1},
                     {"question": "a", "similarity_threshold": 2}, {"question": "b", "top_k": True}):
            self.assertEqual(self.c.post("/api/query", json=data).status_code, 400)

    def report_payload(self):
        self.upload()
        response = self.c.post("/api/query", json={"question": "What is clustering?"}).json
        return dict(question="What is clustering?", sections=[dict(
            file="demo.pdf", digest=self.library.digests["demo.pdf"], answer=response["answer"],
            answer_mode=response["answer_mode"], ids=[response["results"][0]["document_id"]])])

    def test_report_survives_restart_and_source_loss(self):
        request = self.report_payload()
        request["sections"][0]["results"] = [{"page": 99, "chunk_text": "Incorrect quote"}]
        created = self.c.post("/api/reports", json=request)
        self.assertEqual(created.status_code, 201)
        url = "/api/reports/" + created.json["id"]
        self.c.delete("/api/query_history")
        client = create_app(self.library, account_path=self.db).test_client()
        for response in [client.get("/api/reports"), client.get(url), client.delete(url),
                         client.post("/api/reports", json=request)]:
            self.assertEqual(response.status_code, 401)
        client.post("/api/auth/login", json=self.credentials)
        summary, = client.get("/api/reports").json["reports"]
        self.assertEqual(summary["sources"], ["demo.pdf"])
        self.assertNotIn("sections", summary)
        self.library.forget("demo.pdf")
        saved = client.get(url).json
        self.assertEqual(saved["versions"]["demo.pdf"], request["sections"][0]["digest"])
        row, = saved["sections"][0]["results"]
        self.assertEqual(row["page"], 2)
        self.assertIn("Clustering is", row["chunk_text"])
        self.assertEqual(client.delete(url).status_code, 200)
        self.assertEqual(client.get(url).status_code, 404)
        self.assertEqual(client.get("/api/reports").json["reports"], [])

    def test_report_rejects_wrong_source_or_invalid_reference(self):
        request = self.report_payload()
        part = request["sections"][0]
        for changes in [dict(ids=[]), dict(ids=[None]), dict(ids=part["ids"]*2),
                        dict(answer="Impossible. [2]"), dict(answer_mode="unknown")]:
            response = self.c.post("/api/reports", json=dict(request, sections=[dict(part, **changes)]))
            self.assertEqual(response.status_code, 400)
        path = self.folder / "other.pdf"
        path.write_bytes(sample_pdf("A different source about clustering."))
        self.library.ingest(path)
        wrong = dict(part, file=path.name, digest=self.library.digests[path.name])
        self.assertEqual(self.c.post("/api/reports", json=dict(request, sections=[wrong])).status_code, 400)
        self.assertEqual(self.c.post("/api/reports", json=dict(request, sections=[part, part])).status_code, 400)
        for changes in [dict(digest="stale"), dict(ids=["0" * 32 + "-1"])]:
            stale = dict(request, sections=[dict(part, **changes)])
            self.assertEqual(self.c.post("/api/reports", json=stale).status_code, 409)
        self.assertEqual(self.c.get("/api/reports").json["reports"], [])

    def test_rerun_compares_only_matching_questions_and_keeps_reviews_separate(self):
        data = self.report_payload()
        first = self.c.post("/api/reports", json=data).json
        self.assertIsNone(first["previous_id"])
        self.c.post("/api/reports/" + first["id"] + "/review",
                    json=dict(section=0, revision=0, verdict="supported"))
        self.c.post("/api/reports", json=dict(data, question="Something else?"))
        second = self.c.post("/api/reports", json=data).json
        self.assertEqual(second["previous_id"], first["id"])
        saved = "/api/reports/" + second["id"]
        self.assertEqual(self.c.get(saved).json["reviews"], {})
        self.assertEqual(self.c.get(saved).json["previous_id"], first["id"])
        self.c.delete("/api/reports/" + first["id"])
        self.assertIsNone(self.c.get(saved).json["previous_id"])

    def test_citation_audit_tracks_revisions_without_mutating_snapshots(self):
        key = self.c.post("/api/reports", json=self.report_payload()).json["id"]
        url = "/api/reports/" + key
        saved = self.c.get(url).json
        def audit():
            result = self.c.get(url + "/audit")
            self.assertEqual(result.status_code, 200)
            return result.json["citations"][0]
        self.assertEqual(audit()["status"], "current")
        with self.library.writer:
            self.assertEqual(self.c.get(url+"/audit").status_code,409)
        path = self.folder / "demo.pdf"
        with fitz.open(stream=path.read_bytes(),filetype="pdf") as doc:
            doc.new_page(pno=0)
            path.write_bytes(doc.tobytes())
        self.assertEqual(audit()["status"], "outdated")
        self.library.ingest(path)
        moved = audit()
        self.assertEqual((moved["status"],moved["page"],moved["pages"]), ("moved",2,[3]))
        path.write_bytes(sample_pdf("A different passage."))
        self.library.ingest(path)
        self.assertEqual(audit()["status"], "unmatched")
        self.c.post("/api/pdf/remove",json={"filename":"demo.pdf"})
        self.assertEqual(audit()["status"], "missing")
        self.assertEqual(self.c.get(url).json, saved)

    def test_review_checks_scope_conflicts_and_removal(self):
        payload = self.report_payload()
        part = payload["sections"][0]
        payload["overview"] = {k: part[k] for k in ("ids", "answer", "answer_mode")}
        key = self.c.post("/api/reports", json=payload).json["id"]
        url = "/api/reports/" + key
        endpoint = url + "/review"
        rating = dict(section=0, verdict="partial", revision=0, note="Check the conditions.")
        self.assertEqual(self.app.test_client().post(endpoint, json=rating).status_code, 401)
        for bad in [dict(section=1), dict(section=False), dict(section=-2), dict(note="a"*2001),
                    dict(revision=True), dict(verdict="made up"), dict(verdict="pending")]:
            self.assertEqual(self.c.post(endpoint, json=dict(rating, **bad)).status_code, 400)
        self.assertEqual(self.c.post(endpoint, json=rating).json["revision"], 1)
        self.assertEqual(self.c.post(endpoint, json=rating).status_code, 409)
        self.assertEqual(self.c.post(endpoint, json=dict(rating, section=-1, verdict="supported")).status_code, 200)
        summary, = self.c.get("/api/reports").json["reports"]
        self.assertEqual((summary["answers"], summary["reviewed"], summary["partial"], summary["supported"]),
                         (2, 2, 1, 1))
        self.assertNotIn("note", summary)
        reset = dict(rating, revision=1, verdict="pending", note="")
        self.assertEqual(self.c.post(endpoint, json=reset).json["revision"], 2)
        self.assertEqual(self.c.post(endpoint, json=rating).status_code, 409)
        self.assertEqual(self.c.get("/api/reports").json["reports"][0]["reviewed"], 1)
        self.assertEqual(self.c.get(url).json["sections"][0]["answer"], part["answer"])
        self.c.delete(url)
        self.assertEqual(self.c.post(endpoint, json=rating).status_code, 404)
        with closing(sqlite3.connect(self.folder/"conversations.sqlite3")) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM report_reviews").fetchone()[0], 0)

    def test_existing_archive_upgrade(self):
        old = self.folder/"legacy.sqlite3"
        part = self.report_payload()["sections"][0]
        report = dict(sections=[part, dict(answer=None)], overview=None)
        with closing(sqlite3.connect(old)) as db, db:
            db.execute("CREATE TABLE saved_reports (id TEXT PRIMARY KEY, question TEXT, created INTEGER, versions TEXT, report TEXT)")
            db.execute("INSERT INTO saved_reports VALUES ('old','Example',1,'{}',?)", (json.dumps(report),))
        with patch.dict(os.environ, RAG_CONVERSATIONS_DB=str(old)):
            client = create_app(self.library, account_path=self.db).test_client()
        client.post("/api/auth/login", json=self.credentials)
        summary, = client.get("/api/reports").json["reports"]
        self.assertEqual((summary["answers"], summary["reviewed"]), (1, 0))
        invalid = dict(section=1, revision=0, verdict="supported")
        self.assertEqual(client.post("/api/reports/old/review", json=invalid).status_code, 400)

    def test_device_revisions_restore_and_isolation(self):
        path = "/api/workspace/devices"
        self.assertEqual(self.app.test_client().get(path).status_code, 401)
        self.assertEqual(self.app.test_client().post(path, json={}).status_code, 401)
        initial = self.c.get(path).json
        member, _, _ = self.member()
        rows = [["theme", "dark"], ["folio.note.v1.x", json.dumps(dict(id="x", note="private device text"))]]
        first = self.c.post(path, json=dict(initial, items=rows))
        self.assertEqual(first.status_code, 200)
        self.assertEqual(self.c.post(path, json=initial).status_code, 409)
        self.assertEqual(self.c.get(path).json["items"], rows)
        self.assertEqual(member.get(path).json, initial)
        self.assertEqual(member.post(path, json=dict(first.json, items=[])).status_code, 409)
        for invalid in [[["theme", "blue"]], [["folio.devices.v1", "{}"]], [rows[0], rows[0]],
                        [["folio.note.v1.b", rows[1][1]]], [["session", "bad"]], [1]]:
            self.assertEqual(self.c.post(path, json=dict(first.json, items=invalid)).status_code, 400)
        with self.c.get("/api/workspace/backup") as backup:
            self.assertNotIn(b"private device text", backup.data)
        cleared = self.c.post(path, json=dict(first.json, clear=True)).json
        self.assertNotEqual(first.json["generation"], cleared["generation"])
        self.assertEqual(self.c.get(path).json["items"], [])
        self.assertEqual(self.c.post(path, json=dict(first.json, items=rows)).status_code, 409)

    def test_import_peer_feedback_is_private_and_bound_to_answer(self):
        request = self.report_payload()
        report = self.c.post("/api/reports", json=request).json
        path = "/api/reports/" + report["id"]
        item = dict(report=report["id"], created=report["created"], section=0, author="Sam",
                    answer=request["sections"][0]["answer"], verdict="partial", note="Check definition")
        for changes in [dict(note=""),dict(verdict="unknown"),dict(section=True),dict(author=" ")]:
            self.assertEqual(self.c.post(path+"/feedback", json=dict(item, **changes)).status_code, 400)
        for changes in [dict(report="wrong"),dict(created=1),dict(section=1),dict(answer="another [1]")]:
            self.assertEqual(self.c.post(path+"/feedback", json=dict(item, **changes)).status_code, 409)
        member, _, _ = self.member()
        self.assertEqual(member.post(path+"/feedback", json=item).status_code, 404)
        saved = self.c.post(path+"/feedback", json=item)
        self.assertEqual(saved.status_code, 201)
        self.assertEqual(self.c.post(path+"/feedback", json=item).status_code, 409)
        self.assertEqual(self.c.get(path).json["feedback"], [saved.json])
        self.assertEqual(self.c.get(path).json["reviews"], {})
        target = path+"/feedback/"+saved.json["id"]
        self.assertEqual(member.delete(target).status_code, 404)
        with self.c.get("/api/workspace/backup") as backup:
            self.assertIn(b"Check definition", backup.data)
        self.assertEqual(self.c.delete(target).status_code, 200)
        self.assertEqual(self.c.get(path).json["feedback"], [])
        self.c.post(path+"/feedback", json=item)
        self.c.delete(path)
        with closing(sqlite3.connect(self.folder/"conversations.sqlite3")) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM peer_feedback").fetchone()[0], 0)

    def test_research_backup_restores_only_owner_workspace(self):
        url = "/api/workspace/backup"
        self.assertEqual(self.app.test_client().get(url).status_code, 401)
        key = self.c.post("/api/reports", json=self.report_payload()).json["id"]
        report = "/api/reports/" + key
        self.c.post(report + "/review", json=dict(section=0, revision=0, verdict="unsupported", note="Check again"))
        chat = dict(persist=True, sources=["demo.pdf"], question="What is clustering?")
        thread = self.c.post("/api/chat", json=chat).json["session_id"]
        with closing(sqlite3.connect(self.folder/"conversations.sqlite3")) as db, db:
            db.execute("CREATE TABLE unrelated (secret TEXT)")
            db.execute("INSERT INTO unrelated VALUES ('unrelated private value')")
        target = self.folder/"restored.sqlite3"
        with self.c.get(url) as backup:
            self.assertEqual(backup.status_code, 200)
            self.assertIn("attachment", backup.headers["Content-Disposition"])
            self.assertNotIn(b"unrelated private value", backup.data)
            target.write_bytes(backup.data)
        self.c.delete(report)
        with patch.dict(os.environ, RAG_CONVERSATIONS_DB=str(target)):
            restored = create_app(self.library, account_path=self.db).test_client()
        restored.post("/api/auth/login", json=self.credentials)
        saved = restored.get(report).json
        self.assertEqual(saved["reviews"]["0"]["note"], "Check again")
        self.assertIn("Clustering", saved["sections"][0]["results"][0]["chunk_text"])
        self.assertEqual(restored.get("/api/conversations/"+thread).json["turns"][0]["question"], chat["question"])
        self.assertEqual(self.c.get(report).status_code, 404)

    def test_saved_conversation_survives_restart_and_keeps_context(self):
        self.upload()
        chat = dict(persist=True, sources=["demo.pdf"], question="What is clustering?")
        first = self.c.post("/api/chat", json=chat).json
        key = first["session_id"]
        url = "/api/conversations/" + key
        self.c.delete("/api/query_history")
        other = create_app(self.library, account_path=self.db).test_client()
        self.assertEqual(other.get(url).status_code, 401)
        self.assertEqual(other.get("/api/conversations").status_code, 401)
        self.assertEqual(other.delete(url).status_code, 401)
        self.assertEqual(other.post("/api/auth/login", json=self.credentials).status_code, 200)
        saved = other.get(url).json["turns"][0]
        self.assertEqual(saved["answer"], first["answer"])
        self.assertEqual(saved["results"], first["results"])
        for question in ("How does it work?", "Give me an example"):
            result = other.post("/api/chat", json=dict(chat, conversation_id=key, question=question))
            self.assertEqual(result.json["count"], 1)
        new_topic = other.post("/api/chat", json=dict(chat, conversation_id=key, question="Explain regression"))
        self.assertEqual(new_topic.json["count"], 0)
        summary, = other.get("/api/conversations?source=demo.pdf").json["conversations"]
        self.assertEqual(summary["count"], 4)
        self.assertTrue(summary["available"])
        self.assertEqual(other.delete(url).status_code, 200)
        self.assertEqual(other.get(url).status_code, 404)
        self.assertEqual(other.post("/api/chat", json=dict(chat, conversation_id=key)).status_code, 404)

    def test_concurrent_saved_answer_does_not_overwrite_newer_turn(self):
        self.upload()
        chat = dict(persist=True, sources=["demo.pdf"], question="What is clustering?")
        key = self.c.post("/api/chat", json=chat).json["session_id"]
        chat["conversation_id"] = key
        second = self.app.test_client()
        second.post("/api/auth/login", json=self.credentials)

        def other_tab(*args):
            result = second.post("/api/chat", json=dict(chat, question="How does it work?", generate_answer=False))
            self.assertEqual(result.status_code, 200)
            return "Stale answer", "extractive"

        with patch("app.generate", side_effect=other_tab):
            self.assertEqual(self.c.post("/api/chat", json=chat).status_code, 409)
        turns = self.c.get("/api/conversations/" + key).json["turns"]
        self.assertEqual([t["question"] for t in turns], ["What is clustering?", "How does it work?"])

    def test_saved_threads_require_original_pdf(self):
        self.upload()
        chat = dict(persist=True, question="What is clustering?")
        self.assertEqual(self.c.post("/api/chat", json=chat).status_code, 400)
        chat["sources"] = ["demo.pdf"]
        chat["conversation_id"] = self.c.post("/api/chat", json=chat).json["session_id"]
        path = self.folder / "second.pdf"
        path.write_bytes(sample_pdf("Other text on clustering."))
        self.library.ingest(path)
        other = dict(chat, sources=["second.pdf"])
        self.assertEqual(self.c.post("/api/chat", json=other).status_code, 409)
        self.assertEqual(self.c.get("/api/conversations?source=second.pdf").json["conversations"], [])
        original = self.folder / "demo.pdf"
        original.write_bytes(sample_pdf("Replacement text about clustering."))
        self.library.ingest(original)
        self.assertFalse(self.c.get("/api/conversations").json["conversations"][0]["available"])
        self.assertEqual(self.c.get("/api/conversations/" + chat["conversation_id"]).status_code, 409)
        self.assertEqual(self.c.post("/api/chat", json=chat).status_code, 409)

    def test_private_history_and_chat(self):
        self.upload()
        self.c.post("/api/chat", json={"message": "What is clustering?"})
        result = self.c.post("/api/chat", json={"message": "How does it work?"})
        self.assertEqual(result.json["count"], 1)
        other = self.app.test_client()
        self.assertEqual(other.post("/api/auth/login", json=self.credentials).status_code, 200)
        self.assertEqual(other.get("/api/chat/default").json["messages"], [])
        self.assertEqual(other.get("/api/query_history").json["total"], 0)
        self.assertEqual(self.c.get("/api/analytics").json["total_queries"], 2)
        self.c.delete("/api/query_history")
        self.assertEqual(self.c.get("/api/query_history").json["total"], 0)

    def member(self, name="Avery"):
        data = self.c.post("/api/auth/members", json={"username":name}).json
        member = self.app.test_client()
        credentials = dict(username=name, password="a separate passphrase", code=data["code"])
        self.assertEqual(member.post("/api/auth/join", json=credentials).status_code, 200)
        return member, data["id"], credentials

    def test_room_access_lifecycle(self):
        original = self.report_payload()
        saved = self.c.post("/api/reports", json=original).json
        guest, uid, _ = self.member()
        other, _, _ = self.member("Robin")
        payload = dict(report=saved["id"], section=0, confirm=True)
        self.assertEqual(guest.post("/api/rooms", json=payload).status_code, 404)
        self.assertEqual(self.c.post("/api/rooms", json=dict(payload, confirm=False)).status_code, 400)
        room = self.c.post("/api/rooms", json=payload).json
        url = "/api/rooms/" + room["id"]
        self.assertEqual(guest.get(url).status_code, 404)
        self.assertEqual(guest.get("/api/rooms").json["rooms"], [])
        self.assertEqual(guest.post("/api/rooms/join", json=dict(code=room["code"])).status_code, 200)
        self.assertEqual(other.post("/api/rooms/join", json=dict(code=room["code"])).status_code, 404)
        self.assertEqual(other.post(url, json=dict(text="Example")).status_code, 404)
        self.assertEqual(other.delete(url).status_code, 404)
        answer = guest.get(url).json
        self.assertIsNone(answer["code"])
        self.assertEqual(set(answer["excerpt"]), {"question","answer","quotes"})
        self.assertEqual(answer["excerpt"]["answer"], original["sections"][0]["answer"])
        self.assertEqual(guest.post(url, json=dict(text="Hello",author="Reader")).status_code, 201)
        self.assertEqual(self.c.get(url).json["posts"][0]["author"], "Avery")
        self.assertEqual(self.c.get(url+"?after=1").json["posts"], [])
        self.c.post("/api/auth/members/"+uid, json=dict(action="disable"))
        self.assertEqual(self.c.get(url).status_code, 404)
        room = self.c.post("/api/rooms", json=payload).json
        with patch("rooms.time.time", return_value=room["expires"]+1):
            self.assertEqual(self.c.get("/api/rooms/"+room["id"]).status_code, 404)
        room = self.c.post("/api/rooms", json=payload).json
        self.c.delete("/api/reports/"+saved["id"])
        self.assertEqual(self.c.get("/api/rooms/"+room["id"]).status_code, 404)

    def test_host_configuration(self):
        with patch.dict(os.environ, FOLIO_HOST="folio.example.org"):
            with self.assertRaises(RuntimeError):
                create_app(self.library, account_path=self.db)
            with patch.dict(os.environ, RAG_PASSWORD="local test only passphrase", RAG_HTTPS="1"):
                client = create_app(self.library, account_path=self.db).test_client()
                base = "https://folio.example.org"
                self.assertEqual(client.get("/readyz",base_url=base).json, dict(ready=True))
                self.assertEqual(client.get("/api/stats",base_url=base).status_code, 401)
                self.assertEqual(client.post("/api/auth/login",base_url=base,headers={"Origin":"https://other.example.org"},
                                             json=self.credentials).status_code,403)
                login = client.post("/api/auth/login",base_url=base,headers={"Origin":base},
                                    json=dict(username="admin",password="local test only passphrase"))
                self.assertEqual(login.status_code,200)
                self.assertIn("Secure",login.headers["Set-Cookie"])
                self.assertIn("Strict-Transport-Security",login.headers)

    def test_local_subscription_gates_hosting_only(self):
        self.assertEqual(self.c.post("/api/billing/demo",json=dict(status="active")).status_code,404)
        with patch.dict(os.environ, FOLIO_BILLING="demo"):
            client = create_app(self.library, account_path=self.db).test_client()
        client.post("/api/auth/login",json=self.credentials)
        saved = client.post("/api/reports", json=self.report_payload()).json
        payload = dict(report=saved["id"],section=0,confirm=True)
        for state in ("free","active","past_due","free"):
            client.post("/api/billing/demo",json=dict(status=state))
            self.assertEqual(client.post("/api/rooms",json=payload).status_code,201 if state=="active" else 402)
            self.assertEqual(client.get("/api/reports/"+saved["id"]).status_code,200)

    def test_stripe_sandbox_adapter(self):
        from unittest.mock import MagicMock
        from types import SimpleNamespace
        with patch.dict(os.environ, FOLIO_BILLING="stripe_test", STRIPE_SECRET_KEY="sk_test_fixture",
                        STRIPE_PRICE_ID="price_fixture", STRIPE_WEBHOOK_SECRET="whsec_fixture"):
            app = create_app(self.library, account_path=self.db)
        adapter = app.extensions["payments"] = MagicMock()
        provider = adapter.v1
        provider.customers.create.return_value.id = "cus_fixture"
        pending = SimpleNamespace(id="cs_fixture", url="https://checkout.stripe.com/test",
                                  expires_at=time.time()+1200, status="open")
        provider.checkout.sessions.create.return_value = pending
        provider.checkout.sessions.retrieve.return_value = pending
        provider.subscriptions.list.return_value.data = []
        client = app.test_client()
        self.assertEqual(client.post("/api/billing/checkout",json={}).status_code,401)
        client.post("/api/auth/login", json=self.credentials)
        for _ in range(2):
            self.assertEqual(client.post("/api/billing/checkout",json={"price":"ignored"}).json["url"],pending.url)
        self.assertEqual(provider.checkout.sessions.create.call_count,1)
        args = provider.checkout.sessions.create.call_args.args[0]
        self.assertEqual(args["line_items"], [dict(price="price_fixture",quantity=1)])
        self.assertEqual(client.post("/api/stripe/events",json={}).status_code,400)
        provider.subscriptions.list.return_value.data = [SimpleNamespace(status="active")]
        with patch("billing.stripe.Webhook.construct_event") as verify:
            event = verify.return_value
            event.livemode = False
            event.type = "customer.subscription.updated"
            event.data.object.customer = "cus_fixture"
            for _ in range(2):
                self.assertEqual(app.test_client().post("/api/stripe/events",json={}).status_code,200)
            self.assertEqual(verify.call_count,2)
        self.assertTrue(client.get("/api/billing").json["hosting"])
        self.assertEqual(client.post("/api/billing/checkout",json={}).status_code,409)
        provider.billing_portal.sessions.create.return_value.url = "https://billing.stripe.com/test"
        self.assertEqual(client.post("/api/billing/portal",json={}).json["url"], "https://billing.stripe.com/test")
        provider.subscriptions.list.return_value.data = []
        self.assertFalse(client.get("/api/billing").json["hosting"])

    def test_invitation_lifecycle(self):
        url = "/api/auth/members"
        self.assertEqual(self.app.test_client().get(url).status_code, 401)
        self.assertEqual(self.c.post(url,json={"username":"reader"}).status_code,409)
        invitation = self.c.post(url,json={"username":"Taylor"}).json
        self.assertNotIn(invitation["code"].encode(), self.db.read_bytes())
        guest = self.app.test_client()
        data = dict(username="Taylor",code=invitation["code"],password="my long test phrase")
        with patch("accounts.time.time",return_value=invitation["expires"]+1):
            self.assertEqual(guest.post("/api/auth/join",json=data).status_code,400)
        self.assertEqual(self.c.post(url+"/"+invitation["id"],json=dict(action="cancel")).status_code,200)
        self.assertEqual(guest.post("/api/auth/join",json=data).status_code,400)
        member, key, login = self.member()
        self.assertEqual(guest.post("/api/auth/join",json=login).status_code,400)
        self.assertEqual(member.get(url).status_code,403)
        self.assertEqual(member.post(url,json={"username":"Other"}).status_code,403)
        self.assertEqual(member.post(url+"/"+key,json=dict(action="disable")).status_code,403)
        self.assertEqual(self.c.post(url+"/"+key,json=dict(action="disable")).status_code,200)
        self.assertEqual(member.get("/api/auth/session").status_code,401)
        self.assertEqual(guest.post("/api/auth/login",json=login).status_code,401)
        self.assertEqual(self.c.post(url+"/"+key,json=dict(action="enable")).status_code,200)
        self.assertEqual(member.get("/api/auth/session").status_code,401)
        self.assertEqual(guest.post("/api/auth/login",json=login).status_code,200)
        self.assertEqual(guest.get("/api/auth/session").json["id"],key)
        self.assertEqual(guest.post("/api/auth/password",json=dict(current=login["password"],password="changed test passphrase")).status_code,200)
        self.assertEqual(self.c.get("/api/stats").status_code,200)
        self.assertEqual(member.post("/api/auth/login",json=login).status_code,401)

    def test_background_index_progress_and_cancellation_are_private(self):
        member, account, _ = self.member()
        self.assertEqual(member.get("/api/stats").status_code, 200)
        space = self.app.extensions["spaces"].opened[account]
        (space.library.directory/"personal.pdf").write_bytes(sample_pdf())
        entered = threading.Event()
        def wait_for_cancel(path, cancel):
            entered.set()
            cancel.wait(4)
            raise Cancelled()
        with patch.object(space.library,"ingest",side_effect=wait_for_cancel):
            self.assertEqual(member.post("/api/process_pdfs",json={}).status_code,202)
            self.assertTrue(entered.wait(3))
            self.assertEqual(member.get("/api/process_pdfs/status").json["current_file"],"personal.pdf")
            self.assertIsNone(self.c.get("/api/process_pdfs/status").json["current_file"])
            self.assertFalse(self.c.post("/api/process_pdfs/stop",json={}).json["stopped"])
            self.assertFalse(space.cancel.is_set())
            self.assertTrue(member.post("/api/process_pdfs/stop",json={}).json["stopped"])
            self.assertTrue(space.library.writer.acquire(timeout=3))
            space.library.writer.release()
        self.assertTrue(member.get("/api/process_pdfs/status").json["cancelled"])

    def test_member_libraries_are_independent(self):
        request = self.report_payload()
        key = self.c.post("/api/reports",json=request).json["id"]
        thread = self.c.post("/api/chat",json=dict(persist=True,sources=["demo.pdf"],question="Clustering?")).json["session_id"]
        member, account, _ = self.member()
        other, _, _ = self.member("Kai")
        self.assertEqual(member.get("/api/pdf/list").json["count"],0)
        self.assertEqual(member.get("/api/query_history").json["total"],0)
        for url in ("/api/pdf/demo.pdf","/api/scans/demo.pdf","/api/preview/2/demo.pdf",
                    "/api/reports/"+key,"/api/conversations/"+thread,"/api/reports/"+key+"/audit"):
            self.assertEqual(member.get(url).status_code,404)
        self.assertEqual(member.delete("/api/reports/"+key).status_code,404)
        self.assertEqual(member.post("/api/reports",json=request).status_code,409)
        self.assertEqual(member.get("/api/stats",headers={"X-Folio-Account":"owner"}).status_code,401)
        self.assertEqual(self.c.get("/api/pdf/demo.pdf?_account="+account).status_code,401)
        private = sample_pdf("Clustering research unique to Avery.")
        self.assertEqual(member.post("/api/upload",headers={"X-Requested-With":"PDFSearch"},
                         data={"file":(io.BytesIO(private),"demo.pdf")}).status_code,201)
        body = dict(question="Clustering?",sources=["demo.pdf"])
        self.assertIn("Avery",member.post("/api/query",json=body).json["results"][0]["chunk_text"])
        self.assertNotIn("Avery",self.c.post("/api/query",json=body).json["results"][0]["chunk_text"])
        self.assertEqual(other.get("/api/pdf/list").json["count"],0)
        with member.get("/api/workspace/backup") as backup:
            self.assertNotIn(key.encode(),backup.data)
            self.assertNotIn(thread.encode(),backup.data)
        self.assertEqual(member.post("/api/pdf/remove",json={"filename":"demo.pdf"}).status_code,200)
        self.assertEqual(len(member.get("/api/pdf/trash").json["files"]),1)
        self.assertEqual(self.c.get("/api/pdf/trash").json["files"],[])
        self.assertEqual(self.c.get("/api/reports/"+key).status_code,200)
        self.assertEqual(self.c.get("/api/pdf/list").json["count"],1)

    @unittest.skipUnless(os.getenv("TEST_CHROMA") == "1", "Requires Chroma")
    def test_member_persistent_index_across_restart(self):
        _, _, login = self.member()
        for attempt in range(2):
            primary = Library(self.folder,self.folder/"primary-index",model=Encoder())
            app = create_app(primary,account_path=self.db)
            try:
                member = app.test_client()
                self.assertEqual(member.post("/api/auth/login",json=login).status_code,200)
                if not attempt:
                    response=member.post("/api/upload",headers={"X-Requested-With":"PDFSearch"},
                                         data={"file":(io.BytesIO(sample_pdf()),"only-here.pdf")})
                    self.assertEqual(response.status_code,201)
                found = member.post("/api/query",json={"question":"clustering"}).json["results"]
                self.assertEqual(found[0]["source_pdf"],"only-here.pdf")
                self.assertFalse(primary.documents())
            finally:
                app.extensions["spaces"].close_members()
                primary.close()

    def test_private_responses_and_browser_policy(self):
        self.upload()
        for url in ["/", "/api/pdf/list", "/api/pdf/demo.pdf", "/api/auth/session", "/api/workspace/backup"]:
            with self.c.get(url) as reply:
                self.assertEqual(reply.status_code, 200)
                self.assertIn("no-store", reply.headers["Cache-Control"])
                self.assertEqual(reply.headers["Cross-Origin-Resource-Policy"], "same-origin")
                self.assertEqual(reply.headers["X-Content-Type-Options"], "nosniff")
                self.assertIn("script-src 'self'", reply.headers["Content-Security-Policy"])
                self.assertIn("object-src 'none'", reply.headers["Content-Security-Policy"])
        self.assertEqual(self.c.post("/api/query", json={"question":"clustering"},
                                     headers={"Sec-Fetch-Site":"cross-site"}).status_code,403)
        self.assertEqual(self.c.delete("/api/query_history",
                                       headers={"Sec-Fetch-Site":"cross-site"}).status_code,403)
        self.assertEqual(self.c.post("/api/query", json={"question":"clustering"},
                                     headers={"Sec-Fetch-Site":"same-origin"}).status_code,200)

    def test_single_pdf_contract_and_multipart_budget(self):
        headers={"X-Requested-With":"PDFSearch"}
        pair=[(io.BytesIO(sample_pdf()), name) for name in ("A.pdf","B.pdf")]
        self.assertEqual(self.c.post("/api/upload",data={"file":pair},headers=headers).status_code,400)
        over={f"field{i}":"ok" for i in range(9)}
        over["file"]=(io.BytesIO(sample_pdf()),"A.pdf")
        self.assertEqual(self.c.post("/api/upload",data=over,headers=headers).status_code,413)
        self.assertEqual(self.c.get("/api/pdf/list").json["count"],0)
        # Multipart field limits should not reduce the existing 50 MiB file limit.
        self.assertEqual(self.upload(sample_pdf()+b" "*200000).status_code,201)

    def test_expired_session_releases_its_history(self):
        from accounts import Owner
        from flask import Flask,session
        app=Flask(__name__)
        app.secret_key="disposable-test"
        owner=Owner(self.folder/"test-expiry.sqlite3")
        removed=[]
        owner.register(app,removed.append)
        with app.test_request_context():
            owner._start(owner.primary)
            old=session["sid"]
            owner._start(owner.primary)
            new=session["sid"]
            self.assertEqual(removed,[old])
            with patch("accounts.time.monotonic",return_value=time.monotonic()+13*3600):
                self.assertIsNone(owner.current())
                self.assertIsNone(owner.current())
            self.assertEqual(removed,[old,new])
            self.assertNotIn(new,owner.sessions)

    def test_no_index_open_for_discussion_or_billing_status(self):
        guest, uid, _ = self.member()
        for url in ("/api/rooms", "/api/auth/session", "/api/billing"):
            self.assertEqual(guest.get(url).status_code, 200)
        self.assertNotIn(uid, self.app.extensions["spaces"].opened)
        self.assertEqual(guest.get("/api/pdf/list").json["count"], 0)
        self.assertIn(uid, self.app.extensions["spaces"].opened)

    def test_passage_tokens_are_bounded_and_clear_with_their_library(self):
        self.upload()
        lib=self.library
        first=lib.search("What is clustering?")
        self.assertTrue(first)
        self.assertTrue(lib._terms.cache_info().currsize)
        second=lib.search("What is clustering?",top_k=4)
        self.assertEqual(first,second)
        self.assertGreater(lib._terms.cache_info().hits,0)
        for i in range(2100):
            lib._terms("Extra word "+str(i))
        self.assertLessEqual(lib._terms.cache_info().currsize,2048)
        self.assertEqual(lib._terms.cache_info().maxsize,2048)
        lib.forget("demo.pdf")
        self.assertEqual(lib._terms.cache_info().currsize,0)

    def test_catalog_consistent_after_change(self):
        self.upload()
        unindexed=self.folder/"Extra.PDF"
        unindexed.write_bytes(sample_pdf())
        (self.folder/"notes.pdf").mkdir()
        rows=self.c.get("/api/pdf/list").json["pdfs"]
        self.assertEqual({r["filename"] for r in rows},{"Extra.PDF","demo.pdf"})
        saved=next(r for r in rows if r["filename"]=="demo.pdf")
        self.assertEqual(saved["digest"],self.library.digests["demo.pdf"])
        self.assertEqual(saved["size"],(self.folder/"demo.pdf").stat().st_size)
        self.assertEqual(self.c.post("/api/pdf/remove",json={"filename":"demo.pdf"}).status_code,200)
        remaining=self.c.get("/api/pdf/list").json["pdfs"]
        self.assertEqual([r["filename"] for r in remaining],["Extra.PDF"])
        self.assertIsNone(remaining[0]["digest"])

    def test_access_controls(self):
        self.assertEqual(self.c.post("/api/process_pdfs", headers={"Origin": "https://example.org"},
                                     json={}).status_code, 403)
        self.assertEqual(self.c.get("/", environ_base={"REMOTE_ADDR": "192.0.2.5"}).status_code, 403)
        with patch.dict(os.environ, RAG_PASSWORD="test"):
            client = create_app(self.library, account_path=self.db).test_client()
            self.assertEqual(client.get("/api/stats").status_code, 401)
            self.assertEqual(client.get("/api/stats", auth=("admin", "test")).status_code, 200)
            self.assertEqual(client.get("/api/stats").status_code, 401)
            self.assertEqual(client.post("/api/auth/setup",json=self.credentials).status_code,409)
            self.assertEqual(client.post("/api/auth/login",json={"username":"admin","password":"test"}).status_code,200)
            self.assertEqual(client.get("/api/stats").status_code,200)
            self.assertEqual(client.post("/api/auth/password",json={}).status_code,403)

    def test_login_required_and_logout_revokes_cookie(self):
        self.upload()
        other = self.app.test_client()
        self.assertIn(b'Sign in',other.get("/").data)
        for url in ["/api/stats","/api/pdf/demo.pdf","/api/pdf/list","/api/preview/2/demo.pdf",
                    "/api/scans/demo.pdf","/api/query_history","/api/auth/session"]:
            self.assertEqual(other.get(url).status_code,401,url)
        for url in ["/api/query/stream","/api/upload","/api/process_pdfs","/api/pdf/remove"]:
            self.assertEqual(other.post(url,json={}).status_code,401,url)
        self.assertEqual(other.post("/api/auth/login",json={"username":"Reader","password":"wrong"}).status_code,401)
        self.assertEqual(other.post("/api/auth/login",json=self.credentials).status_code,200)
        value=other.get_cookie("folio_session").value
        self.assertEqual(other.post("/api/auth/logout",json={}).status_code,200)
        other.set_cookie("folio_session",value)
        self.assertEqual(other.get("/api/stats").status_code,401)

    def test_owner_persistence_password_change_and_setup(self):
        self.assertEqual(self.c.post("/api/auth/setup",json=self.credentials).status_code,409)
        fresh = create_app(self.library,account_path=self.folder / "new.sqlite3").test_client()
        self.assertEqual(fresh.post("/api/auth/setup",json={"username":"user","password":"tiny"}).status_code,400)
        self.assertEqual(fresh.post("/api/auth/setup",json=self.credentials,
                         headers={"Origin":"https://example.com"}).status_code,403)
        other=self.app.test_client()
        other.post("/api/auth/login",json=self.credentials)
        new={**self.credentials, "password":"a second test passphrase"}
        self.assertEqual(self.c.post("/api/auth/password",json={**new,"current":"bad"}).status_code,401)
        self.assertEqual(self.c.post("/api/auth/password",json={**new,"current":self.credentials["password"]}).status_code,200)
        self.assertEqual(other.get("/api/stats").status_code,401)
        self.assertEqual(self.c.get("/api/stats").status_code,200)
        again=create_app(self.library,account_path=self.db).test_client()
        self.assertEqual(again.post("/api/auth/login",json=self.credentials).status_code,401)
        self.assertEqual(again.post("/api/auth/login",json=new).status_code,200)
        self.assertNotIn(new["password"].encode(),self.db.read_bytes())

    def test_login_throttle(self):
        other=self.app.test_client()
        for _ in range(8):
            self.assertEqual(other.post("/api/auth/login",json={}).status_code,401)
        self.assertEqual(other.post("/api/auth/login",json={}).status_code,429)
        self.assertEqual(other.post("/api/auth/login",json=self.credentials).status_code,200)

    def test_csv(self):
        response = self.c.post("/api/export", json={"format": "csv", "query": "=1+1",
                               "results": [{"chunk_text": "x" * 900, "page": 2}]})
        self.assertIn(b"'=1+1", response.data)
        self.assertIn(b"x" * 900, response.data)

    @patch.dict(os.environ, OLLAMA_MODEL="local")
    @patch("answers._ollama_retry_at", 0.0)
    @patch("answers.requests.Session.post")
    def test_ollama_citations_and_outage(self, post):
        docs = [{"chunk_text": "A relevant passage from the text.", "similarity_score": 1.0}]
        post.return_value.json.return_value = {"message": {"content": "Valid citation [1]"}}
        self.assertEqual(generate("test", docs)[1], "ollama")
        post.return_value.json.return_value = {"message": {"content": "Invalid [9]"}}
        self.assertEqual(generate("test", docs)[1], "extractive")
        post.return_value.json.return_value = {"message": {"content": "INSUFFICIENT"}}
        self.assertEqual(generate("test", docs), (None, "insufficient"))
        post.side_effect = requests.ConnectionError()
        self.assertEqual(generate("test", docs)[1], "extractive")
        post.reset_mock()
        self.assertEqual(generate("test", docs)[1], "extractive")
        post.assert_not_called()
        with patch("answers.time.monotonic", return_value=time.monotonic()+31):
            self.assertEqual(generate("test", docs)[1], "extractive")
        post.assert_called_once()

    @unittest.skipUnless(os.getenv("TEST_CHROMA") == "1", "Set TEST_CHROMA=1 for persistence test")
    def test_chroma_restart(self):
        self.upload()
        for attempt in range(2):
            lib = Library(self.folder, self.folder / "index", model=Encoder())
            self.assertIsNotNone(lib.client)
            try:
                if attempt == 0:
                    lib.ingest(self.folder / "demo.pdf")
                result = lib.search("clustering")[0]
                self.assertEqual(result["page"], 2)
                if attempt == 0:
                    version = {"demo.pdf": lib.digests["demo.pdf"]}
                    passage_id = result["document_id"]
                evidence = lib.report_passages(version, {passage_id})
                self.assertEqual(evidence[passage_id]["page"], 2)
                self.assertEqual(evidence[passage_id]["chunk_text"], result["chunk_text"])
                self.assertEqual(lib.ingest(self.folder / "demo.pdf"), "skipped")
            finally:
                lib.close()


if __name__ == "__main__":
    unittest.main()
