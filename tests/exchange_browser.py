"""Device synchronization and offline review exchange using disposable profiles."""
import json
import os

from playwright.sync_api import expect, sync_playwright

import browser as suite


def hit(page, name):
    page.get_by_role("button", name=name, exact=True).click()


def preview(page):
    page.get_by_role("link", name="Library", exact=True).click()
    page.locator("#manage").click()
    hit(page, "Device sync")
    hit(page, "Preview changes")
    page.locator(".device-preview > p").first.wait_for()


def capture(page, label):
    output = suite.ROOT / "data" / "test-screenshots"
    output.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=output/f"{page.viewport_size['width']}-{label}.png", animations="disabled")
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    assert page.evaluate("document.querySelector('dialog[open]').scrollWidth<=document.querySelector('dialog[open]').clientWidth+1")


def devices(first, second):
    first.evaluate("""()=>folioStore.setItem('folio.note.v1.test',JSON.stringify({
        id:'test',source_pdf:'Research.pdf',prompt:'Question?',note:'Original',time:1,
        chunk_text:'',page:1,version:'test',tags:[]
    }))""")
    preview(first)
    hit(first, "Enable device sync")
    expect(first.locator("#panel")).not_to_be_visible()
    preview(second)
    with second.expect_navigation():
        hit(second, "Enable device sync")
    second.locator("#manage").wait_for()
    assert second.evaluate("JSON.parse(folioStore.getItem('folio.note.v1.test')).note") == "Original"
    edit = """note=>{
        const key='folio.note.v1.test';
        folioStore.setItem(key, JSON.stringify({...JSON.parse(folioStore.getItem(key)),note}));
    }"""
    def change(page, value):
        with page.expect_response(lambda r: r.url.endswith('/workspace/devices') and r.request.method=='POST') as saved:
            page.evaluate(edit, value)
        assert saved.value.ok
    change(first, "Mine")
    second.evaluate(edit, "Theirs")
    preview(second)
    expect(second.locator(".device-sync .warn")).to_contain_text("1 conflict.")
    capture(second, "device-conflict")
    expect(second.get_by_role("button", name="Sync now")).to_be_disabled()
    second.get_by_label("Resolve note").select_option("browser")
    hit(second, "Sync now")
    expect(second.locator("#panel")).not_to_be_visible()
    first.reload()
    first.locator("#documents .document").first.wait_for()
    first.get_by_role("link",name="Notebook",exact=True).click()
    expect(first.locator(".notes .entry")).to_contain_text("Theirs")
    preview(first)
    first.get_by_text("Remove synced data", exact=True).click()
    hit(first, "Delete server copy")
    expect(first.locator("#panel")).not_to_be_visible()
    assert first.evaluate("folioStore.getItem('folio.devices.v1')") is None
    second.reload()
    preview(second)
    expect(second.locator(".device-preview")).to_contain_text("reset")
    hit(second, "Disconnect this browser")
    expect(second.locator("#panel")).not_to_be_visible()
    assert second.evaluate("folioStore.getItem('folio.note.v1.test')") is not None


def exchange(first, second):
    first.get_by_role("link", name="Search", exact=True).click()
    first.locator("#question").fill("What is clustering?")
    first.locator("#submit").click()
    first.locator(".citation").first.wait_for()
    hit(first, "Research")
    hit(first, "Build report")
    hit(first, "Save report")
    expect(first.locator("#panel-title")).to_have_text("Saved report")
    first.locator(".claim-panel > summary").click()
    first.locator(".claim-list summary").first.click()
    expect(first.locator(".claim-list blockquote").first).to_be_visible()
    capture(first, "coverage")
    first.locator(".claim-panel > summary").click()
    first.locator(".peer-panel > summary").click()
    first.get_by_label("Answer for peer review").select_option("0")
    with first.expect_download() as request:
        hit(first, "Download request")
    packet = request.value.path().read_bytes()
    assert len(json.loads(packet)["quotes"]) == 1
    second.get_by_role("link", name="History", exact=True).click()
    hit(second, "Saved reports")
    second.locator(".report-archive input[type=file]").set_input_files(
        {"name":"review.json", "mimeType":"application/json", "buffer":packet})
    second.get_by_label("Name or initials").fill("Alex")
    second.get_by_label("Peer verdict").select_option("partial")
    second.get_by_label("Feedback", exact=True).fill("Please verify this definition.")
    capture(second, "peer-review")
    with second.expect_download() as reply:
        hit(second, "Download feedback")
    first.locator(".peer-panel input[type=file]").set_input_files(
        {"name":"reply.json", "mimeType":"application/json", "buffer":reply.value.path().read_bytes()})
    hit(first, "Import feedback")
    expect(first.locator(".peer-list")).to_contain_text("Alex")
    expect(first.locator(".review-progress")).to_contain_text("0 of 4")
    first.keyboard.press("Escape")
    first.get_by_role("link", name="History", exact=True).click()
    hit(first, "Saved reports")
    first.locator(".report-name").first.click()
    first.locator(".peer-panel > summary").click()
    expect(first.locator(".peer-list")).to_contain_text("Please verify")
    hit(first, "Remove feedback")
    hit(first, "Confirm removal")
    expect(first.locator(".peer-comment")).to_have_count(0)


if __name__ == "__main__":
    if suite.REAL:
        raise SystemExit("Disposable fixtures only")
    with suite.site() as url, sync_playwright() as engine:
        browser = engine.chromium.launch(channel=os.getenv("BROWSER_CHANNEL"), headless=True)
        try:
            for width in (1440, 320):
                errors = []
                pages = [browser.new_page(viewport={"width":width,"height":880}) for _ in range(2)]
                for page in pages:
                    page.on("pageerror", lambda error: errors.append(str(error)))
                    page.set_default_timeout(12000)
                    suite.sign_in(page, url)
                    page.locator(".dash-lead").wait_for()
                devices(*pages)
                print(f"Device sync passed at {width}px")
                exchange(*pages)
                print(f"Review exchange passed at {width}px")
                assert not errors, errors
                for page in pages:
                    page.close()
        finally:
            browser.close()
