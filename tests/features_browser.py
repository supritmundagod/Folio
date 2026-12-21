"""End-to-end tests for the research and reading tools with isolated data."""
import json
from pathlib import Path

import fitz
from playwright.sync_api import expect, sync_playwright

import browser as suite


def check(page, url):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(12000)
    suite.sign_in(page, url)
    def hit(name):
        page.get_by_role("button",name=name,exact=True).click()
    def capture(name):
        output = Path(__file__).resolve().parents[1] / "data" / "test-screenshots"
        output.mkdir(parents=True,exist_ok=True)
        page.screenshot(path=output/f"{page.viewport_size['width']}-{name}.png",animations='disabled')
        assert page.evaluate("Array.from(document.querySelectorAll('dialog[open]')).every(d=>d.scrollWidth<=d.clientWidth+1)"),name
    page.get_by_role("link",name="Search",exact=True).click()
    page.locator("#question").fill("What is clustering?")
    page.locator("#submit").click()
    page.locator(".citation").first.wait_for()
    hit("Research")
    hit("Build report")
    hit("Knowledge graph")
    expect(page.locator(".topic-map .map-file")).to_have_count(3)
    page.locator(".map-term").first.click()
    capture("graph")
    hit("Report")
    with page.expect_download() as download:
        hit("Markdown")
    assert b"Clustering.pdf" in download.value.path().read_bytes()
    hit("Save report")
    expect(page.locator("#panel-title")).to_have_text("Saved report")
    review=page.locator(".answer-review").first
    review.locator("summary").click()
    expect(review.locator("blockquote")).to_have_count(3)
    review.get_by_label("Evidence verdict").select_option("partial")
    review.get_by_label("Review note").fill("Verify the definition before sharing.")
    capture("review-evidence")
    hit("Save review")
    expect(page.locator(".review-progress")).to_contain_text("1 of 4 answers reviewed")
    with page.expect_download() as download:
        hit("Markdown")
    text=download.value.path().read_text(encoding="utf8")
    assert "Partly supported" in text and "Verify the definition before sharing." in text
    page.keyboard.press("Escape")
    page.get_by_role("link",name="History",exact=True).click()
    page.reload()
    hit("Saved reports")
    search=page.get_by_label("Filter saved reports")
    search.fill("not a match")
    expect(page.locator(".report-archive")).to_contain_text("No matching reports")
    search.fill("Volume.pdf")
    expect(page.locator(".report-name")).to_have_count(1)
    page.get_by_label("Review status").select_option("complete")
    expect(page.locator(".report-name")).to_have_count(0)
    page.get_by_label("Review status").select_option("flagged")
    expect(page.locator(".report-name")).to_contain_text("1 of 4 reviewed")
    page.locator(".review-stats summary").click()
    with page.expect_download() as download:
        hit("Download counts")
    totals=json.loads(download.value.path().read_bytes())
    assert totals==dict(reports=1,answers=4,reviewed=1,supported=0,partial=1,unsupported=0,pending=3)
    capture("review-summary")
    page.locator(".review-stats summary").click()
    capture("archive")
    page.locator(".report-name").click()
    expect(page.locator(".research-report h2")).to_have_text("What is clustering?")
    capture("saved-report")
    page.locator(".citation-audit > summary").click()
    expect(page.locator(".citation-audit")).to_contain_text("6 of 6 citations match")
    page.locator(".citation-audit details > summary").first.click()
    expect(page.locator(".citation-audit details").first).to_contain_text("Open current page 2")
    capture("audit")
    page.locator(".citation-audit > summary").click()
    page.emulate_media(media="print")
    page.evaluate("window.dispatchEvent(new Event('beforeprint'))")
    expect(page.locator(".report-print h1")).to_have_text("What is clustering?")
    expect(page.locator(".report-print .printed-source").first).to_be_visible()
    with fitz.open(stream=page.pdf(),filetype="pdf") as pdf:
        printed=" ".join(sheet.get_text() for sheet in pdf)
        assert "What is clustering?" in printed and "Across selected PDFs" in printed, printed
        assert "Partly supported" in printed and "Verify the definition" in printed, printed
        assert "Volume" in printed and "p. 2" in printed and "Print / PDF" not in printed, printed
    page.evaluate("window.dispatchEvent(new Event('afterprint'))")
    page.emulate_media(media="screen")
    hit("Run again")
    expect(page.get_by_label("Research question")).to_have_value("What is clustering?")
    expect(page.locator(".research-report input:checked")).to_have_count(3)
    page.locator(".research-report input:checked").last.uncheck()
    hit("Build report")
    hit("Save report")
    page.locator(".report-changes > summary").click()
    expect(page.locator(".report-changes")).to_contain_text("PDF removed")
    expect(page.locator(".report-changes")).to_contain_text("Previous review")
    expect(page.locator(".review-progress")).to_contain_text("0 of 3 answers reviewed")
    page.locator(".report-changes details > summary").first.click()
    capture("changes")
    page.locator("#panel").get_by_role("button",name="Saved reports",exact=True).click()
    page.locator(".report-list .line").filter(has_text="2 PDFs").get_by_role("button",name="Delete report").click()
    hit("Delete")
    expect(page.locator(".report-name")).to_have_count(1)
    page.keyboard.press("Escape")
    page.locator("#quick-find").click()
    page.locator("#panel input").fill("What is clustering?")
    page.locator(".quick-row").filter(has_text="What is clustering?").first.click()
    page.locator(".research-report .citation").first.click()
    page.locator("#page-image").wait_for()
    hit("Reader tools")
    hit("Focus mode")
    page.keyboard.press("Escape")
    expect(page.locator("#reader")).to_be_visible()
    hit("Reader tools")
    hit("Split view")
    hit("Open alongside")
    hit("Next page in second PDF")
    expect(page.get_by_label("Second PDF page")).to_have_value("2")
    expect(page.locator(".second-paper img")).to_be_visible()
    capture("split")
    hit("Close second PDF")
    hit("Reader tools")
    hit("Cite this PDF")
    page.get_by_label("Citation style").select_option("BibTeX")
    expect(page.locator(".citation-text")).to_contain_text("@misc")
    capture("citation")
    page.keyboard.press("Escape")
    hit("Reader tools")
    hit("Read aloud")
    page.get_by_label("Local voice").wait_for()
    if page.get_by_label("Local voice").locator("option").count():
        page.evaluate("""()=>{speechSynthesis.speak=utterance=>{window.played=utterance.text}}""")
        hit("Play")
        assert "clustering" in page.evaluate("window.played")
        hit("Pause")
        hit("Resume")
        hit("Stop")
    else:
        expect(page.get_by_role("button",name="Play",exact=True)).to_be_disabled()
    if page.locator(".reader-dialog[open]").count():
        page.keyboard.press("Escape")
    page.locator("#study-toggle").click()
    page.locator(".study-tabs").get_by_text("Guide",exact=True).click()
    mode=page.get_by_label("Study activity")
    mode.select_option("Summary")
    expect(page.locator("#study .lesson article").first).to_contain_text("clustering")
    mode.select_option("Tutor")
    hit("Hint")
    page.get_by_label("Missing term").fill("other")
    hit("Check answer")
    page.get_by_label("Tutor question").fill("What is clustering?")
    hit("Ask tutor")
    page.locator(".lesson .citation").first.wait_for()
    capture("tutor")
    mode.select_option("Exam")
    hit("Start exam")
    page.get_by_label("Answer 1",exact=True).fill("other")
    hit("Submit exam")
    expect(page.locator(".exam-bar")).to_contain_text("Score 0 / 1")
    hit("Save card")
    expect(page.locator("#study")).to_contain_text("Saved to Notebook")
    capture("exam")
    hit("Close reader")
    page.keyboard.press("Escape")
    page.get_by_role("link",name="Library",exact=True).click()
    page.locator("#manage").click()
    hit("Backup & restore")
    with page.expect_download() as backup:
        page.get_by_role("link",name="Download research database").click()
    assert backup.value.path().read_bytes().startswith(b"SQLite format 3")
    capture("research-backup")
    page.keyboard.press("Escape")
    page.locator("#manage").click()
    hit("Folder sync")
    page.evaluate("""()=>{let content=null;
        const file={getFile:async()=>new File([content||''],'folio-sync.json'),
        createWritable:async()=>({write:async data=>window.written=data,close:async()=>{content=window.written}})};
        window.showDirectoryPicker=async()=>({name:'Test',getFileHandle:async(n,opts)=>{
            if(!opts?.create && content===null)throw new DOMException('missing','NotFoundError');
            return file;
        }});
    }""")
    hit("Choose sync folder")
    hit("Sync now")
    page.get_by_text("Sync complete",exact=True).wait_for()
    assert page.evaluate("JSON.parse(written).items.some(([k])=>k.startsWith('folio.note.'))")
    assert not errors, errors
    # Simulate a second profile restoring the study card from the synced file.
    page.evaluate("""()=>{
        for (const key of Object.keys(localStorage))
            if (key.startsWith("folio.note.")) localStorage.removeItem(key);
    }""")
    page.keyboard.press("Escape")
    page.locator("#manage").click()
    hit("Folder sync")
    hit("Choose sync folder")
    with page.expect_navigation():
        hit("Sync now")
    page.get_by_role("link",name="Notebook",exact=True).click()
    expect(page.locator(".entry .prompt").first).to_contain_text("_____")
    page.locator("#notebook .filters button").click()
    pdf=page.get_by_label("Filter notebook by PDF")
    pdf.select_option(index=1)
    kind=page.get_by_label("Entry type")
    kind.select_option("Bookmarks")
    expect(page.locator(".notes")).to_contain_text("No matching entries")
    expect(page.locator("#notebook").get_by_role("button",name="Review",exact=True)).to_be_disabled()
    kind.select_option("Study cards")
    expect(page.locator(".notes .entry")).to_have_count(1)
    capture("filters")
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    page.locator(".entry-actions button").filter(has_text="note").first.click()
    page.get_by_label("Your note").fill("My draft")
    page.evaluate("""()=>{
        const k=Object.keys(localStorage).find(k=>k.startsWith('folio.note.'));
        localStorage.setItem(k,JSON.stringify({...JSON.parse(localStorage.getItem(k)),note:'Other tab'}));
    }""")
    hit("Save changes")
    hit("Save a copy")
    expect(page.locator(".notes")).to_contain_text("My draft")
    expect(page.locator(".notes")).to_contain_text("Other tab")
    hit("Reset")
    expect(pdf).to_have_value("")
    page.get_by_role("link",name="History",exact=True).click()
    hit("Saved reports")
    # Simulate a different session replacing one PDF under the same filename.
    def replace_version(route):
        response=route.fetch()
        data=response.json()
        for file in data["pdfs"]:
            if file["filename"]=="Clustering.pdf":
                file["digest"]="replaced"
        route.fulfill(response=response,json=data)
    page.route("**/api/pdf/list",replace_version)
    page.locator(".report-name").click()
    expect(page.locator(".research-report")).to_contain_text("Original PDF missing or changed")
    expect(page.locator(".research-report .citation[title^=Clustering]").first).to_be_disabled()
    expect(page.locator(".research-report .citation[title^=Volume]").first).to_be_enabled()
    page.unroute("**/api/pdf/list",replace_version)
    page.locator("#panel").get_by_role("button",name="Saved reports",exact=True).click()
    hit("Delete report")
    hit("Cancel")
    hit("Delete report")
    hit("Delete")
    expect(page.locator(".report-archive")).to_contain_text("Build a report")
    assert not errors, errors


