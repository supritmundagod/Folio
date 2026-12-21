"""Two disposable signed-in users review one answer. No external invitations or charges."""
import os

from playwright.sync_api import sync_playwright, expect

import browser as suite


def hit(page, label):
    page.get_by_role("button", name=label, exact=True).click()


def menu(page, label):
    page.locator("#account summary").click()
    hit(page, label)


def check(browser, url, width):
    host, reviewer = [browser.new_page(viewport={"width":width,"height":860}) for _ in range(2)]
    errors = []
    for page in (host, reviewer):
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.set_default_timeout(15000)
    suite.sign_in(host, url)
    host.locator(".dash-lead").wait_for()
    menu(host, "Plan & billing")
    if host.get_by_text("Local billing simulation",exact=True).is_visible() is False:
        host.get_by_text("Local billing simulation",exact=True).wait_for()
    if host.get_by_role("button",name="Simulate cancellation").count():
        hit(host,"Simulate cancellation")
    hit(host,"Simulate subscription")
    expect(host.locator("#panel")).to_contain_text("Status · active")
    host.keyboard.press("Escape")
    name = "Reviewer "+str(width)
    invitation = host.request.post(url+"/api/auth/members",data=dict(username=name)).json()
    assert reviewer.request.post(url+"/api/auth/join",data=dict(username=name,code=invitation["code"],
                                  password="only for a disposable test")).ok
    reviewer.goto(url)
    reviewer.locator(".dash-lead").wait_for()
    host.get_by_role("link",name="Search",exact=True).click()
    host.locator("#question").fill("What is clustering?")
    host.locator("#submit").click()
    host.locator(".citation").first.wait_for()
    for label in ("Research","Build report","Save report"):
        hit(host,label)
    host.locator(".peer-panel > summary").click()
    host.get_by_label("Answer for peer review").select_option("0")
    hit(host,"Start live review")
    hit(host,"Create invitation")
    code = host.locator(".live-access input").input_value()
    menu(reviewer,"Live reviews")
    reviewer.get_by_label("One-time review code").fill(code)
    hit(reviewer,"Join review")
    expect(host.locator(".live-review")).to_contain_text("Reviewer joined")
    expect(reviewer.locator(".peer-text details")).to_have_count(1)
    reviewer.get_by_label("Review opinion").select_option("partial")
    reviewer.get_by_label("Comment on this answer").fill("Check the definition on page two.")
    hit(reviewer,"Send comment")
    expect(host.locator(".live-log")).to_contain_text("Check the definition", timeout=16000)
    host.get_by_label("Comment on this answer").fill("I checked the original page.")
    hit(host,"Send comment")
    expect(reviewer.locator(".live-log")).to_contain_text("I checked the original", timeout=16000)
    output = suite.ROOT / "data" / "test-screenshots"
    output.mkdir(parents=True,exist_ok=True)
    reviewer.screenshot(path=output/f"{width}-live.png",animations="disabled")
    assert reviewer.evaluate("document.querySelector('dialog[open]').scrollWidth<=document.querySelector('dialog[open]').clientWidth+1")
    with reviewer.expect_download() as download:
        hit(reviewer,"Save transcript")
    assert b"Check the definition" in download.value.path().read_bytes()
    hit(host,"End review")
    hit(host,"End for both people")
    expect(reviewer.locator("#panel")).to_contain_text("This review has ended",timeout=16000)
    assert not reviewer.request.get(url+"/api/reports").json()["reports"]
    assert not errors,errors
    host.close()
    reviewer.close()


if __name__ == "__main__":
    if suite.REAL:
        raise SystemExit("Requires the disposable library")
    os.environ["TEST_BILLING"]="1"
    with suite.site() as url, sync_playwright() as engine:
        browser=engine.chromium.launch(channel=os.getenv("BROWSER_CHANNEL"),headless=True)
        try:
            for width in (1440,320):
                check(browser,url,width)
                print(f"Live review and demo subscription passed at {width}px")
        finally:
            browser.close()
