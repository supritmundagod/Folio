"""Run in an isolated Folio container with only loopback. No external targets or library data."""
from concurrent.futures import ThreadPoolExecutor
import json
import math
import os
from pathlib import Path
import secrets
import statistics
from threading import Barrier
import time

import fitz
import requests
import container_smoke as smoke

BASE = "http://127.0.0.1:5000"
TOPICS = ("clustering", "classification", "regression", "sampling", "validation", "forecasting",
          "estimation", "ranking", "retrieval", "segmentation")
MIX = ("new", "cached", "catalog", "answer", "scoped", "cached", "reports", "new", "catalog", "cached")


def resources():
    root = Path("/sys/fs/cgroup")
    cpu = dict(line.split() for line in (root/"cpu.stat").read_text().splitlines())
    def mib(name):
        return round(int((root/name).read_text()) / 1048576, 1)
    return int(cpu["usage_usec"])/1000000, mib("memory.current"), mib("memory.peak")


def emit(**data):
    print(json.dumps(data), flush=True)


def upload(session, i, count):
    with fitz.open() as doc:
        for number in range(count):
            page = doc.new_page()
            topic = TOPICS[i % len(TOPICS)]
            sample = (29*i+number) % 401 + 20
            text = (f"Research series {i}, observation {number}.\n"
                    f"The {topic} procedure groups related observations according to their measured similarity. "
                    f"Our team compared {sample} records across three independent research sites. "
                    f"The researchers assessed {topic} accuracy by checking an independent sample of observations. "
                    "Small groups had wider uncertainty intervals and required careful interpretation.")
            if page.insert_textbox(fitz.Rect(50, 45, 550, 760), text, fontsize=12) < 0:
                raise ValueError("Fixture text overflow")
        r = session.post(BASE+"/api/upload", files={"file":(f"Study-{i}.pdf",doc.tobytes())},
                         headers={"X-Requested-With":"PDFSearch"}, timeout=120)
        r.raise_for_status()


def request(session, kind, sequence):
    if kind in ("catalog", "reports"):
        r = session.get(BASE+("/api/pdf/list" if kind=="catalog" else "/api/reports"),timeout=25)
        r.raise_for_status()
        data = r.json()
        if (data.get("count")!=101 if kind=="catalog" else data.get("reports")!=[]):
            raise ValueError("Bad listing")
        return
    study = (sequence*37) % 101
    prompt = f"How was {TOPICS[study%10]} accuracy measured for series {study} in run {sequence}?"
    if kind=="cached":
        prompt = "How was clustering accuracy measured?"
    body=dict(question=prompt, generate_answer=kind=="answer", similarity_threshold=0)
    if kind=="scoped":
        body["sources"]=[f"Study-{study}.pdf"]
    r=session.post(BASE+"/api/query",json=body,timeout=25)
    r.raise_for_status()
    data=r.json()
    if not data["results"] or (kind=="answer" and not data["answer"]):
        raise ValueError("Empty result")
    if kind=="scoped" and any(row["source_pdf"] not in body["sources"] for row in data["results"]):
        raise ValueError("Unexpected source")


def summary(values):
    ordered=sorted(values)
    return dict(n=len(values), median=round(statistics.median(values),1),
                p95=round(ordered[math.ceil(.95*len(values))-1],1),
                p99=round(ordered[math.ceil(.99*len(values))-1],1))


def wave(clients, start, rounds=10, pause=0, label="burst"):
    barrier=Barrier(len(clients))
    def exercise(i):
        barrier.wait(timeout=30)
        records=[]
        for j in range(rounds):
            seq=start+i*rounds+j
            kind=MIX[(i+j)%len(MIX)]
            t=time.perf_counter()
            request(clients[i],kind,seq)
            records.append((kind,(time.perf_counter()-t)*1000))
            if pause:
                time.sleep(pause)
        return records
    cpu,mem,_=resources()
    t=time.perf_counter()
    with ThreadPoolExecutor(max_workers=len(clients)) as pool:
        rows=[item for chunk in pool.map(exercise,range(len(clients))) for item in chunk]
    elapsed=time.perf_counter()-t
    now,end,peak=resources()
    emit(phase=label,sessions=len(clients),seconds=round(elapsed,2),rps=round(len(rows)/elapsed,1),
         cpu_cores=round((now-cpu)/elapsed,2),before_mib=mem,after_mib=end,peak_mib=peak,
         ms=summary([ms for _,ms in rows]),
         by_type={k:summary([v for kind,v in rows if k==kind]) for k in sorted(set(MIX))})


