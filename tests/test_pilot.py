import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from pilot import summarize


class PilotTests(unittest.TestCase):
    def test_blank_does_not_claim_real_outcomes(self):
        self.assertEqual(summarize([])["pilot_targets"], "Insufficient observations")

    def test_quality_and_paired_times(self):
        rows = [dict(code=str(i), state="complete", release_blocker="no", started="2025-01-01", followup="2025-01-15",
                     usual_revision_min="8", folio_revision_min="6", usual_checked="20", usual_supported="20",
                     folio_checked="20", folio_supported="19", unassisted="yes", week_two_return="yes",
                     paid_commitment="yes" if i<3 else "no") for i in range(10)]
        result = summarize(rows)
        self.assertEqual(result["median_time_saved_percent"], 25)
        self.assertFalse(result["pilot_targets"]["evidence"])
        self.assertTrue(result["pilot_targets"]["demand"])
        rows[0]["followup"]="2025-01-03"
        with self.assertRaises(ValueError):
            summarize(rows)