def check_differences(page, url, add_papers):
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    page.set_default_timeout(10000)
    suite.sign_in(page,url)
    if add_papers:
        for title,value,verb in (("Trial-A",91,"increases"),("Trial-B",83,"decreases")):
            with fitz.open() as doc:
                doc.new_page()
                doc.new_page().insert_text((36,48),f"Clustering accuracy was {value}% on the test set.\n"
                    f"Clustering {verb} the total processing time.")
                response=page.request.post(url+"/api/upload",headers={"X-Requested-With":"PDFSearch"},
                    multipart={"file":{"name":title+".pdf","mimeType":"application/pdf","buffer":doc.tobytes()}})
                assert response.ok
        page.reload()
    def hit(label):
        page.get_by_role("button",name=label,exact=True).click()
    page.get_by_role("link",name="Search",exact=True).click()
    page.locator("#question").fill("What are the accuracy and cost of clustering?")
    page.locator("#submit").click()
    page.locator(".citation").first.wait_for()
    hit("Research")
    choices=page.locator(".research-report .choices label")
    expect(choices).to_have_count(5)
    for label in choices.all():
        label.locator("input").set_checked("Trial" in label.inner_text())
    hit("Build report")
    hit("Save report")
    expect(page.locator("#panel-title")).to_have_text("Saved report")
    details=page.locator(".findings")
    details.locator("summary").click()
    expect(details.locator(".finding")).to_have_count(2)
    expect(details.locator(".finding-pair mark")).to_have_count(4)
    expect(details).to_contain_text("No clear mention of cost")
    details.evaluate("node=>node.scrollIntoView({block:'start'})")
    output=suite.ROOT/"data"/"test-screenshots"
    page.screenshot(path=output/f"{page.viewport_size['width']}-differences.png",animations="disabled")
    assert page.evaluate("document.querySelector('#panel').scrollWidth<=document.querySelector('#panel').clientWidth+1")
    with page.expect_download() as file:
        hit("Markdown")
    text=file.value.path().read_text(encoding="utf8")
    assert "91%" in text and "83%" in text and "Opposite directions" in text and "Trial-B.pdf, p. 2" in text
    with fitz.open(stream=page.pdf(), filetype="pdf") as pdf:
        printed=" ".join(sheet.get_text() for sheet in pdf)
        assert "Different values" in printed and "No clear mention of cost" in printed
    details.locator(".page-link").first.click()
    expect(page.locator("#page")).to_have_value("2")
    hit("Close reader")
    details.locator(".finding-gap button").first.click()
    expect(page.get_by_label("Research question")).to_have_value(
        "What do these sources say about cost? What are the accuracy and cost of clustering?")
    expect(page.locator(".research-report input:checked")).to_have_count(2)
    assert not errors,errors


if __name__ == "__main__":
    if suite.REAL:
        raise SystemExit("This suite requires the disposable library.")
    import os
    with suite.site() as url, sync_playwright() as p:
        browser=p.chromium.launch(channel=os.getenv("BROWSER_CHANNEL"),headless=True)
        try:
            for width in (1440,390,320):
                page=browser.new_page(viewport={"width":width,"height":880})
                check(page,url)
                page.close()
                print(f"Passed at {width}px")
            for width in (1440,390,320):
                page=browser.new_page(viewport={"width":width,"height":880})
                check_differences(page,url,width==1440)
                page.close()
                print(f"Evidence comparison passed at {width}px")
        finally:
            browser.close()
