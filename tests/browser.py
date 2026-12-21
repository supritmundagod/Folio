"""Run against a disposable fixture by default. --real only reads local library PDFs."""
from contextlib import contextmanager
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
REAL = "--real" in sys.argv


def serve():
    import logging
    from werkzeug.serving import make_server
    from test_app import Encoder, Library, MemoryIndex, create_app, sample_pdf
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    with tempfile.TemporaryDirectory() as tmp:
        if REAL:
            library = Library()
        else:
            library = Library(tmp, model=Encoder(), collection=MemoryIndex())
            for name in ["Clustering.pdf", "Research.pdf", "Volume.pdf"]:
                path = Path(tmp) / name
                path.write_bytes(sample_pdf(f"{path.stem} describes clustering of similar data points."))
                library.ingest(path)
        server = make_server("127.0.0.1", 0, create_app(library,account_path=Path(tmp)/"test-owner.sqlite3"), threaded=True)
        print(f"http://127.0.0.1:{server.server_port}", flush=True)
        import threading
        worker = threading.Thread(target=server.serve_forever)
        worker.start()
        try:
            sys.stdin.readline()
        finally:
            server.shutdown()
            worker.join()
            library.close()


@contextmanager
def site():
    local = ROOT / "backend" / "venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    python = local if local.exists() else sys.executable
    env = dict(os.environ, OLLAMA_MODEL="", RAG_PASSWORD="", RAG_CONVERSATIONS_DB="",
               FOLIO_BILLING="demo" if os.getenv("TEST_BILLING")=="1" else "off",
               FOLIO_HOST="", RENDER_EXTERNAL_HOSTNAME="", RAG_HTTPS="")
    with subprocess.Popen([python, "-B", __file__, "--serve", *sys.argv[1:]], env=env,
                          stdout=subprocess.PIPE, stdin=subprocess.PIPE, text=True) as server:
        try:
            url = next(line.strip() for line in server.stdout if line.startswith("http://127.0.0.1:"))
            yield url
        finally:
            server.stdin.close()
            server.wait(timeout=15)


def sign_in(page, url, capture=None):
    # site() always uses a temporary account database, including for the read-only corpus run.
    page.goto(url)
    form = page.locator("#signin")
    form.wait_for()
    if capture:
        capture("access")
    phrase = "temporary browser test owner"
    page.locator("#username").fill("Morgan Lee")
    page.locator("#password").fill(phrase)
    if form.get_attribute("data-mode") == "setup":
        page.locator("#confirm").fill(phrase)
    page.locator("#signin [type=submit]").click()
    page.locator("#account").wait_for()


def check_saved_study(page, capture):
    from playwright.sync_api import expect
    page.get_by_role("link", name="Home", exact=True).click()
    page.locator(".ask-book").click()
    expect(page.locator(".study-tabs [aria-pressed=true]")).to_have_text("Ask")
    page.get_by_label("Close reader").click()
    page.locator(".jacket").click()
    expect(page.locator("#page")).to_be_enabled()
    if page.locator("#page").input_value()=="1":
        page.locator("#forward").click()
    span = page.locator(".textLayer span").first
    span.wait_for()
    span.evaluate("""e=>{const r=document.createRange();r.selectNodeContents(e);
        const s=window.getSelection();s.removeAllRanges();s.addRange(r)}""")
    page.get_by_role("button",name="Highlight mint").click()
    mark=page.locator('.ink-layer .ink-mint').first
    expect(mark).to_be_visible()
    def offset():
        return mark.evaluate("e=>e.getBoundingClientRect().width/e.parentElement.getBoundingClientRect().width")
    before = offset()
    page.locator("#zoom").click()
    expect(page.locator("#paper")).to_have_class("zoomed")
    expect(mark).to_be_visible()
    assert abs(offset()-before)<.002
    page.locator("#study-toggle").click()
    page.locator(".study-tabs").get_by_text("Marks").click()
    page.get_by_text("Edit highlight",exact=True).first.click()
    page.get_by_label("Your note").fill("Remember this definition")
    page.get_by_label("Choose rose").click()
    page.get_by_text("Save changes",exact=True).click()
    expect(page.locator(".mark-comment").first).to_have_text("Remember this definition")
    page.locator(".study-tabs").get_by_text("Ask",exact=True).click()
    new_chat=page.get_by_role("button",name="New chat",exact=True)
    expect(page.get_by_label("Saved conversations")).to_be_enabled()
    if new_chat.is_enabled():
        new_chat.click()
    page.locator("#study textarea").fill("Explain clustering in simple terms")
    page.locator("#study").get_by_role("button",name="Ask this PDF").click()
    page.locator("#study article details").first.wait_for()
    page.get_by_label("Close reader").click()
    page.reload()
    page.get_by_role("button", name="Chats", exact=True).click()
    page.locator(".dash-thread").first.wait_for()
    capture("personal")
    row=page.locator(".dash-thread").filter(has_text="Explain clustering in simple terms").first
    row.locator(".dash-row").click()
    expect(page.locator("#study article h3").first).to_have_text("Explain clustering in simple terms")
    expect(page.locator("#page")).to_have_value("2")
    expect(page.locator(".ink-layer .ink-rose").first).to_be_attached()
    page.get_by_label("Close reader").click()
    row.get_by_label("Delete conversation").click()
    page.get_by_role("button",name="Delete",exact=True).click()
    expect(row).to_have_count(0)


