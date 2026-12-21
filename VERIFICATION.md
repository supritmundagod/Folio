# Folio verification, 21 December 2026

**Decision**  Continue private testing. Public capacity and independent security sign-off remain open. This review used disposable data on the local development machine. No public service was tested.

## Defensive checks

- The backend suite passed 61 tests with persistent Chroma tests enabled. It covers owner setup, login throttling, cookie revocation, account boundaries, password changes, invitation lifecycle, room access, private reports, restart and upload handling.
- New checks exercise rejection of cross-site changes, private response headers, the single-file upload rule, multipart limits, removal of expired session history, index initialization, catalog consistency and cache invalidation. The server now limits forms to eight parts and sets a 128 KiB form memory limit while retaining the 50 MiB PDF limit. Session cleanup runs when an expired session is accessed or a session is removed.
- The frontend build and 30 frontend tests passed. Chrome ran search, reading, comparison, sync, review exchange, projects, demo billing and account workflows on desktop and small screens. The first 320 px account check timed out on an invitation. Account menu actions now stay disabled until their handlers are installed. The account workflow passed again at 1440, 390 and 320 px.
- The restarted local app returned 200 for readiness and 401 for unauthenticated access to devices, reports, billing and rooms. The browser policy restricts script loading to the same origin. Inline CSS remains enabled. See [Flask's security guidance](https://flask.palletsprojects.com/en/stable/web-security/) and the [OWASP upload checklist](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).
- Updated [Werkzeug](https://pypi.org/project/Werkzeug/3.1.9/) to 3.1.9, [Pillow](https://pypi.org/project/Pillow/13.0.0/) to 13.0.0 and [PyTorch](https://pypi.org/project/torch/2.13.0/) to 2.13.0. Local and image dependency consistency checks passed. npm audit reported zero vulnerabilities. The Python advisory check covered direct pins in `backend/requirements.txt` and Gunicorn. It did not cover all transitive packages or operating system layers.
- **Open dependency review.** [PyPI metadata for ChromaDB 1.5.9](https://pypi.org/pypi/chromadb/1.5.9/json) returned eight active records with no fixed versions listed. Some may overlap. Folio uses an embedded `PersistentClient` in `backend/retrieval.py`. The hosted Compose file exposes only the gateway. A reviewer still needs to assess applicability to the embedded use case and confirm remediation before a public release. No other checked direct pin returned an active entry.

## Local HTTP workload

The [test script](tests/performance.py) uses a non-root Linux container with only loopback networking, four CPUs and 4 GiB RAM. The driver and server share that allowance. Gunicorn runs one worker with four threads. The image uses a CPU MiniLM encoder, persistent Chroma and SQLite. The driver uploads 100 ten-page PDFs and one 200-page PDF, then checks for 101 documents and 1,200 or more chunks. All runs produced 1,200 chunks.

After separate logins and warm-up, each concurrent client sends ten sequential requests without pauses. Each wave uses distinct authenticated sessions on one account. Traffic consists of 30% repeated searches, 20% new searches, 10% searches scoped to one PDF, 10% extractive answers, 20% library listings and 10% empty report listings. The ten topics and templated questions have substantial text overlap. The script checks HTTP status and response content, including the requested source on scoped searches. It stops on the first failure.

The app now scans the PDF inventory once per listing, avoids unnecessary copies for unfiltered searches and caches tokenized text within each library. Index changes invalidate that cache. The intermediate image included these changes before dependency upgrades. The final image includes both sets of changes and the account menu fix.

### Burst results

Each run completed 1,850 measured requests with zero failures. The table gives p95 response times in milliseconds. In each wave at least 95% of measured requests finished within the listed time. Rates are requests per second.

| Sessions | Requests per run | Baseline | Intermediate | Final A | Final B | Final rates A / B |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 100 | 320.1 | 234.2 | 310.7 | 256.8 | 65.5 / 71.4 |
| 25 | 250 | 507.7 | 561.2 | 488.1 | 515 | 71 / 72.6 |
| 50 | 500 | 1242.5 | 785.1 | 804.2 | 830.6 | 75.3 / 76.8 |
| 100 | 1000 | 1331.5 | 1258.4 | 1994.9 | 1256.6 | 67.5 / 88.4 |

At 50 sessions both final runs had p95 below 0.84 seconds. At 100 sessions p95 varied from 1.26 to 1.99 seconds, spanning the baseline. This is too variable to claim a consistent improvement at peak load. Compare both final runs, including the slower one.

| Operation at 100 sessions | Final A p95 (ms) | Final B p95 (ms) |
| --- | ---: | ---: |
| Repeated search | 1893.6 | 1236.3 |
| New search | 2036.2 | 1336.1 |
| Single-PDF search | 1991.2 | 1229.8 |
| Extractive answer | 2169.9 | 1317.6 |
| Library list | 1902.7 | 1244.3 |
| Report list | 1983 | 1224.9 |

The final runs averaged 1.81 and 1.83 CPU cores during their 100-session waves. Peak container memory reached 569.4 and 562.1 MiB respectively, including the driver and file cache. Full fixture creation and indexing took 38.25 and 31.13 seconds, compared with 29.67 seconds on the baseline. The single 200-page upload took 4.93 and 4.54 seconds including document generation. The timing differences could reflect host load or software changes. These runs do not isolate the cause.

### Sustained traffic, account isolation and recovery

- On the **intermediate image**, ten clients paused one second after each request. They completed 3,000 requests over 312 seconds without failure. The five consecutive windows had p95 times of 69.7, 66.4, 125.3, 128.3 and 158.5 ms. Memory rose from 546.7 to 557.3 MiB. The patched image build shared the host during this test. A longer test on a dedicated host is needed to assess drift.
- On the **final image**, 12 invited accounts each uploaded a one-page PDF called `Study.pdf` containing a distinct marker. Across 300 searches from these concurrent clients, every returned row matched the expected account's marker. Median latency was 84.3 ms and p95 was 169.3 ms. A separate lightweight test using eight accounts and a simulated encoder passed 200 requests.
- In a separate restart test on the final image, anonymous access to statistics was denied. Four clients completed 40 repeated warm searches against a single PDF with p95 of 13 ms. The original PDF was retrieved after restarting Gunicorn in the same container. This checks process restart only. Disaster recovery and a full volume restore need separate testing.

## What still needs verification

The process stores up to 128 active sessions. Creating another beyond that evicts the oldest one. Each opened member library also keeps an index open for the life of the process. The 100-session numbers cannot be extrapolated to 100 separate libraries or multiple replicas. A restart ends sessions and live rooms. The current deployment should keep one worker and one replica.

Before accepting external customer data, have an independent reviewer check the remaining advisory records, transitive dependencies, image layers, session and sharing boundaries, file processing, backup restoration and operational configuration. Record findings and retests against the release image. See the [launch checklist](RELEASE.md).

For capacity planning, repeat on the intended hardware with an external load driver, TLS, representative library sizes, distinct accounts, simultaneous uploads, document reads and live comments. Measure queue delay, latency by operation, error rate, memory per opened library, disk growth and recovery over several hours. Run OCR and model-based generation separately if enabled. Define acceptable latencies and failure rates against the target workload before offering a service guarantee.

## Reproduce locally in PowerShell

Use Docker Desktop with Linux containers and cgroup v2. Building downloads packages and model files. The tests run without network access and discard their storage. Remove `--env FOLIO_SOAK=1` to run only the burst test.

```powershell
docker build -t folio:verified .
$path = (Resolve-Path tests).Path
$limits = @('--rm', '--network', 'none', '--memory', '4g', '--cpus', '4', '--pids-limit', '512',
            '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
            '--mount', "type=bind,source=$path,target=/suite,readonly")
docker run @limits --env FOLIO_SOAK=1 folio:verified python -B -u /suite/performance.py
docker run @limits --env FOLIO_PRIVATE=1 folio:verified python -B -u /suite/performance.py
Get-Content -Raw -Encoding UTF8 tests/container_smoke.py | docker run @limits -i folio:verified python -B -u -
```

[Recorded measurements](verification-2026-12-21.json) include image identifiers, request counts, percentiles and resource samples. Rebuilds can differ as base images, models and indirect dependencies change.
