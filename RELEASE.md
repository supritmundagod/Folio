# Folio launch guide

The local app is ready for a private rehearsal. No public hostname, hosting account, paid plan, payment processor or pilot participants are connected. The release owner still needs to make those choices. Keep a paid rollout separate from the research trial.

See the [internal security review and performance results](VERIFICATION.md) for the measured limits of the local build and the remaining release checks.

## Portable deployment

Use the existing single-worker Docker image. One process owns the search index, sessions, background jobs and temporary reviews. Keep one replica. A restart ends live reviews and sessions.

1. Choose an isolated host, a domain and a budget. Use a clean build context. Never publish the working tree or its history without checking for private PDFs, account databases, credentials and generated exports. The Docker build excludes the dataset and local storage.
2. On the host, set `FOLIO_HOST` to the canonical DNS name without a scheme or port. Set `RAG_PASSWORD` to a unique admin passphrase of at least 15 characters and `RAG_SECRET_KEY` to a long random session secret. Use the host's secret storage. Leave `FOLIO_BILLING` off. The admin login is `admin`. Members join by invitation.
3. Validate with `docker compose -f compose.hosted.yaml config --quiet`. After the host, DNS and costs are approved, run `docker compose -f compose.hosted.yaml up -d --build`. Only the Caddy gateway publishes ports 80 and 443. Check the HTTPS certificate, login and the public `/readyz` endpoint. Confirm that an unauthenticated request for `/api/stats` returns 401. Verify registration, member separation and sign-out from a second browser.
4. Use a private rehearsal before accepting uploads. Confirm memory and disk limits with representative PDFs, configure monitoring and rate limits at the gateway, define incident contacts and set a retention policy. The local tests cover neither public DNS nor the certificate path.
5. Before upgrades stop writes, save a consistent backup of the complete state volume and preserve the current image tag and secrets separately. Rehearse recovery into a new volume in isolation. Verify owner and member access, PDF pages, searches, reports, chats, feedback and device sync. Restore browser-only data separately. Do not remove the existing volume. To roll back, stop the new service and switch to the previous image with its compatible state backup.

`render.yaml` is an optional example for a single service with a paid persistent disk. Check cost, region and volume write permissions for UID 10001 before any approval. The [Render Blueprint reference](https://render.com/docs/blueprint-spec) and [persistent disk guide](https://render.com/docs/disks) cover the deployment settings. No provider resources have been provisioned.

## Billing rehearsal

- By default `FOLIO_BILLING=off`. Hosting and joining a review are included. Open **Account → Plan & billing** to check the current mode.
- For a disposable local server only, set `FOLIO_BILLING=demo` without a managed password or public host. Simulate a subscription, failed payment or cancellation. This controls new room creation. Joining, previously saved research and file reviews remain available.
- An optional Stripe sandbox adapter accepts `FOLIO_BILLING=stripe_test`, a test-only `STRIPE_SECRET_KEY`, a recurring test `STRIPE_PRICE_ID` and a `STRIPE_WEBHOOK_SECRET`. Configure the [customer portal](https://docs.stripe.com/api/customer_portal/sessions/create?lang=python) and the [checkout session](https://docs.stripe.com/api/checkout/sessions/create?lang=python) in a dedicated test account. For loopback use the app at 127.0.0.1 port 5000. For a private hosted test use the canonical HTTPS origin.
- Register `/api/stripe/events` for `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` and `invoice.payment_failed`. Review the [event signature instructions](https://docs.stripe.com/webhooks?lang=python). The server retrieves current subscriptions for the configured customer and price. Only active or trialing subscriptions grant hosting. A browser redirect never grants access.
- Verify the checkout amount and cadence, payment failure, cancellation, renewal, portal return, duplicate event handling and account separation with the real sandbox before integrating any paid plan. Tests use mocked provider responses. The app rejects live-mode configuration. No real card data is needed. A public paid release needs approved pricing, provider onboarding, live-mode implementation, billing support, refunds, tax and privacy review.

## Validation and independent review

From the project root use the backend virtual environment for Python tests and a Playwright-enabled environment for browser tests.

```text
npm ci --ignore-scripts
npm run build
npm test
python -m unittest discover -s tests
python tests/load_local.py
python tests/live_browser.py
docker build -t folio:hosted .
```

For the isolated restart rehearsal in PowerShell run the following command.

```powershell
Get-Content -Raw -Encoding UTF8 tests/container_smoke.py | docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges -i folio:hosted python -B -u -
```

The local load run checks synthetic data isolation with eight accounts and a deterministic encoder. The container run uses the bundled model, a single synthetic PDF and 40 warm repeated requests through four clients. Neither establishes capacity for other workloads.

Give an independent reviewer an isolated build and synthetic data. Ask for written findings on authentication, role enforcement, review access and expiry, upload handling, browser isolation, billing state, account recovery, backup restoration and sensitive log retention. Separately commission a representative load test on the chosen staging hardware with a mix of uploads, uncached searches, reading and live comments. Record concurrency, error rates, latency percentiles, peak memory, disk growth and recovery. Keep the date, image identifier, findings and retest evidence with the release decision.

## Real-user pilot

Use [the pilot protocol](PILOT.md) and `output/pdf/Folio-pilot-kit.zip`. The archive contains fictional case records, separate updates, participant tasks and facilitator-only answer keys. Give each participant only the designated task and its initial PDFs. The generator is `tools/pilot_kit.py` and uses ReportLab 5.1.3 in addition to the backend requirements. `data/pilot.csv` is a private blank scorecard. Run `python backend/pilot.py data/pilot.csv` for outcomes.

Recruitment, informed participation, the 14-day follow-up and willingness to pay require real people. No outcome or independent sign-off has been recorded.
