"""Check project scope, saved research and spaced practice with disposable browser data."""
import os
from playwright.sync_api import expect, sync_playwright

import browser as suite


def check(page, url, width):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(10000)
    suite.sign_in(page, url)
    page.locator(".dash-lead").wait_for()
    page.evaluate("""() => {
        const store=(id,source_pdf,prompt,extra={})=>{
            localStorage.setItem('folio.note.v1.'+id, JSON.stringify({
                id,source_pdf,prompt,note:'Example '+id,chunk_text:'A passage',page:1,
                time:Date.now(),version:'old',tags:[],...extra
            }));
        };
        store('one','Clustering.pdf','Which points belong together?',{difficulty:1,due:1});
        store('two','Research.pdf','What makes a good sample?');
        store('other','Volume.pdf','Unrelated question',{difficulty:3,due:1});
    }""")
    page.evaluate("""() => {
        for (const [id, sources] of [['a',['Research.pdf']],['b',['Volume.pdf','Research.pdf']],['c',[]]]) {
            localStorage.setItem('folio.search.v1.'+id,JSON.stringify({
                id,question:'Saved question '+id,time:Date.now(),sources,top_k:5,
                similarity_threshold:0.3,generate_answer:false
            }));
        }
    }""")
    page.reload()
    output = suite.ROOT / "data" / "test-screenshots"
    output.mkdir(parents=True, exist_ok=True)

    def hit(name):
        page.get_by_role("button", name=name, exact=True).click()

    def go_home():
        page.get_by_role("link", name="Home", exact=True).click()

    def capture(name):
        page.screenshot(path=output/f"{width}-{name}.png", animations="disabled", full_page=True)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), name

    title = "Comparing clustering methods and research designs"
    question = f"What is clustering in sample {width}?"
    picker = page.get_by_label("Home project")
    hit("New project")
    page.get_by_label("Project name").fill(title)
    page.get_by_label("Research question", exact=True).fill(question)
    for name in ("Clustering", "Research"):
        page.locator("#panel .choices").get_by_text(name, exact=True).click()
    hit("Save project (2)")
    expect(page.locator(".project-question")).to_have_text(question)
    page.reload()
    expect(picker.locator("option:checked")).to_have_text(title)
    expect(page.locator(".dash-rail")).to_contain_text("Revisit a missed card")
    expect(page.locator(".dash-review")).to_contain_text("2 cards due")
    expect(page.locator(".project-sources .dash-row")).to_have_count(2)
    expect(page.locator(".project-sources")).to_contain_text("Research")
    expect(page.locator(".project-sources")).not_to_contain_text("Volume")
    expect(page.locator(".project-sources .source-counts").first).to_have_text("1 entry · 1 card")
    capture("project")
    hit("Searches")
    expect(page.locator(".desk-list:visible .dash-row")).to_have_count(1)
    expect(page.locator(".desk-list:visible")).to_contain_text("Saved question a")
    hit("Search project")
    expect(page.locator("#scope-label")).to_have_text(title)
    expect(page.locator("#question")).to_have_value(question)
    go_home()
    hit("Project notes")
    entries = page.locator(".notes .entry")
    expect(entries).to_have_count(2)
    expect(page.locator(".notes")).not_to_contain_text("Unrelated")
    expect(page.locator("#note-refine")).to_be_visible()
    capture("project-notes")
    page.locator("#note-refine").get_by_text("Reset", exact=True).click()
    expect(entries).to_have_count(3)
    go_home()
    hit("Review now")
    expect(page.locator("#panel .prompt")).to_have_text("Which points belong together?")
    for rating in ("Got it", "Review again"):
        hit("Reveal answer")
        hit(rating)
    hit("Finish")
    expect(page.locator(".dash-review")).to_contain_text("All caught up")
    assert page.evaluate("JSON.parse(localStorage.getItem('folio.note.v1.two')).difficulty") == 1
    hit("Reports")
    hit("New report")
    expect(page.get_by_label("Research question", exact=True)).to_have_value(question)
    expect(page.locator(".research-report input:checked")).to_have_count(2)
    hit("Build report")
    hit("Save report")
    expect(page.locator("#panel-title")).to_have_text("Saved report")
    page.keyboard.press("Escape")
    report = page.locator(".desk-list .dash-row").filter(has_text=question)
    expect(report).to_be_visible()
    report.click()
    expect(page.locator(".report-date")).to_be_visible()
    page.keyboard.press("Escape")
    hit("Edit project")
    page.locator("#panel .choices").get_by_text("Research", exact=True).click()
    hit("Save project (1)")
    expect(page.locator(".desk-list:visible")).to_contain_text("No reports")
    expect(report).to_have_count(0)
    hit("Notes")
    expect(page.locator(".desk-list:visible .dash-row")).to_have_count(1)
    picker.select_option("")
    expect(page.locator(".desk-list:visible .dash-row")).to_have_count(3)
    picker.select_option(label=title)
    if width == 1440:
        hit("Edit project")
        other = page.context.new_page()
        other.goto(url)
        other.locator(".dash-lead").wait_for()
        other.evaluate("""() => {
            const key='folio.collections.v1';
            const saved=JSON.parse(localStorage.getItem(key));
            saved.saved[0].goal='A different question';
            saved.saved[0].names.push('Offline.pdf');
            localStorage.setItem(key,JSON.stringify(saved));
        }""")
        expect(page.locator(".project-question")).to_have_text("A different question")
        hit("Save project (1)")
        expect(page.locator("#panel .warn")).to_contain_text("changed in another tab")
        page.keyboard.press("Escape")
        other.close()
        hit("Edit project")
        expect(page.locator("#panel .choices")).to_contain_text("Offline.pdf (unavailable)")
        hit("Save project (2)")
        expect(page.locator(".project-bar .warn")).to_contain_text("1 PDF is unavailable")
        hit("Search project")
        expect(page.locator("#question")).to_have_value("A different question")
        expect(page.locator("#books .book")).to_have_count(1)
        go_home()
    hit("Edit project")
    hit("Delete project")
    hit("Delete")
    expect(picker).to_have_value("")
    expect(picker.locator("option")).to_have_count(1)
    expect(page.locator(".dash-book")).to_have_count(2)
    assert not errors, errors


if __name__ == "__main__":
    if suite.REAL:
        raise SystemExit("This suite requires the disposable library.")
    with suite.site() as url, sync_playwright() as engine:
        browser = engine.chromium.launch(channel=os.getenv("BROWSER_CHANNEL"), headless=True)
        try:
            for width in (1440, 390, 320):
                context = browser.new_context(viewport={"width": width, "height": 880})
                check(context.new_page(), url, width)
                context.close()
                print(f"Projects passed at {width}px")
        finally:
            browser.close()