def check(page, url, width):
    from playwright.sync_api import expect
    page.set_default_timeout(15000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    output = ROOT / "data" / ("screenshots" if REAL else "test-screenshots")
    output.mkdir(parents=True, exist_ok=True)

    def capture(name):
        page.screenshot(path=output / f"{width}-{name}.png", animations="disabled")
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), name

    sign_in(page,url,capture)
    page.locator(".dash-lead").wait_for()
    capture("dashboard")
    if not REAL and width in (390,1440) and (ROOT / "frontend/static/build/workspace.js").exists():
        page.get_by_role("button", name="Open study guide").click()
        expect(page.locator(".study-tabs [aria-pressed=true]")).to_have_text("Guide")
        page.get_by_label("Close reader").click()
        page.locator(".desk-list .dash-row").filter(has_text="Clustering").first.click()
        expect(page.locator("#scope-label")).to_have_text("Clustering")
        page.get_by_label("Show all documents").click()
    page.get_by_role("link",name="Search",exact=True).click()
    page.locator(".book").first.wait_for()
    capture("home")
    page.locator("#account summary").click()
    capture("account")
    page.keyboard.press("Escape")
    page.locator("#quick-find").click()
    page.locator(".quick-results .quick-row").first.wait_for()
    capture("finder")
    page.keyboard.press("Escape")
    edge = page.locator("main").bounding_box()["x"]
    assert 10 <= edge <= width * .05, (width, edge)
    page.locator("#theme").click()
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")
    if width > 900:
        capture("dark")
    page.locator("#theme").click()
    page.locator("#options").click()
    page.get_by_text("Save options", exact=True).click()
    page.locator("#choose").click()
    page.locator(".choices input").first.check()
    page.get_by_text("Use selection (1)", exact=True).click()
    if not REAL and width == 1440:
        page.locator("#question").fill("regression")
        page.locator("#submit").click()
        page.get_by_text("No matching passages", exact=True).wait_for()
        page.get_by_role("button", name="Save search", exact=True).click()
        expect(page.locator("#pin-query")).to_have_attribute("aria-pressed", "true")
        page.locator("#pin-query").click()
    page.locator("#question").fill("What is machine learning?" if REAL else "What is clustering?")
    page.locator("#submit").click()
    page.locator(".citation").first.wait_for()
    page.get_by_role("button", name="Save search", exact=True).click()
    expect(page.locator("#pin-query")).to_have_attribute("aria-pressed","true")
    capture("results")
    page.locator(".save-passage").first.click()
    expect(page.locator(".save-passage").first).to_have_text("Saved")
    page.locator(".citation").first.click()
    page.locator("#page-image").wait_for()
    page.locator("#page-image").evaluate("img => img.decode()")
    page.locator("#bookmark-page").click()
    expect(page.locator("#bookmark-page")).to_have_class("icon is-saved")
    capture("reader")
    if (ROOT / "frontend/static/build/workspace.js").exists():
        page.locator("#study-toggle").click()
        page.locator("#study textarea").fill("What is machine learning?" if REAL else "What is clustering?")
        page.get_by_role("button", name="Ask this PDF").click()
        expect(page.locator("#study textarea")).to_have_value("")
        page.locator("#study article details").first.wait_for()
        capture("study")
        if not REAL:
            page.locator("#study").get_by_text("Find",exact=True).click()
            page.get_by_label("Find text in PDF").fill("clustering")
            expect(page.locator(".page-hit")).to_have_count(1)
            expect(page.locator(".textLayer")).to_contain_text("clustering")
            page.locator("#study").get_by_text("Guide", exact=True).click()
            page.get_by_role("button", name="Quiz me").click()
            expect(page.locator("#study article:visible").first).to_contain_text("_____")
            page.get_by_role("button", name="Reveal answer").first.click()
            expect(page.locator("#study article:visible strong").first).to_be_visible()
            capture("guide")
        page.get_by_role("button", name="Close study tools").click()
    page.locator("#zoom").click()
    expect(page.locator("#paper")).to_have_class("zoomed")
    page.locator("#zoom").click()
    expect(page.locator("#page")).to_be_enabled()
    if not REAL:
        expect(page.locator("#page")).to_have_value("2")
        slider = page.get_by_role("slider", name="Jump to page")
        slider.press("ArrowLeft")
        expect(page.locator("#page")).to_have_value("1")
        expect(page.locator("#page")).to_be_enabled()
        expect(slider).to_be_focused()
        slider.press("ArrowRight")
        expect(page.locator("#page")).to_have_value("2")
        expect(page.locator("#page")).to_be_enabled()
        page.locator("#back").click()
        expect(page.locator("#page")).to_have_value("1")
        expect(page.locator("#forward")).to_be_enabled()
    page.keyboard.press("Escape")
    with page.expect_download() as download:
        page.locator("#export").click()
        page.get_by_text("CSV", exact=True).click()
    assert b"Passage" in download.value.path().read_bytes()
    page.get_by_role("link", name="History", exact=True).click()
    page.locator("#queries .document").first.wait_for()
    if not page.locator("#insights").evaluate("details => details.open"):
        page.locator("#insights summary").click()
    capture("history")
    expect(page.locator("#pinned .document")).to_have_count(1)
    if not REAL and width == 1440:
        page.locator("#clear").click()
        page.locator("#panel").get_by_text("Clear history", exact=True).click()
        expect(page.locator("#queries .document")).to_have_count(0)
        page.get_by_role("link",name="Search",exact=True).click()
        page.locator("#options").click()
        page.locator("#panel select").select_option("10")
        page.get_by_text("Save options",exact=True).click()
        page.get_by_role("link",name="History",exact=True).click()
        page.reload()
        with page.expect_request("**/api/query/stream") as repeated:
            page.locator("#pinned .row-main").click()
        assert repeated.value.post_data_json["top_k"] == 5
        assert repeated.value.post_data_json["sources"] == ["Clustering.pdf"]
        page.locator(".citation").first.wait_for()
        expect(page.locator("#pin-query")).to_have_attribute("aria-pressed","true")
        expect(page.locator(".passage")).to_have_count(1)
    page.get_by_role("link", name="Library", exact=True).click()
    page.locator("#documents .document").first.wait_for()
    capture("library")
    if width >= 980:
        page.locator('#catalogue-head [data-sort="chunks"]').click()
        expect(page.locator("#sort")).to_have_value("chunks")
        page.locator('#catalogue-head [data-sort="chunks"]').click()
        expect(page.locator("#sort")).to_have_value("chunks-reverse")
        page.locator('#catalogue-head [data-sort="title"]').click()
    elif width <= 680:
        page.locator("#filter-toggle").click()
        page.locator("#status").select_option("ready")
        page.locator("#status").select_option("all")
        page.locator("#filter-toggle").click()
    if (ROOT / "frontend/static/build/compare.js").exists():
        page.locator("#compare").click()
        page.get_by_label("Comparison question").fill("What is machine learning?" if REAL else "What is clustering?")
        page.get_by_role("button",name="Compare",exact=True).click()
        expect(page.locator(".comparison article")).to_have_count(2)
        capture("compare")
        if width in (390,1440):
            expect(page.locator(".comparison article").first.locator("section summary").first).to_have_text("Cited passage")
            page.locator(".comparison .citation").first.click()
            page.locator("#page-image").wait_for()
            expect(page.locator(".textLayer .quoted").first).to_be_visible()
            page.keyboard.press("Escape")
            expect(page.locator(".comparison")).to_be_visible()
        page.keyboard.press("Escape")
    page.get_by_role("link", name="Notebook", exact=True).click()
    expect(page.locator(".entry")).to_have_count(2)
    passage = page.locator(".entry").filter(has=page.locator("blockquote")).first
    passage.get_by_text("Add note").click()
    page.get_by_label("Flashcard answer").fill(
        "A system improves at a task through experience." if REAL else "Group similar data points.")
    page.get_by_label("Your note").fill("Revisit the examples before class.")
    page.get_by_label("Tags, separated by commas").fill("Reading, Review, reading")
    page.get_by_text("Save changes", exact=True).click()
    page.reload()
    expect(page.locator(".entry .note-text")).to_have_text("Revisit the examples before class.")
    expect(page.locator(".tags button")).to_have_count(2)
    capture("notebook")
    page.get_by_text("Briefs",exact=True).click()
    page.get_by_label("Brief title").fill("Learning from examples")
    page.get_by_label("Introduction (optional)").fill("A reading list for the next seminar.")
    page.get_by_role("button",name="Move entry up").last.click()
    page.get_by_text("Save & preview",exact=True).click()
    expect(page.locator(".brief-sheet section")).to_have_count(2)
    expect(page.locator(".brief-sheet section").first).to_contain_text("Revisit the examples")
    capture("brief")
    with page.expect_download() as brief:
        page.get_by_text("Markdown", exact=True).click()
    text = brief.value.path().read_text(encoding="utf-8")
    assert text.startswith("# Learning from examples") and "next seminar" in text
    page.locator(".brief-cite").first.click()
    page.locator("#page-image").wait_for()
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    page.get_by_text("#review", exact=True).click()
    expect(page.locator(".entry")).to_have_count(1)
    with page.expect_download() as deck:
        page.get_by_text("Anki",exact=True).click()
    cards = deck.value.path().read_text(encoding="utf-8").splitlines()
    assert len(cards)==5 and cards[-1].endswith("reading review") and "Revisit the examples" in cards[-1]
    page.locator("#notebook").get_by_role("button", name="Review", exact=True).click()
    page.get_by_text("Reveal answer", exact=True).click()
    expect(page.locator(".study-back")).to_contain_text("Revisit the examples")
    expect(page.locator(".study-back .card-answer")).to_be_visible()
    capture("review")
    page.get_by_text("Review again", exact=True).click()
    page.get_by_text("Review missed cards", exact=True).click()
    page.get_by_text("Reveal answer", exact=True).click()
    page.get_by_text("Got it", exact=True).click()
    page.get_by_text("Finish", exact=True).click()
    with page.expect_download() as notes:
        page.locator("#notebook").get_by_text("Export", exact=True).click()
    exported = notes.value.path().read_text(encoding="utf-8")
    assert "Revisit the examples" in exported and exported.count("Source file") == 1 and "**Answer**" in exported
    page.get_by_role("link", name="Search", exact=True).click()
    expect(page.locator(".resume")).to_be_hidden()
    page.locator(".book").first.click()
    expect(page.locator("#page")).to_have_value("1")
    page.locator("#forward").click()
    expect(page.locator("#page")).to_be_enabled()
    expect(page.locator("#page")).to_have_value("2")
    page.keyboard.press("Escape")
    page.reload()
    page.locator(".resume-link").click()
    expect(page.locator("#page")).to_have_value("2")
    page.keyboard.press("Escape")
    page.get_by_role("link", name="Library", exact=True).click()
    if not REAL:
        pdf = page.request.get(url + "/api/pdf/Clustering.pdf").body()
        page.locator("[data-upload]").click()
        page.locator("input[type=file]").set_input_files(
            {"name": f"Added{width}.pdf", "mimeType": "application/pdf", "buffer": pdf})
        page.get_by_text("Done", exact=True).click()
        page.locator("#find").fill("Added")
        expect(page.locator("#documents .document")).to_have_count(1)
        def remove_added():
            if width <= 680:
                page.get_by_role("button", name=f"More actions for Added{width}", exact=True).click()
                page.get_by_role("button", name="Remove PDF", exact=True).click()
            else:
                page.get_by_role("button", name=f"Remove Added{width}", exact=True).click()
        remove_added()
        page.get_by_role("button", name="Remove", exact=True).click()
        expect(page.locator("#documents .document")).to_have_count(0)
        page.locator("#manage").click()
        page.get_by_text("Recently removed",exact=True).click()
        page.locator(".choices .actions").filter(has_text=f"Added{width}.pdf").get_by_role("button",name="Restore",exact=True).click()
        expect(page.locator("#documents .document")).to_have_count(1)
        page.locator("#manage").click()
        page.get_by_text("Backup & restore",exact=True).click()
        with page.expect_download() as backup:
            page.get_by_text("Download JSON",exact=True).click()
        payload = backup.value.path().read_bytes()
        assert b'folio.note.v1.' in payload
        assert b'folio.search.v1.' in payload and b'folio.brief.v1.' in payload
        if width == 1440:
            other = page.context.browser.new_context()
            try:
                restored = other.new_page()
                sign_in(restored,url + "/#library")
                restored.locator("#manage").click()
                restored.get_by_text("Backup & restore",exact=True).click()
                restored.locator("#panel input[type=file]").set_input_files(
                    {"name":"folio.json", "mimeType":"application/json", "buffer":payload})
                with restored.expect_navigation():
                    restored.get_by_text("Import missing items",exact=True).click()
                restored.get_by_role("link",name="Notebook",exact=True).click()
                expect(restored.locator(".entry .note-text")).to_have_text("Revisit the examples before class.")
                expect(restored.locator(".entry .review-date")).to_have_count(1)
                restored.get_by_text("Briefs",exact=True).click()
                restored.get_by_text("Learning from examples",exact=True).click()
                expect(restored.locator(".brief-sheet")).to_contain_text("Revisit the examples")
                restored.keyboard.press("Escape")
                restored.get_by_role("link", name="History",exact=True).click()
                expect(restored.locator("#pinned .document")).to_have_count(1)
            finally:
                other.close()
        page.keyboard.press("Escape")
        remove_added()
        page.get_by_role("button", name="Remove", exact=True).click()
        expect(page.locator("#documents .document")).to_have_count(0)
        page.locator("#find").fill("")
    page.get_by_role("button", name="Grid view").click()
    page.locator("#documents .star").first.click()
    page.reload()
    expect(page.locator("#documents.grid .star").first).to_have_attribute("aria-pressed", "true")
    capture("grid")
    group = page.get_by_label("Filter by collection")
    group.select_option(label="Starred")
    expect(page.locator("#documents .document")).to_have_count(1)
    page.get_by_role("button", name="List view").click()
    page.get_by_role("button", name="New collection", exact=True).click()
    page.get_by_label("Collection name").fill("Exam prep")
    page.locator(".choices input").first.check()
    page.locator(".choices input").nth(1).check()
    page.get_by_text("Save collection (2)", exact=True).click()
    expect(page.locator("#documents .document")).to_have_count(2)
    page.reload()
    page.get_by_role("link", name="Search", exact=True).click()
    if width < 980:
        page.locator(".open-groups").click()
    page.locator(".group-link:visible").filter(has_text="Exam prep").click()
    expect(page.locator("#scope-label")).to_have_text("Exam prep")
    expect(page.locator("#books .book")).to_have_count(2)
    if not REAL:
        page.locator("#question").fill("What is clustering?")
        page.locator("#submit").click()
        sources = page.get_by_label("Filter passages by document")
        expect(sources.locator("option")).to_have_count(3)
        sources.select_option(index=2)
        expect(page.locator(".passage:visible")).to_have_count(1)
        sources.select_option(index=0)
        expect(page.locator(".passage:visible")).to_have_count(2)
        page.locator("#reset").click()
    page.get_by_role("link", name="Library", exact=True).click()
    group.select_option(label="Exam prep")
    page.get_by_role("button", name="Edit collection", exact=True).click()
    page.get_by_text("Delete collection", exact=True).click()
    page.get_by_role("button", name="Delete", exact=True).click()
    expect(group.locator("option").filter(has_text="Exam prep")).to_have_count(0)
    if not REAL and width in (390,1440) and (ROOT / "frontend/static/build/workspace.js").exists():
        check_saved_study(page,capture)
    page.locator("#account summary").click()
    page.locator("#logout").click()
    page.get_by_text("Sign in",exact=True).wait_for()
    assert page.request.get(url+"/api/stats").status == 401
    assert not errors, errors
    print(f"Passed at {width}px")


if __name__ == "__main__":
    if "--serve" in sys.argv:
        serve()
    else:
        from playwright.sync_api import sync_playwright
        with site() as address, sync_playwright() as playwright:
            engine = os.getenv("BROWSER_ENGINE", "chromium")
            if engine not in ("chromium", "firefox", "webkit"):
                raise ValueError("Unsupported browser engine")
            browser = getattr(playwright, engine).launch(
                channel=os.getenv("BROWSER_CHANNEL") if engine == "chromium" else None, headless=True)
            try:
                for width, height in [(1440, 960), (390, 844), (768, 1024), (320, 720), (1366, 768)]:
                    context = browser.new_context(viewport={"width":width,"height":height})
                    check(context.new_page(), address, width)
                    context.close()
            finally:
                browser.close()
