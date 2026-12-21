"""Build the pilot exercise archive with ReportLab and check the text and page layout."""
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

import fitz
import pdfplumber
from PIL import Image
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen.canvas import Canvas


ROOT = Path(__file__).resolve().parents[1]
cases = [
    ("A", "Book collection", "Cedar Library", "reserved books", "collected within three days",
     "pickup reminders", 240, 156, 180, 12, "Saturday pickups", "How do the reminders affect long-term borrowing?"),
    ("B", "Workshop attendance", "Harbor Studio", "workshop bookings", "used by attendees",
     "calendar invitations", 200, 130, 154, 16, "evening sessions", "How do the invitations affect repeat attendance?"),
]


def sheet(code, name, office, title, index, sections):
    output = BytesIO()
    c = Canvas(output,pagesize=(500,610),invariant=1)
    c.setTitle(office+" / "+title)
    ink, accent, muted = "#22261F", "#B34624" if code=="A" else "#176655", "#586056"
    def text(x,y,s,font="Helvetica",size=12,color=ink):
        assert c.stringWidth(s,font,size)+x<=468, s
        c.setFont(font,size)
        c.setFillColor(HexColor(color))
        c.drawString(x,y,s)
    c.setFillColor(HexColor("#FAF8F2"))
    c.rect(0,0,500,610,fill=1,stroke=0)
    text(36,563,office,"Times-Bold",21)
    text(341,566,f"EXERCISE {code}   /   FILE 0{index}","Helvetica-Bold",10,accent)
    c.setStrokeColor(HexColor(accent))
    c.line(36,546,464,546)
    text(36,508,name.upper(),"Helvetica-Bold",11,accent)
    text(36,468,title,"Times-Roman",33)
    y=418
    for label,paragraph in sections:
        text(36,y,label,"Helvetica-Bold",13)
        y-=23
        for line in simpleSplit(paragraph,"Helvetica",13,420):
            text(36,y,line,"Helvetica",13,muted)
            y-=19
        y-=19
    assert y>43
    c.line(36,60,464,60)
    text(36,36,"Folio     /     Fictional records for a research exercise","Helvetica",10,muted)
    text(425,36,"1 of 1","Helvetica",10,muted)
    c.showPage()
    c.save()
    return output.getvalue()


def build():
    out=ROOT/"output"/"pdf"
    out.mkdir(parents=True,exist_ok=True)
    previews=Image.new("RGB",(1000,610),"white")
    with ZipFile(out/"Folio-pilot-kit.zip","w",ZIP_DEFLATED) as bundle:
        for j,(code,name,office,unit,goal,change,total,base,after,extra,exception,unknown) in enumerate(cases):
            docs=[
                ("Measurement rules",[
                    ("Question",f"Did the share of {unit} {goal} rise after introducing {change}?"),
                    ("Definition",f"Count each booking once. Divide the number of {unit} {goal} by all eligible bookings in the same four-week period. Keep missed bookings in the denominator."),
                    ("Interpretation","The comparison uses two consecutive periods. People chose their own dates. The team did not assign people at random or keep a separate comparison group.")]),
                ("Baseline register",[
                    ("First four weeks",f"The register contains {total} eligible bookings. Before the change, {base} of the {unit} were {goal}. The team checked each completion against a unique booking number."),
                    ("Coverage",f"This baseline includes {exception}. All sites sent their records before the first register closed."),
                    ("Reporting rule","Use the first four weeks as the baseline. Compare percentages using percentage points. Keep the same time window for both periods.")]),
                ("First follow-up",[
                    ("Second four weeks",f"The team introduced {change} at the start of week five. The preliminary register lists {total} eligible bookings. It shows {after} of the {unit} were {goal}."),
                    ("Processing",f"The team used the same definition as the baseline. A separate file arrived for {exception}. Its booking numbers still need a duplicate check."),
                    ("Limitations","The register tracks bookings only. It contains no identifiers for linking people across periods. The team plans a final reconciliation.")]),
                ("Reconciliation notice",[
                    ("Corrected count",f"The follow-up file for {exception} repeated {extra} completion records. Remove these duplicates from the preliminary count of {after} completions. The eligible booking count of {total} was already unique."),
                    ("Scope","Only the second four-week period is affected. All baseline counts and reporting rules remain valid. Use this notice for the final comparison."),
                    ("Open question","The reconciliation adds no information about individual behavior after week eight. The team has no additional follow-up period.")])]
            for i,(title,sections) in enumerate(docs,1):
                raw=sheet(code,name,office,title,i,sections)
                with pdfplumber.open(BytesIO(raw)) as pdf:
                    assert len(pdf.pages)==1 and title in pdf.pages[0].extract_text()
                with fitz.open(stream=raw,filetype="pdf") as doc:
                    pixels=doc[0].get_pixmap(matrix=fitz.Matrix(.5,.5),alpha=False)
                    previews.paste(Image.frombytes("RGB",(250,305),pixels.samples),((i-1)*250,j*305))
                stage="first" if i<4 else "update"
                bundle.writestr(f"{code}/{stage}/{code}{i}-{title.replace(' ','-')}.pdf",raw)
            task=f"""# Exercise {code} / {office}

Read the three files in first. Did the share of {unit} {goal} rise after the introduction of {change}? Report both percentages and the change in percentage points. Can this design establish causation? {unknown}

Give a concise answer with file and page references. Identify anything these sources cannot answer. After the facilitator releases the update, revise your answer and identify exactly what changed.
"""
            bundle.writestr(f"{code}/Task.md",task)
            bundle.writestr(f"Facilitator-only/Key-{code}.md",f"""# Exercise {code}

- Use {code}1 p. 1 for the calculation and the lack of random assignment or a control group.
- {code}2 p. 1 gives {base}/{total} = {100*base/total:g}%.
- {code}3 p. 1 initially gives {after}/{total} = {100*after/total:g}%, up {100*(after-base)/total:g} percentage points.
- {code}4 p. 1 corrects the numerator only. ({after} - {extra})/{total} = {100*(after-extra)/total:g}%, up {100*(after-extra-base)/total:g} points. The baseline holds.
- {code}3 and {code}4 p. 1 contain no long-term tracking. Causation remains unproven.
""")
        bundle.write(ROOT/"PILOT.md","Facilitator-only/Pilot.md")
        bundle.writestr("Start-here.txt","Facilitator copy. Give each participant only Task.md and the three PDFs in first. Release update after timing the first answer. Keep the answer keys private. Alternate which case is used with Folio. Use separate clean libraries for the two tasks. All source records are synthetic.")
    return previews


if __name__=="__main__":
    build()
