import json
import unittest
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory

from security_gate import candidates, evaluate


class SecurityGateTest(unittest.TestCase):
    def setUp(self):
        self.today = date(2026, 12, 27)
        self.key = "bun/example/GHSA-test"
        self.decision = {"evidence": "Reproduced on the release path"}
        self.confirmed = {self.key: self.decision}

    def test_triage_and_confirmation(self):
        self.assertFalse(evaluate({self.key}, {}, self.today))
        self.assertTrue(evaluate({self.key}, self.confirmed, self.today))
        self.assertTrue(evaluate(set(), self.confirmed, self.today))

    def test_exception_is_scoped_and_expires_at_midnight_utc(self):
        self.decision["exception"] = {
            "owner": "team", "ticket": "#42", "reason": "temporary mitigation",
            "expires": "2026-12-28",
        }
        self.assertFalse(evaluate({self.key}, self.confirmed, self.today))
        self.assertTrue(evaluate({self.key}, self.confirmed, date(2026, 12, 28)))
        self.confirmed["go/GO-test"] = {"evidence": "Confirmed"}
        self.assertTrue(evaluate(set(self.confirmed), self.confirmed, self.today))
        self.decision["exception"]["owner"] = ""
        with self.assertRaises(ValueError):
            evaluate(set(self.confirmed), self.confirmed, self.today)

    def test_artifacts(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)

            def write(name, data):
                file = root / name
                file.parent.mkdir(exist_ok=True)
                file.write_text(json.dumps(data))

            write("go-vulnerabilities/go-vulnerabilities.sarif", {
                "version": "2.1.0", "runs": [{"results": [
                    {"level": "note"}, {"level": "error", "ruleId": "GO-test"},
                ]}],
            })
            write("bun-vulnerabilities/bun-vulnerabilities.json", {"example": [
                {"severity": "high"}, {"severity": "critical", "url": "/GHSA-test"},
            ]})
            for image in ("api", "edge", "migrate"):
                write(f"release-image-vulnerabilities/{image}.json", {
                    "SchemaVersion": 2, "Results": [{"Target": "tool", "Vulnerabilities": [{
                        "Severity": "CRITICAL" if image == "api" else "LOW",
                        "PkgName": "lib", "VulnerabilityID": "CVE-test",
                    }]}],
                })
            self.assertEqual(set(candidates(root)), {
                self.key, "go/GO-test", "trivy/api/tool/lib/CVE-test",
            })
            write("release-image-vulnerabilities/api.json", {"SchemaVersion": 1})
            with self.assertRaises(ValueError):
                set(candidates(root))
