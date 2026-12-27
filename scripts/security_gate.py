"""Evaluate Studify CI artifacts without inferring impact from scanner severity."""
import json
import sys
from datetime import date, datetime, timezone
from pathlib import Path


def read(file):
    return json.loads(file.read_text())


def candidates(root):
    sarif = read(root / "go-vulnerabilities/go-vulnerabilities.sarif")
    if sarif["version"] != "2.1.0" or not sarif["runs"]:
        raise ValueError("Invalid Govulncheck report")
    for run in sarif["runs"]:
        for row in run.get("results", []):
            if row.get("codeFlows") or row["level"] == "error":
                yield "go/" + row["ruleId"]

    audit = read(root / "bun-vulnerabilities/bun-vulnerabilities.json")
    for package, rows in audit.items():
        for row in rows:
            if row["severity"].lower() == "critical":
                yield f"bun/{package}/{row['url'].split('/')[-1]}"

    for image in ("api", "edge", "migrate"):
        report = read(root / "release-image-vulnerabilities" / (image + ".json"))
        if report["SchemaVersion"] != 2 or not report["Results"]:
            raise ValueError(f"Invalid Trivy report for {image}")
        for result in report["Results"]:
            for row in result.get("Vulnerabilities", []):
                if row["Severity"] == "CRITICAL":
                    yield f"trivy/{image}/{result['Target']}/{row['PkgName']}/{row['VulnerabilityID']}"


def evaluate(found, confirmed, today):
    blocked = False
    for key in sorted(found - confirmed.keys()):
        print(f"- Review required: `{key}`")
    for key, decision in confirmed.items():
        if not decision["evidence"].strip():
            raise ValueError(f"Missing evidence for {key}")
        if key not in found:
            print("Remove stale decision:", key)
            blocked = True
            continue
        if "exception" in decision:
            waiver = decision["exception"]
            if not all(waiver[k].strip() for k in ("owner", "ticket", "reason")):
                raise ValueError(f"Incomplete exception for {key}")
            expiry = date.fromisoformat(waiver["expires"])
            if today < expiry:
                print(f"Excepted until {expiry} UTC:", key)
                continue
        print("Blocked:", key)
        blocked = True
    return blocked


if __name__ == "__main__":
    found = set(candidates(Path(sys.argv[1])))
    print(f"Findings to review: {len(found)}")
    confirmed = read(Path(__file__).with_name("confirmed-critical.json"))
    sys.exit(evaluate(found, confirmed, datetime.now(timezone.utc).date()))