def private_libraries(owner, clients):
    """Issue identical searches against separate persistent indexes with same-named PDFs."""
    barrier = Barrier(len(clients))
    for i, session in enumerate(clients):
        name = f"Reader {i}"
        invitation = owner.post(BASE + "/api/auth/members", json={"username": name}, timeout=20)
        invitation.raise_for_status()
        session.post(BASE + "/api/auth/join", json={
            "username": name, "code": invitation.json()["code"], "password": secrets.token_urlsafe(24)
        }, timeout=20).raise_for_status()
        with fitz.open() as doc:
            page = doc.new_page()
            page.insert_text((36, 52), f"Clustering groups similar observations. Private marker reader{i:03d}.")
            session.post(BASE + "/api/upload", files={"file": ("Study.pdf", doc.tobytes())},
                         headers={"X-Requested-With": "PDFSearch"}, timeout=60).raise_for_status()
        stats = session.get(BASE + "/api/stats", timeout=20)
        stats.raise_for_status()
        if stats.json()["storage"] != "persistent" or stats.json()["total_documents"] != 1:
            raise ValueError("Expected exactly one PDF in each persistent workspace")

    def exercise(pair):
        i, session = pair
        barrier.wait(timeout=30)
        times = []
        for j in range(25):
            t = time.perf_counter()
            question = "What is clustering?" if j % 2 == 0 else f"How are observations grouped in trial {j}?"
            response = session.post(BASE + "/api/query", json={
                "question": question, "similarity_threshold": 0, "generate_answer": False
            }, timeout=25)
            response.raise_for_status()
            rows = response.json()["results"]
            if len(rows) != 1 or rows[0]["source_pdf"] != "Study.pdf" or (
                    rows[0]["chunk_text"].split()[-1] != f"reader{i:03d}."):
                raise ValueError("Unexpected private library result")
            times.append((time.perf_counter() - t) * 1000)
        return times

    cpu, mem, _ = resources()
    start = time.perf_counter()
    with ThreadPoolExecutor(max_workers=len(clients)) as pool:
        values = [ms for row in pool.map(exercise, enumerate(clients)) for ms in row]
    elapsed = time.perf_counter() - start
    now, end, peak = resources()
    emit(phase="private", accounts=len(clients), seconds=round(elapsed, 2), rps=round(len(values)/elapsed, 1),
         cpu_cores=round((now-cpu)/elapsed, 2), before_mib=mem, after_mib=end, peak_mib=peak, ms=summary(values))


def main():
    if not Path("/.dockerenv").exists() or os.getuid()==0 or set(os.listdir("/sys/class/net"))!={"lo"}:
        raise SystemExit("Requires a disposable non-root Docker container with --network none.")
    root=Path("/srv/state")/secrets.token_hex(10)
    root.mkdir()
    os.environ.update(RAG_ACCOUNT_DB=str(root/"accounts.sqlite3"),RAG_CONVERSATIONS_DB=str(root/"reports.sqlite3"),
        RAG_DATASET=str(root/"library"),RAG_INDEX=str(root/"index"),RAG_PASSWORD="",RAG_HTTPS="",
        RENDER_EXTERNAL_HOSTNAME="",FOLIO_HOST="",FOLIO_BILLING="off",OLLAMA_MODEL="",
        OMP_NUM_THREADS="1",OPENBLAS_NUM_THREADS="1",TOKENIZERS_PARALLELISM="false")
    smoke.base=BASE
    clients=[requests.Session() for _ in range(100)]
    credentials=dict(username="Benchmark",password=secrets.token_urlsafe(24))
    with smoke.service():
        clients[0].post(BASE+"/api/auth/setup",json=credentials,timeout=20).raise_for_status()
        if os.getenv("FOLIO_PRIVATE") == "1":
            private_libraries(clients[0], clients[1:13])
            emit(phase="complete", failures=0)
            return
        t=time.perf_counter()
        upload(clients[0],100,200)
        emit(phase="large_upload",pages=200,seconds=round(time.perf_counter()-t,2))
        for i in range(100):
            upload(clients[0],i,10)
        data=clients[0].get(BASE+"/api/stats",timeout=15).json()
        if data["storage"]!="persistent" or data["total_documents"]!=101 or data["total_chunks"]<1200:
            raise ValueError(data)
        emit(phase="index",seconds=round(time.perf_counter()-t,2),stats=data)
        for session in clients[1:]:
            session.post(BASE+"/api/auth/login",json=credentials,timeout=20).raise_for_status()
        if len({c.cookies.get("folio_session") for c in clients})!=len(clients):
            raise ValueError("Expected distinct sessions")
        request(clients[0],"cached",0)
        request(clients[0],"answer",1)
        for n in (10,25,50,100):
            wave(clients[:n],n*10000)
        if os.getenv("FOLIO_SOAK")=="1":
            for minute in range(5):
                wave(clients[:10],2000000+minute*10000,rounds=60,pause=1,label=f"steady-{minute+1}")
        emit(phase="complete", failures=0)


if __name__=="__main__":
    main()
