"""Bounded, local-only concurrency rehearsal using synthetic PDFs and temporary accounts."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from statistics import median
from threading import Barrier
import json
import math
import os
import tempfile
import time
from unittest.mock import patch

from test_app import create_app, Encoder, Library, MemoryIndex, sample_pdf


def rehearse():
    users = 8
    rounds = 25
    with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, RAG_PASSWORD="", RAG_CONVERSATIONS_DB="",
            OLLAMA_MODEL="", FOLIO_BILLING="off", FOLIO_HOST="", RENDER_EXTERNAL_HOSTNAME=""):
        root = Path(folder)
        library = Library(root/"pdfs", model=Encoder(), collection=MemoryIndex())
        app = create_app(library, account_path=root/"users.sqlite3")
        owner = app.test_client()
        phrase = "temporary load fixture only"
        assert owner.post("/api/auth/setup",json=dict(username="Owner",password=phrase)).status_code == 200
        sessions = []
        for i in range(users):
            name = "Researcher " + str(i)
            invite = owner.post("/api/auth/members", json={"username":name}).json
            client = app.test_client()
            assert client.post("/api/auth/join", json=dict(code=invite["code"],username=name,password=phrase)).status_code == 200
            assert client.get("/api/stats").status_code == 200
            space = app.extensions["spaces"].opened[invite["id"]]
            pdf = space.library.directory/"Study.pdf"
            pdf.write_bytes(sample_pdf(f"Clustering groups similar points together. Unique marker participant{i}."))
            space.library.ingest(pdf)
            sessions.append(client)
        barrier = Barrier(users)
        def exercise(i):
            client=sessions[i]
            times=[]
            barrier.wait(timeout=20)
            for n in range(rounds):
                start=time.perf_counter()
                if n%5==0:
                    response=client.get("/api/pdf/list")
                    assert response.status_code == 200 and response.json["count"] == 1
                elif n%5==1:
                    response=client.get("/api/rooms")
                    assert response.status_code == 200 and response.json["rooms"] == []
                else:
                    response=client.post("/api/query",json=dict(question="Explain clustering",generate_answer=False))
                    assert response.status_code == 200 and response.json["results"]
                    assert all(f"participant{i}." in row["chunk_text"] for row in response.json["results"])
                times.append((time.perf_counter()-start)*1000)
            return times
        try:
            start=time.perf_counter()
            with ThreadPoolExecutor(max_workers=users) as workers:
                values=sorted(t for row in workers.map(exercise,range(users)) for t in row)
            elapsed=time.perf_counter()-start
            print(json.dumps(dict(fixture="Flask test clients, deterministic encoder and MemoryIndex",
                accounts=users, requests=len(values), failures=0, median_ms=round(median(values),2),
                p95_ms=round(values[math.ceil(len(values)*.95)-1],2),elapsed_seconds=round(elapsed,2))))
        finally:
            app.extensions["spaces"].close_members()
            library.close()


if __name__ == "__main__":
    rehearse()
