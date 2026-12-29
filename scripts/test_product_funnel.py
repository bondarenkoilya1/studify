"""Product pilot calculations and fail-closed input tests; synthetic values only."""
import contextlib
import csv
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import product_funnel as funnel


START_TEXT = "2030-01-01T00:00:00Z"
CUTOFF_TEXT = "2030-01-15T00:00:00Z"
START = funnel.parse_timestamp(START_TEXT, "test")
CUTOFF = funnel.parse_timestamp(CUTOFF_TEXT, "test")
FIXTURE = Path(__file__).parent / "fixtures" / "product_funnel_synthetic.csv"


def row(code="P0001", at=START_TEXT, name="signup_completed"):
    return {"participant": code, "occurred_at": at, "event": name}


class FunnelTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def jsonl(self, rows):
        path = self.root / "fixture.jsonl"
        path.write_text(
            "".join(json.dumps(item) + "\n" for item in rows),
            encoding="utf-8",
        )
        return path

    def csv_text(self, text):
        path = self.root / "fixture.csv"
        path.write_text(text, encoding="utf-8")
        return path

    def compute(self, rows, cutoff=CUTOFF):
        return funnel.report(
            funnel.load_events(self.jsonl(rows), START, cutoff),
            START,
            cutoff,
        )

    def assertMetric(self, metric, yes, no, short, unknown, short_positive=0, unknown_positive=0):
        self.assertEqual(metric["yes"], yes)
        self.assertEqual(metric["no"], no)
        self.assertEqual(metric["fully_observed"], yes + no)
        self.assertEqual(metric["cohort"], yes + no + short + unknown)
        self.assertEqual(metric["insufficient_window"], short)
        self.assertEqual(metric["unknown_coverage"], unknown)
        self.assertEqual(metric["positive_observed_in_insufficient_window"], short_positive)
        self.assertEqual(metric["positive_observed_with_unknown_coverage"], unknown_positive)
        self.assertEqual(metric["rate"], yes / (yes + no) if yes + no else None)

    def test_synthetic_fixture_expected_counts(self):
        result = funnel.report(funnel.load_events(FIXTURE, START, CUTOFF), START, CUTOFF)
        obs = result["observed_funnel"]
        self.assertEqual(result["input"]["participants"], 8)
        self.assertEqual(result["input"]["events_excluding_coverage"], 24)
        self.assertEqual(obs["new_visitor_landings"], 7)
        self.assertEqual(obs["landed_to_signup"], funnel.ratio(5, 7))
        self.assertEqual(obs["landed_signup_to_dated_task"], funnel.ratio(4, 5))
        self.assertEqual(obs["landing_to_dated_task"], funnel.ratio(4, 7))
        self.assertEqual(obs["all_signup_to_dated_task"], funnel.ratio(5, 6))
        self.assertEqual(obs["signups_without_prior_observed_landing"], 1)
        self.assertEqual(result["observed_both_dates_usage"], funnel.ratio(2, 5))
        self.assertEqual(result["time_to_first_observed_dated_task_minutes"], {"sample": 5, "median": 15, "p90": 1490})
        metrics = result["completed_window_metrics"]
        self.assertMetric(metrics["landing_to_signup_24h"], 3, 1, 1, 2, 1, 1)
        self.assertMetric(metrics["signup_to_dated_task_24h"], 2, 2, 1, 1, 1, 1)
        self.assertMetric(metrics["return_days_1_7"], 2, 2, 1, 1, 0, 1)
        self.assertMetric(metrics["action_days_1_7"], 2, 2, 1, 1)
        self.assertMetric(metrics["d7_return"], 2, 2, 1, 1, 0, 1)
        self.assertMetric(metrics["d7_action"], 1, 3, 1, 1)

    def test_followup_signals_are_distinct_participants_and_p90_uses_nearest_rank(self):
        rows = []
        for i in range(1, 11):
            code = f"P{i:04d}"
            rows += [row(code), row(code, f"2030-01-01T00:{i:02d}:00Z", "task_saved_planned_only")]
        rows += [
            row("P0001", "2030-01-01T00:02:00Z", "reminder_saved"),
            row("P0001", "2030-01-02T00:01:00Z", "plan_view"),
            row("P0001", "2030-01-03T00:01:00Z", "task_rescheduled"),
            row("P0001", "2030-01-03T00:03:00Z", "reminder_task_opened"),
            row("P0002", "2030-01-09T00:02:00Z", "plan_view"),  # exclusive end
        ]
        data = self.compute(rows)
        self.assertEqual(data["time_to_first_observed_dated_task_minutes"], {"sample": 10, "median": 5.5, "p90": 9})
        self.assertEqual(data["observed_signals_participants"], {
            "plan_followup_days_1_7_after_activation": 1,
            "reminder_saved_after_signup": 1, "reminder_task_opened_after_signup": 1,
        })

    def test_csv_jsonl_equivalence_reversed_order(self):
        with FIXTURE.open(encoding="utf-8") as file:
            rows = list(csv.DictReader(file))
        a = funnel.report(funnel.load_events(FIXTURE, START, CUTOFF), START, CUTOFF)
        b = self.compute(list(reversed(rows)))
        self.assertEqual(a, b)
        reordered = self.csv_text(
            "event,participant,occurred_at\nsignup_completed,P0001,2030-01-01T00:00:00Z\n"
        )
        self.assertEqual(len(funnel.load_events(reordered, START, CUTOFF)), 1)

    def test_rolling_window_edges_and_action_implies_return(self):
        result = self.compute([
            row("P0001"),
            row("P0001", "2030-01-01T10:00:00Z", "task_saved_no_dates"),
            row("P0001", "2030-01-02T00:00:00Z", "task_saved_due_only"),
            row("P0001", "2030-01-08T00:00:00Z", "app_open"),
            row("P0001", "2030-01-09T00:00:00Z", "task_completed"),
            row("P0001", "2030-01-09T00:00:00Z", "observation_through"),
            row("P0002"),
            row("P0002", "2030-01-08T00:00:00Z", "task_completed"),
            row("P0002", "2030-01-09T00:00:00Z", "observation_through"),
            row("P0003"),
            row("P0003", "2030-01-01T23:59:59Z", "task_completed"),
            row("P0003", "2030-01-09T00:00:00Z", "observation_through"),
        ])
        metrics = result["completed_window_metrics"]
        # Exactly 24h is outside the first-day activation window.
        self.assertMetric(metrics["signup_to_dated_task_24h"], 0, 3, 0, 0)
        # Day zero and exactly day eight are outside the weekly window.
        self.assertMetric(metrics["return_days_1_7"], 2, 1, 0, 0)
        self.assertMetric(metrics["action_days_1_7"], 2, 1, 0, 0)
        # A meaningful action counts as return even without a separate app_open.
        self.assertMetric(metrics["d7_return"], 2, 1, 0, 0)
        self.assertMetric(metrics["d7_action"], 1, 2, 0, 0)

    def test_unknown_coverage_not_negative_and_maturity_not_inferred(self):
        result = self.compute([
            row("P0001"),
            row("P0001", "2030-01-08T12:00:00Z", "app_open"),
            row("P0001", "2030-01-08T23:59:59Z", "observation_through"),
            row("P0002", "2030-01-14T00:00:00Z"),
            row("P0002", "2030-01-15T00:00:00Z", "observation_through"),
            row("P0003"),
        ])
        self.assertMetric(
            result["completed_window_metrics"]["d7_return"],
            0, 0, 1, 2, 0, 1,
        )
        self.assertIsNone(result["completed_window_metrics"]["d7_return"]["rate"])

    def test_pre_signup_event_not_activation_and_landing_after_signup_excluded(self):
        result = self.compute([
            row("P0001", "2030-01-01T10:00:00Z", "task_saved_both_dates"),
            row("P0001", "2030-01-01T10:01:00Z"),
            row("P0001", "2030-01-01T10:02:00Z", "landing_view"),
            row("P0001", "2030-01-02T10:02:00Z", "observation_through"),
            row("P0002", "2030-01-02T00:00:00Z", "task_saved_due_only"),
        ])
        obs = result["observed_funnel"]
        self.assertEqual(obs["landings_after_signup_excluded"], 1)
        self.assertEqual(obs["new_visitor_landings"], 0)
        self.assertEqual(obs["all_signup_to_dated_task"], funnel.ratio(0, 1))
        self.assertEqual(result["observed_both_dates_usage"], funnel.ratio(0, 0))
        self.assertEqual(result["input"]["participants_with_activity_before_signup"], 1)
        self.assertEqual(result["input"]["participants_without_observed_signup"], 1)

    def test_same_second_and_multiple_saves_count_person_once(self):
        result = self.compute([
            row("P0001", START_TEXT, "landing_view"),
            row("P0001"),
            row("P0001", START_TEXT, "task_saved_planned_only"),
            row("P0001", "2030-01-01T00:00:01Z", "task_saved_both_dates"),
            row("P0001", "2030-01-01T00:00:02Z", "task_saved_both_dates"),
            row("P0001", "2030-01-02T00:00:00Z", "observation_through"),
        ])
        self.assertEqual(result["time_to_first_observed_dated_task_minutes"], {"sample": 1, "median": 0.0, "p90": 0.0})
        self.assertEqual(result["observed_both_dates_usage"], funnel.ratio(1, 1))
        self.assertMetric(result["completed_window_metrics"]["signup_to_dated_task_24h"], 1, 0, 0, 0)

    def test_empty_data_has_no_rate(self):
        source = self.csv_text("participant,occurred_at,event\n")
        result = funnel.report(funnel.load_events(source, START, CUTOFF), START, CUTOFF)
        self.assertEqual(result["input"]["participants"], 0)
        self.assertIsNone(result["time_to_first_observed_dated_task_minutes"]["median"])
        self.assertIsNone(result["observed_both_dates_usage"]["rate"])
        for metric in result["completed_window_metrics"].values():
            self.assertMetric(metric, 0, 0, 0, 0)

    def test_rejects_non_whitelisted_keys_and_values_without_echo(self):
        private = "not-a-real@example.invalid"
        invalid = [
            {**row(), "email": private},
            {**row(), "description": "synthetic note"},
            {**row(), "url": "https://example.invalid/?token=demo"},
            {**row(), "token": "synthetic-token"},
            {**row(), "participant": private},
            {**row(), "participant": "P0000"},
            {**row(), "participant": "P1"},
            {**row(), "participant": 12},
            {**row(), "participant": "P0001 "},
            {**row(), "event": private},
            {**row(), "event": "task_saved"},
            {**row(), "event": ["app_open"]},
            {**row(), "occurred_at": "2030-01-01T00:00:00+00:00"},
            {**row(), "occurred_at": "2030-02-30T00:00:00Z"},
            {**row(), "occurred_at": "2030-01-15T00:00:01Z"},
            {**row(), "occurred_at": "2029-12-31T23:59:59Z"},
            {"participant": "P0001", "event": "app_open"},
            [],
        ]
        for item in invalid:
            with self.subTest(item_type=type(item)):
                with self.assertRaises(funnel.InputError) as caught:
                    funnel.load_events(self.jsonl([item]), START, CUTOFF)
                self.assertNotIn(private, str(caught.exception))

    def test_rejects_malformed_headers_duplicate_keys_and_records(self):
        for text in (
            "participant,occurred_at,event,email\nP0001,2030-01-01T00:00:00Z,app_open,fixture@example.invalid\n",
            "participant,participant,event\nP0001,P0001,app_open\n",
            "participant,occurred_at,event\nP0001,2030-01-01T00:00:00Z\n",
            "participant,occurred_at,event\nP0001,2030-01-01T00:00:00Z,app_open,extra\n",
            'participant,occurred_at,event\n"P0001,2030-01-01T00:00:00Z,app_open\n',
        ):
            with self.assertRaises(funnel.InputError):
                funnel.load_events(self.csv_text(text), START, CUTOFF)
        path = self.root / "fixture.jsonl"
        path.write_text(
            '{"participant":"P0001","participant":"P0002","occurred_at":"2030-01-01T00:00:00Z","event":"app_open"}\n'
        )
        with self.assertRaises(funnel.InputError):
            funnel.load_events(path, START, CUTOFF)

        for rows in (
            [row(), row()],
            [row(), row("P0001", "2030-01-02T00:00:00Z")],
            [row("P0001", START_TEXT, "observation_through")],
            [row("P0001", START_TEXT, "observation_through"), row("P0001", "2030-01-02T00:00:00Z")],
        ):
            with self.assertRaises(funnel.InputError):
                self.compute(rows)

    def test_input_limits_enforced(self):
        path = self.jsonl([row(), row("P0002")])
        with patch.object(funnel, "MAX_BYTES", 10):
            with self.assertRaises(funnel.InputError):
                funnel.load_events(path, START, CUTOFF)
        with patch.object(funnel, "MAX_ROWS", 1):
            with self.assertRaises(funnel.InputError):
                funnel.load_events(path, START, CUTOFF)
        with self.assertRaises(funnel.InputError):
            funnel.load_events(path, CUTOFF, START)

    def test_cli_aggregate_output_and_sanitized_input_failure(self):
        args = ["--from", START_TEXT, "--as-of", CUTOFF_TEXT, "--format", "json"]
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(funnel.main([str(FIXTURE), *args]), 0)
        aggregate = output.getvalue()
        self.assertNotIn("P0001", aggregate)
        self.assertNotIn("fixture", aggregate)
        self.assertEqual(json.loads(aggregate)["observed_funnel"]["signups"], 6)
        bad = self.jsonl([row("fixture@example.invalid")])
        error = io.StringIO()
        output = io.StringIO()
        with contextlib.redirect_stderr(error), contextlib.redirect_stdout(output):
            self.assertEqual(funnel.main([str(bad), *args]), 2)
        self.assertIn("Строка 1", error.getvalue())
        self.assertNotIn("fixture@example.invalid", error.getvalue())
        self.assertNotIn(str(bad), error.getvalue())
        self.assertEqual(output.getvalue(), "")


if __name__ == "__main__":
    unittest.main()
