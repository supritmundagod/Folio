"""Summarize voluntary, coded two-week pilot observations. No network or account access."""
import argparse
import csv
from datetime import date
import json
import math
from pathlib import Path
from statistics import median

FIELDS = ("code", "order", "state", "started", "followup", "unassisted", "usual_revision_min",
          "folio_revision_min", "usual_checked", "usual_supported", "folio_checked", "folio_supported",
          "week_two_return", "paid_commitment", "release_blocker")


def summarize(entries):
    seen = set()
    complete = withdrawn = unassisted = returned = paid = blockers = 0
    usual = [0,0]
    folio = [0,0]
    times = []
    for record in entries:
        code = record["code"]
        if not code or code in seen:
            raise ValueError("Each participant needs a distinct code.")
        seen.add(code)
        if record["state"] not in ("planned", "in_progress", "complete", "withdrawn"):
            raise ValueError("Unexpected state for "+code)
        blockers += record["release_blocker"] == "yes"
        withdrawn += record["state"] == "withdrawn"
        if record["state"] != "complete":
            continue
        start = date.fromisoformat(record["started"])
        end = date.fromisoformat(record["followup"])
        if (end-start).days < 14 or end > date.today():
            raise ValueError("A completed follow-up must cover 14 days for "+code)
        for key in ("unassisted", "week_two_return", "paid_commitment", "release_blocker"):
            if record[key] not in ("yes", "no"):
                raise ValueError(f"Enter yes or no for {code} {key}")
        before, after = float(record["usual_revision_min"]), float(record["folio_revision_min"])
        if not (math.isfinite(before) and math.isfinite(after) and before > 0 and after >= 0):
            raise ValueError("Check revision times for "+code)
        times.append(100*(before-after)/before)
        for prefix, totals in [("usual", usual), ("folio", folio)]:
            checked = int(record[prefix+"_checked"])
            supported = int(record[prefix+"_supported"])
            if not 0 <= supported <= checked or not checked:
                raise ValueError("Check citation counts for "+code)
            totals[0] += supported
            totals[1] += checked
        unassisted += record["unassisted"] == "yes"
        returned += record["week_two_return"] == "yes"
        paid += record["paid_commitment"] == "yes"
        complete += 1
    savings = median(times) if times else None
    results = dict(participant_slots=len(seen), completed=complete, withdrawn=withdrawn, blockers=blockers,
                   unassisted=unassisted, week_two_returns=returned, paid_commitments=paid,
                   median_time_saved_percent=None if savings is None else round(savings,2),
                   usual_supported_checked=usual, folio_supported_checked=folio)
    if len(seen)==10 and complete+withdrawn==10 and times:
        results["pilot_targets"] = dict(onboarding=unassisted>=9, reuse=returned>=7, demand=paid>=3,
            time=savings>=25, evidence=folio[0]/folio[1]>=max(.95,usual[0]/usual[1]), no_blockers=not blockers)
    else:
        results["pilot_targets"] = "Insufficient observations"
    return results


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv",type=Path)
    parser.add_argument("--init",action="store_true",help="Create ten blank slots without overwriting existing data")
    args=parser.parse_args()
    if args.init:
        args.csv.parent.mkdir(parents=True,exist_ok=True)
        with args.csv.open("x",encoding="utf-8",newline="") as stream:
            writer=csv.DictWriter(stream,fieldnames=FIELDS)
            writer.writeheader()
            for i in range(10):
                writer.writerow(dict(code=f"P{i+1:02d}",order="folio_first" if i%2==0 else "usual_first",state="planned"))
    with args.csv.open(encoding="utf-8-sig",newline="") as stream:
        print(json.dumps(summarize(csv.DictReader(stream)),indent=2))
