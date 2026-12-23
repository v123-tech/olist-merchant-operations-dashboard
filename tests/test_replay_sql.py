"""Check the public replay independently of the private source tables."""
import json
import sqlite3
import unittest

from scripts.replay_sql import ROOT, TEAMS, build, compare, labor, reserve


class PublicReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = sqlite3.connect(":memory:")
        cls.sql, cls.meta = build(cls.db)

    @classmethod
    def tearDownClass(cls):
        cls.db.close()

    def test_public_sql_rebuilds_all_96_lists_and_recorded_comparisons(self):
        report = json.loads((ROOT / "evidence/independent-sql.json").read_bytes())
        self.assertEqual(self.meta["checkedListHashes"], 96)
        self.assertEqual(self.meta["snapshotSha256"], report["snapshotSha256"])
        self.assertEqual(len(report["scenarios"]), 5)
        for scenario in report["scenarios"]:
            args = {k:v for k,v in scenario["config"].items() if k != "k"}
            self.assertEqual(compare(self.db, self.sql, **args), scenario)

    def test_labor_scenarios_retain_order_and_check_actual_time(self):
        record = json.loads((ROOT / "evidence/labor-sql.json").read_bytes())
        self.assertEqual(record["snapshotSha256"], self.meta["snapshotSha256"])
        self.assertEqual(len(record["scenarios"]), 30)
        for row in record["scenarios"]:
            args = row["config"].copy()
            args["extra"] = [args["extra"][k] for k in TEAMS]
            self.assertEqual(labor(self.db, **args), row)
        report = labor(self.db, [3,0,0,0], weeks=True)
        first = report["totals"]["age"]
        self.assertEqual((first["checked"], first["hits"], first["minutes"]), (394, 173, 2822))
        self.assertEqual(first["minutes"], sum(r["minutes"] for r in first["weekly"]))
        self.assertTrue(all(r["minutes"] <= 120 for r in first["weekly"]))
        for extra in [[16]*4, [0]*3, [-1]*4, [3.2]*4]:
            with self.assertRaises(ValueError):
                labor(self.db, extra)

    def test_exploratory_floor_preserves_total_size(self):
        record = json.loads((ROOT / "evidence/near-sql.json").read_bytes())
        self.assertEqual(len(record["scenarios"]), 22)
        self.assertIs(record["exploratory"], True)
        for scenario in record["scenarios"]:
            self.assertEqual(reserve(self.db, **scenario["config"]), scenario)
        a = reserve(self.db, weeks=True)
        self.assertEqual([a["totals"][k] for k in ("size","nearBefore","nearAfter","beforeHits","afterHits")],
                         [576,156,236,262,259])
        self.assertEqual(a["changedWeeks"],18)
        self.assertEqual(a["weekly"][0]["afterHits"],11)
        with self.assertRaises(ValueError):
            reserve(self.db, percent=51)

    def test_zero_extra_time_reconciles_all_cuts(self):
        for cut in ("all", "signed", "open"):
            result = labor(self.db, [0]*4, cut=cut)["totals"]
            for a,b in [("age","due"), ("pressure","ratio")]:
                equal = compare(self.db, self.sql, a, b, cut=cut)["totals"]
                self.assertEqual(result[a]["hits"], equal["pickedHits"])
                self.assertEqual(result[b]["hits"], equal["baseHits"])
                self.assertEqual(result[a]["checked"], equal["seats"])

    def test_sql_weekly_and_capacity_against_python(self):
        oos = json.loads((ROOT / "evidence/out-of-time.json").read_bytes())
        for a,b in [("age","due"), ("pressure","ratio")]:
            for point in oos["curve"]:
                result = compare(self.db, self.sql, pick=a, base=b, minutes=point["k"]*5, weeks=True)
                self.assertEqual(result["totals"]["seats"], point["seats"])
                self.assertEqual(result["totals"]["pickedHits"], point[a])
                self.assertEqual(result["totals"]["baseHits"], point[b])
                if point["k"] == oos["primaryK"]:
                    for calc, frozen in zip(result["weekly"], oos["weekly"], strict=True):
                        self.assertEqual(calc["batch"], frozen["date"])
                        self.assertEqual(calc["gap"], frozen[a] - frozen[b])

    def test_sql_scope_cannot_change_seats_and_rejects_bad_arguments(self):
        full, signed, missing = [compare(self.db, self.sql, cut=c)["totals"] for c in ("all","signed","open")]
        for name in ("seats", "baseSeats", "shared", "pool"):
            self.assertEqual(full[name], signed[name])
            self.assertEqual(full[name], missing[name])
        for name in ("events", "pickedHits", "baseHits", "gap", "gained", "lost", "common"):
            self.assertEqual(full[name], signed[name] + missing[name])
        for args in [dict(pick="due"), dict(base="unknown"), dict(minutes=29),dict(cost=0),dict(cut="all-in")]:
            with self.assertRaises(ValueError):
                compare(self.db, self.sql, **args)


if __name__ == "__main__":
    unittest.main()
