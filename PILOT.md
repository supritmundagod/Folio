# Folio pilot guide

## What to test

Can a researcher check a cited answer and update it when their sources change faster than with their usual workflow, while preserving the quality of their evidence? Would they pay for that improvement?

Use a two-week pilot with 10 people from one audience, such as graduate researchers. Give each participant a separate invited account and browser profile on a trusted test host, or use a separate local installation per person. Use PDFs each participant has permission to work with. Agree on what participants will share before starting.

## Session one

Prepare two comparable tasks. For each, give the researcher three short PDFs, a question and a fourth PDF that changes or qualifies the answer. Prepare a reference sheet with the expected pages, qualifications and one question the material cannot answer.

1. Ask half the group to start in Folio and the rest to start with their usual tools. Swap tools and tasks for the second round.
2. Time each person from opening the documents to handing in a short answer with precise citations. Record any setup help separately.
3. Supply the fourth PDF and time the update. Ask which claims changed, what still holds and which passages support the decision.
4. In Folio, use **Research → Save report → Review evidence**. Choose **Run again**, add the new PDF and save. Inspect **Changes since the previous report** and run **Check citations**. Include a revised PDF where a known passage moves to a different page. Confirm the reviewer can follow the new page link without changing the saved reference.
5. Include one comparison in which two PDFs report different values for the same metric and one in which the units or populations differ. Ask the participant to open **Differences & gaps**, follow each flagged quote and explain which differences matter. Measure missed and incorrect flags separately. Ask about an omitted detail and check whether **Refine search** leads to additional evidence.
6. Have a second reader check submitted answers against the reference sheet without knowing which tool produced them. Record incorrect page references, unsupported claims and correct decisions to abstain. Review the reader's disagreements.

## Follow-up and commercial checks

Let participants use Folio on their own for the remaining two weeks. Ask whether they used it on a second real project without prompting. Offer a clearly described paid pilot at a single price chosen before the trial. Record actual commitments separately from stated interest.

| Measure | Proposed decision threshold |
|---|---|
| Independent onboarding | At least 9 of 10 finish a first cited report without help |
| Time to update | Median participant saves at least 25% of update time compared with their usual workflow |
| Evidence quality | At least 95% of checked citations support the submitted claims, with no drop versus the usual workflow |
| Repeat use | At least 7 of 10 return for another real task in week two |
| Demand | At least 3 of 10 agree to a paid pilot at the stated price |
| Recovery | A fresh installation opens a copied research database with the expected reports, notes and conversations. Browser backups restore separately |
| Release blockers | Resolve any confirmed data loss, unauthorized access or broken restore before expanding the pilot |

These thresholds are proposed targets. A small pilot can identify problems and guide pricing. It cannot establish market-wide demand. Report the sample size, dropouts and raw counts alongside percentages.

## Recording the pilot

Run `python backend/pilot.py --init data/pilot.csv` once to create ten empty slots. Keep the file private. Choose the audience and price before recruiting. Get explicit consent before recording any measurements. Keep names, contact information, report content and payment information out of this sheet.

Use the assigned task order. Set each slot to `in_progress`, `withdrawn` or `complete`. Use YYYY-MM-DD dates, minutes for the paired revision tasks and independently checked citation counts for both workflows. Use `yes` or `no` for onboarding without assistance, a separate week-two task, a paid commitment and any release blocker. Simulated payments do not count. A complete record requires at least 14 days between the start and follow-up.

Run `python backend/pilot.py data/pilot.csv` to calculate the paired median and aggregate support rates. Missing observations stay visible. Review withdrawals, unresolved issues and the independent recovery test separately before any launch decision.

## What to collect

Use a participant code, task order, setup minutes, first-answer minutes, revision minutes, checked citations, supported citations, unsupported claims, return visit, paid commitment and blocker notes. Keep withdrawals and incomplete tasks visible in the results.

**History → Reports → Review summary → Download counts** exports the current totals only. Participants can inspect the JSON before voluntarily sharing it. These totals reflect self-selected reviews, count each saved rerun and change after a deletion. They cannot measure independent accuracy, retention or time saved. Do not collect the personal research database as pilot telemetry.

Before offering a hosted service, independently test account isolation under concurrent use, deployment, billing, recovery, support and data retention. The local pilot does not validate a shared server.
