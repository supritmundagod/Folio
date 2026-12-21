"""Exercise invite-only accounts with disposable profiles and a temporary host."""
import os
import fitz

from playwright.sync_api import expect, sync_playwright
import browser as suite


def first_search(page, url):
    # The same passage moves when a page is inserted into a new PDF edition.
    def pdf(number):
        with fitz.open() as doc:
            for _ in range(number):
                sheet=doc.new_page()
            sheet.insert_text((36,52),"Clustering is a way to group similar data points together.")
            return doc.tobytes()
    page.get_by_role("button",name="Add your first PDF",exact=True).click()
    page.locator("#panel input[type=file]").set_input_files(
        {"name":"First.pdf","mimeType":"application/pdf","buffer":pdf(2)})
    page.locator("#panel").get_by_role("button",name="Search this PDF").click()
    page.locator("#question").fill("What is clustering?")
    page.locator("#submit").click()
    page.locator(".citation").first.wait_for()
    page.get_by_role("button",name="Research",exact=True).click()
    page.get_by_role("button",name="Build report").click()
    page.get_by_role("button",name="Save report",exact=True).click()
    expect(page.locator("#panel-title")).to_have_text("Saved report")
    assert page.request.post(url+"/api/pdf/remove",data={"filename":"First.pdf"}).ok
    assert page.request.post(url+"/api/upload",headers={"X-Requested-With":"PDFSearch"},
        multipart={"file":{"name":"First.pdf","mimeType":"application/pdf","buffer":pdf(3)}}).ok
    page.locator(".citation-audit > summary").click()
    page.locator(".citation-audit details > summary").first.click()
    expect(page.locator(".citation-audit")).to_contain_text("Saved page 2")
    page.get_by_role("button",name="Open current page 3").click()
    expect(page.locator("#page")).to_have_value("3")
    page.get_by_role("button",name="Close reader").click()
    page.keyboard.press("Escape")


def check(browser, url, width):
    errors = []
    page = browser.new_page(viewport={"width":width,"height":860})
    page.set_default_timeout(10000)
    page.on("pageerror",lambda error:errors.append(str(error)))
    suite.sign_in(page,url)
    name = "Member "+str(width)
    password = "only for disposable browser checks"

    def capture(label):
        root = suite.ROOT/"data"/"test-screenshots"
        root.mkdir(exist_ok=True, parents=True)
        page.screenshot(path=root/f"{width}-{label}.png",animations="disabled")
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        assert page.evaluate("Array.from(document.querySelectorAll('dialog[open]')).every(d=>d.scrollWidth<=d.clientWidth+1)")

    def account_action(selector):
        page.locator("#account summary").click()
        page.locator(selector).click()

    page.evaluate("localStorage.setItem('folio.preferences', JSON.stringify({count:15,answer:true,threshold:0.35}))")
    account_action("#manage-people")
    page.get_by_label("Invite username").fill(name)
    page.get_by_role("button",name="Create invite").click()
    code = page.get_by_label("Invitation code").input_value()
    assert code
    page.get_by_role("button",name="Done",exact=True).click()
    capture("members")
    page.keyboard.press("Escape")
    account_action("#logout")
    page.get_by_role("button",name="Use invitation").click()
    capture("join")
    page.locator("#username").fill(name)
    page.locator("#invite-code").fill(code)
    page.locator("#password").fill(password)
    page.locator("#confirm").fill(password)
    page.locator("#signin [type=submit]").click()
    expect(page.locator(".owner-name")).to_have_text(name)
    expect(page.locator("#manage-people")).to_have_count(0)
    expect(page.locator("#overview")).to_contain_text("Start with a PDF")
    assert page.evaluate("folioStore.getItem('folio.preferences')") is None
    page.evaluate("folioStore.setItem('folio.preferences', JSON.stringify({count:3,answer:true,threshold:0.2}))")
    page.get_by_role("link",name="Library",exact=True).click()
    expect(page.locator("#documents .document")).to_have_count(0)
    capture("member-home")
    first_search(page,url)
    account_action("#logout")
    page.locator("#signin").wait_for()
    suite.sign_in(page,url)
    page.locator("#overview").wait_for(state="attached")
    expect(page.locator("#overview")).to_contain_text("3 indexed PDFs")
    assert page.evaluate("JSON.parse(folioStore.getItem('folio.preferences')).count")==15
    other = browser.new_page()
    other.goto(url)
    other.locator("#username").fill(name)
    other.locator("#password").fill(password)
    other.locator("#signin [type=submit]").click()
    expect(other.locator(".owner-name")).to_have_text(name)
    account_action("#manage-people")
    row=page.locator(".member-row").filter(has_text=name)
    page.once("dialog",lambda d:d.accept())
    row.get_by_role("button",name="Pause access").click()
    expect(row).to_contain_text("Access paused")
    assert other.request.get(url+"/api/stats").status==401
    row.get_by_role("button",name="Resume access").click()
    expect(row).to_contain_text("Active")
    assert other.request.get(url+"/api/stats").status==401
    other.close()
    page.close()
    assert not errors,errors


if __name__=="__main__":
    if suite.REAL:
        raise SystemExit("Use the disposable site only.")
    with suite.site() as url, sync_playwright() as engine:
        browser=engine.chromium.launch(channel=os.getenv("BROWSER_CHANNEL"),headless=True)
        try:
            for width in (1440,390,320):
                check(browser,url,width)
                print(f"Accounts passed at {width}px")
        finally:
            browser.close()
