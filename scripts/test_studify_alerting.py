#!/usr/bin/env python3
"""Offline D11.6 configuration and policy tests. Synthetic values are NOT SLA recommendations."""
import json
from pathlib import Path
import re
import unittest

import studify_alerting as sa
import studify_alert_sink as sink


def fixture():
    # Deliberately fictitious limits for exercising policy validation and query generation.
    return dict(owner="fixture-operator", evaluation_interval="20s", health_for="45s",
                threshold_for="45s", group_wait="15s", group_interval="1m",
                repeat_interval="1h", observation_window="3m", event_for="30s",
                http_min_samples=23, http_5xx_count=11, http_5xx_ratio=0.37,
                p95_seconds=4.2, mail_oldest_seconds=543, file_oldest_seconds=981,
                backup_max_age_seconds=12345, restore_max_age_seconds=34567,
                inode_free_fraction=0.13, disk_mounts={"/": 111111, "/data": 222222},
                probe_timeout="4s", probe_interval="15s", cert_notice_seconds=67890,
                maintenance=None)


def rules(config):
    return config["alerting/rules.yaml"]["groups"][0]["rules"]


class Provisioning(unittest.TestCase):
    def test_pending_limits_rejected(self):
        path = Path(__file__).resolve().parents[1] / "deploy/staging/external-monitor/policy.pending.json"
        p = json.loads(path.read_text())
        for profile in ("internal", "external"):
            with self.assertRaises(ValueError):
                sa.build(profile, p, "local-test", "https://example.test")
        for key in ("http_min_samples", "p95_seconds", "backup_max_age_seconds", "disk_mounts"):
            p = fixture()
            p[key] = None
            with self.assertRaises(ValueError):
                sa.build("internal", p, "local-test")

    def test_bad_values_rejected(self):
        for key, value in (("http_5xx_ratio", 1.1), ("http_min_samples", 2.5), ("http_min_samples", True),
                           ("event_for", "5m"), ("health_for", "1s"), ("evaluation_interval", "15s"), ("owner", " bad"),
                           ("threshold_for", "0s"), ("repeat_interval", "2s")):
            p = fixture()
            p[key] = value
            with self.assertRaises(ValueError, msg=key):
                sa.build("internal", p, "local-test")
        p = fixture()
        p["probe_timeout"] = "15s"
        with self.assertRaises(ValueError):
            sa.build("external", p, "local-test", "https://example.test")

    def test_rules_and_real_dashboard_links(self):
        config = sa.build("internal", fixture(), "local-test")
        root = Path(__file__).resolve().parents[1] / "grafana/provisioning/dashboards/json"
        uids = set()
        for rule in rules(config):
            self.assertNotIn(rule["uid"], uids)
            uids.add(rule["uid"])
            self.assertLessEqual(len(rule["uid"]), 40)
            self.assertEqual(rule["condition"], "B")
            self.assertEqual(rule["data"][0]["datasourceUid"], sa.DS)
            self.assertTrue(rule["data"][0]["model"]["instant"])
            self.assertEqual(rule["data"][1]["model"]["expression"], "A")
            self.assertEqual(rule["execErrState"], "Error")
            query = rule["data"][0]["model"]["expr"]
            self.assertIn('environment="staging"', query)
            self.assertNotIn("vector(0)", query)
            ann = rule["annotations"]
            panel_ids = {p["id"] for p in json.loads((root / (ann["__dashboardUid__"] + ".json")).read_text())["panels"]}
            self.assertIn(int(ann["__panelId__"]), panel_ids)
            self.assertIn("runbook", ann)
            self.assertEqual(rule["labels"]["owner"], "fixture-operator")
        self.assertGreaterEqual(len(uids), 15)

    def test_sparse_traffic_and_absence_semantics(self):
        rs = {r["uid"]: r for r in rules(sa.build("internal", fixture(), "local-test"))}
        query = lambda k: rs[k]["data"][0]["model"]["expr"]
        self.assertIn("absent(", query("studify-api-scrape"))
        self.assertIn("absent(", query("studify-ready-missing"))
        self.assertIn("clamp_min", query("studify-http-5xx"))
        self.assertIn("23", query("studify-http-5xx"))
        self.assertIn("11", query("studify-http-5xx"))
        self.assertIn("23", query("studify-http-p95"))
        self.assertEqual(rs["studify-http-p95"]["noDataState"], "OK")
        self.assertEqual(rs["studify-queue-mail"]["noDataState"], "NoData")
        self.assertIn("studify_queue_scrape_success", query("studify-queue-mail"))
        self.assertIn("node_textfile_scrape_error", query("studify-backup"))
        self.assertIn("studify_last_verified_restore_available", query("studify-verified-restore"))

    def test_receiver_never_contains_real_credentials(self):
        conf = sa.build("internal", fixture(), "local-test")["alerting/routing.yaml"]
        receiver = conf["contactPoints"][0]["receivers"][0]
        self.assertFalse(receiver["disableResolveMessage"])
        self.assertEqual(receiver["settings"]["url"], "http://studify-alert-test-sink:8080/notification")
        tg = sa.build("internal", fixture(), "telegram-env")["alerting/routing.yaml"]
        settings = tg["contactPoints"][0]["receivers"][0]["settings"]
        self.assertEqual(settings["bottoken"], "$STUDIFY_ALERT_BOT_TOKEN")
        self.assertEqual(settings["chatid"], "$STUDIFY_ALERT_CHAT_ID")
        self.assertIn("Studify operations", tg["policies"][0]["receiver"])
        self.assertNotIn(".ValueString", tg["templates"][0]["template"])

    def test_local_sink_discards_payload_contents(self):
        body = json.dumps({"alerts": [{"status": "firing", "labels": {"secret": "fake-secret"}},
                                      {"status": "resolved", "annotations": {"text": "fake-private"}}]})
        self.assertEqual(sink.summary(body), {"firing": 1, "resolved": 1})
        with self.assertRaises(ValueError):
            sink.summary('{"alerts":[{"status":"unexpected"}]}')

    def test_explicit_maintenance_child_route(self):
        p = fixture()
        p["maintenance"] = [{"times": [{"start_time": "00:00", "end_time": "00:15"}],
                             "weekdays": ["sunday"], "location": "UTC"}]
        conf = sa.build("internal", p, "local-test")["alerting/routing.yaml"]
        self.assertEqual(conf["policies"][0]["routes"][0]["mute_time_intervals"], ["studify-maintenance"])
        self.assertNotIn("mute_time_intervals", conf["policies"][0])
        self.assertEqual(conf["muteTimes"][0]["name"], "studify-maintenance")

    def test_external_only_permitted_routes(self):
        config = sa.build("external", fixture(), "local-test", "https://example.test:9443")
        p = config["prometheus.yaml"]["scrape_configs"][0]
        self.assertEqual(p["job_name"], "studify-https")
        self.assertEqual([x["targets"][0] for x in p["static_configs"]],
                         ["https://example.test:9443/", "https://example.test:9443/api/auth/session"])
        self.assertEqual({x["labels"]["service"] for x in p["static_configs"]}, {"external-web", "external-api"})
        mods = config["blackbox.yaml"]["modules"]
        for m in mods.values():
            self.assertTrue(m["http"]["fail_if_not_ssl"])
            self.assertEqual(m["http"]["valid_status_codes"], [200])
            self.assertFalse(m["http"]["follow_redirects"])
            self.assertNotIn("tls_config", m["http"])
        pattern = mods["studify_api"]["http"]["fail_if_body_not_matches_regexp"][0]
        self.assertRegex('{"authenticated":false}\n', pattern)
        self.assertNotRegex('<html>fallback</html>', pattern)
        self.assertNotRegex('{"authenticated":true,"user":{"name":"fixture"}}', pattern)
        pattern = mods["studify_web"]["http"]["fail_if_body_not_matches_regexp"][0]
        self.assertRegex("<html><title>Studify</title></html>", pattern)
        self.assertNotRegex("<html><title>Login</title></html>", pattern)
        self.assertEqual(len(rules(config)), 4)
        self.assertIn("probe_success", rules(config)[0]["data"][0]["model"]["expr"])
        self.assertIn("probe_ssl_earliest_cert_expiry", rules(config)[1]["data"][0]["model"]["expr"])

    def test_origin_requires_https_without_identifiers(self):
        for origin in ("http://example.test", "https://u:pw@example.test", "https://example.test/api",
                       "https://example.test?q=token", "https://example.test#", "https://example.test?",
                       "https://example.test\\bad", "https://example.test\n", None):
            with self.assertRaises(ValueError, msg=str(origin)):
                sa.external_configs(fixture(), origin)


if __name__ == "__main__":
    unittest.main()
