"""Run via stdin in a disposable, network-isolated Folio image. Never target a real service."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import os
from pathlib import Path
import secrets
import statistics
import subprocess
import time

import fitz
import requests


@contextmanager
def service():
    child = subprocess.Popen(["gunicorn", "--bind", "127.0.0.1:5000", "--workers", "1",
                              "--threads", "4", "--timeout", "180", "app:create_app()"])
    try:
        for _ in range(90):
            if child.poll() is not None:
                raise RuntimeError("Gunicorn failed to start")
            try:
                if requests.get(base+"/readyz",timeout=2).ok:
                    break
            except (requests.ConnectionError, requests.Timeout):
                pass
            time.sleep(1)
        else:
            raise RuntimeError("Readiness timeout")
        yield
    finally:
        child.terminate()
        child.wait(timeout=40)


if __name__ == "__main__":
    base="http://127.0.0.1:5000"
    if not Path("/.dockerenv").exists() or os.getuid()==0:
        raise SystemExit("Run only in a fresh Folio container as its unprivileged user.")
    root=Path("/srv/state") / secrets.token_hex(10)
    root.mkdir()
    os.environ.update(RAG_ACCOUNT_DB=str(root/"accounts.sqlite3"), RAG_CONVERSATIONS_DB=str(root/"reports.sqlite3"),
                      RAG_DATASET=str(root/"library"), RAG_INDEX=str(root/"index"),
                      RAG_PASSWORD=secrets.token_urlsafe(24), RAG_HTTPS="1", FOLIO_HOST="folio.example.org",
                      FOLIO_BILLING="off", OMP_NUM_THREADS="1", TOKENIZERS_PARALLELISM="false")
    auth=("admin",os.environ["RAG_PASSWORD"])
    def query(_):
        start=time.perf_counter()
        response=requests.post(base+"/api/query",auth=auth,timeout=30,json=dict(
            question="What is clustering?",generate_answer=False,similarity_threshold=0))
        assert response.ok and response.json()["results"][0]["source_pdf"]=="Example.pdf",response.text[:180]
        return (time.perf_counter()-start)*1000
    with service():
        assert requests.get(base+"/api/stats",timeout=10).status_code==401
        with fitz.open() as doc:
            page=doc.new_page()
            page.insert_text((35,50),"Clustering groups related data points according to their similarity.")
            result=requests.post(base+"/api/upload",auth=auth,files={"file":("Example.pdf",doc.tobytes())},
                headers={"X-Requested-With":"PDFSearch"}, timeout=40)
            assert result.ok,result.text
        query(0)
        with ThreadPoolExecutor(max_workers=4) as pool:
            times=sorted(pool.map(query,range(40)))
        print(f"40 warm same-query HTTP requests, 4 workers, median {statistics.median(times):.1f} ms, p95 {times[37]:.1f} ms")
    with service():
        query(0)
        print("Original indexed PDF retrieved after a Gunicorn restart.")
