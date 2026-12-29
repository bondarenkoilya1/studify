#!/usr/bin/env python3
"""Build opt-in Grafana provisioning for Studify D11.6; never send notifications."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
from urllib.parse import urlsplit


DS = "studify-prometheus"
DASH = {"overview": "studify-overview", "server": "studify-server",
        "db": "studify-postgresql", "jobs": "studify-background"}
BASE = 'environment="staging"'
API = BASE + ',service="api"'
PG = BASE + ',service="postgres"'
NODE = BASE + ',service="node"'
APP = API + ',route!~"/(livez|readyz|metrics)"'
OWNER_MARKER = "studify-ops"
TEMPLATE = """{{ define "studify.notice" }}{{ range .Alerts }}{{ if eq .Status "resolved" }}Восстановлено{{ else }}Сбой{{ end }}: {{ index .Labels "alertname" }}
Окружение: {{ index .Labels "environment" }}; сервис: {{ index .Labels "service" }}
Время: {{ .StartsAt }}
{{ with index .Annotations "summary" }}{{ . }}{{ end }}
{{ with .DashboardURL }}Панель: {{ . }}{{ end }}
{{ with index .Annotations "runbook" }}Действие: {{ . }}{{ end }}
{{ end }}{{ end }}"""


def duration(value, name):
    if not isinstance(value, str) or not re.fullmatch(r"[1-9][0-9]*(?:s|m|h|d)", value):
        raise ValueError(f"{name}: require a positive integer duration (s/m/h/d)")
    return int(value[:-1]) * {"s": 1, "m": 60, "h": 3600, "d": 86400}[value[-1]]


def number(value, name, minimum=0, maximum=None, whole=False):
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or not math.isfinite(value) or value <= minimum
            or (maximum is not None and value > maximum)
            or (whole and int(value) != value)):
        raise ValueError(f"{name}: invalid or unset positive limit")
    return int(value) if whole else value


def literal(value):
    return json.dumps(value, ensure_ascii=True)


def selector(metric, matcher):
    return f"{metric}{{{matcher}}}"


def missing_bad(metric, matcher):
    """Boolean failure: distinguish observed up=0 from a wholly absent family."""
    s = selector(metric, matcher)
    return f"(1 - min({s})) or on() max(absent({s}))"


def no_bad_if_absent(metric, matcher):
    """A missing error gauge is unhealthy, never an inferred zero error count."""
    s = selector(metric, matcher)
    return f"(max({s}) > bool 0) or on() max(absent({s}))"


def require_policy(profile, policy):
    common = ("evaluation_interval", "health_for", "threshold_for",
              "group_wait", "group_interval", "repeat_interval")
    values = {k: duration(policy.get(k), k) for k in common}
    if not isinstance(policy.get("owner"), str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,48}", policy["owner"]):
        raise ValueError("owner: require an agreed operator alias, not a token/contact")
    if values["evaluation_interval"] % 10 != 0:
        raise ValueError("Grafana scheduler requires evaluation_interval to be a multiple of 10s")
    if values["health_for"] < values["evaluation_interval"] or values["threshold_for"] < values["evaluation_interval"]:
        raise ValueError("alert hold must allow at least one group evaluation")
    if values["repeat_interval"] < values["group_interval"]:
        raise ValueError("repeat_interval must be >= group_interval")
    if profile == "internal":
        for key in ("observation_window", "event_for"):
            values[key] = duration(policy.get(key), key)
        if values["observation_window"] < 60 or values["observation_window"] <= max(values["event_for"], values["threshold_for"]):
            raise ValueError("observation_window must cover >=4 scrapes and event/threshold hold")
        for key in ("http_min_samples", "http_5xx_count", "mail_oldest_seconds",
                    "file_oldest_seconds", "backup_max_age_seconds", "restore_max_age_seconds"):
            number(policy.get(key), key, whole=True)
        for key in ("http_5xx_ratio", "inode_free_fraction"):
            number(policy.get(key), key, maximum=1)
        number(policy.get("p95_seconds"), "p95_seconds")
        mounts = policy.get("disk_mounts")
        if not isinstance(mounts, dict) or "/" not in mounts:
            raise ValueError("disk_mounts: set / and any separate Docker/data mount")
        for path, limit in mounts.items():
            if not isinstance(path, str) or not path.startswith("/") or re.search(r"[\n\r\x00]", path):
                raise ValueError("disk_mounts: absolute mountpoint required")
            number(limit, f"disk_mounts[{path}]", whole=True)
    else:
        timeout = duration(policy.get("probe_timeout"), "probe_timeout")
        scrape = duration(policy.get("probe_interval"), "probe_interval")
        if timeout >= scrape or values["health_for"] < scrape:
            raise ValueError("external probe timeout < interval <= health_for required")
        number(policy.get("cert_notice_seconds"), "cert_notice_seconds", whole=True)
    return values


def rule(uid, title, query, hold, service, summary, runbook, dashboard,
         panel, severity="warning", no_data="NoData"):
    return {
        "uid": uid, "title": title, "condition": "B",
        "data": [
            {"refId": "A", "relativeTimeRange": {"from": 600, "to": 0},
             "datasourceUid": DS,
             "model": {"datasource": {"type": "prometheus", "uid": DS},
                       "refId": "A", "expr": query, "instant": True, "range": False,
                       "editorMode": "code", "intervalMs": 15000, "maxDataPoints": 43200}},
            {"refId": "B", "relativeTimeRange": {"from": 0, "to": 0},
             "datasourceUid": "__expr__",
             "model": {"datasource": {"type": "__expr__", "uid": "__expr__"},
                       "refId": "B", "expression": "A", "type": "threshold",
                       "intervalMs": 1000, "maxDataPoints": 43200,
                       "conditions": [{"evaluator": {"params": [0.5], "type": "gt"},
                                       "operator": {"type": "and"},
                                       "query": {"params": ["B"]},
                                       "reducer": {"params": [], "type": "last"},
                                       "type": "query"}]}},
        ],
        "noDataState": no_data, "execErrState": "Error", "for": hold,
        "annotations": {"summary": summary, "runbook": runbook,
                        "__dashboardUid__": DASH[dashboard], "__panelId__": str(panel)},
        "labels": {"environment": "staging", "service": service,
                   "team": OWNER_MARKER, "severity": severity},
        "isPaused": False,
    }


def internal_rules(p):
    rules = []
    health, window, events, limits = (p[k] for k in ("health_for", "observation_window", "event_for", "threshold_for"))
    def add(uid, title, query, hold, service, summary, runbook, dashboard, panel, **kwargs):
        rules.append(rule("studify-" + uid, title, query, hold, service, summary, runbook, dashboard, panel, **kwargs))

    add("api-scrape", "API metrics unavailable", missing_bad("up", API), health, "api",
        "Prometheus no longer receives the API metrics.", "Check API, collector and network; do not assume no traffic.",
        "overview", 2, severity="critical")
    add("pg-scrape", "PostgreSQL telemetry unavailable",
        f"(({missing_bad('up', PG)}) + ({missing_bad('pg_up', PG)}) + ({no_bad_if_absent('pg_exporter_last_scrape_error', PG)})) > bool 0",
        health, "postgres", "Database or postgres exporter is unreachable.",
        "Check PostgreSQL, exporter and privileges, then inspect pool/migration.",
        "db", 1, severity="critical")
    add("node-scrape", "Host telemetry unavailable",
        f"(({missing_bad('up', NODE)}) + ({no_bad_if_absent('node_textfile_scrape_error', NODE)})) > bool 0",
        health, "node", "Host exporter or textfile telemetry is missing or failed.",
        "Check the Node Exporter, mount, permissions and host-metrics files.",
        "server", 7)

    # Readiness is an internal Docker health check, not publicly exposed.
    ready = API + ',route="/readyz"'
    total_ready = f"sum(increase({selector('studify_requests_total', ready)}[{window}]))"
    bad_ready_selector = selector("studify_requests_total", ready + ',status!~"2.."')
    bad_ready = f"sum(increase({bad_ready_selector}[{window}]))"
    # Conditional fallback to zero only when the readiness counter is observed.
    add("ready-failing", "API readiness failure",
        f"(({bad_ready} or on() (0 * {total_ready})) > bool 0)",
        events, "api", "At least one readiness probe returned a non-success status.",
        "Check PostgreSQL, pool wait and the last migration. A live API is not necessarily ready.",
        "overview", 3, severity="critical")
    add("ready-missing", "Readiness observations missing",
        f"({total_ready} <= bool 0) or on() max(absent({selector('studify_requests_total', ready)}))",
        health, "api", "Readiness counter is missing or no probe ran in the observation window.",
        "Inspect the API container health check and Prometheus.",
        "overview", 3)

    total = f"sum(increase({selector('studify_requests_total', APP)}[{window}]))"
    error_selector = selector("studify_requests_total", APP + ',status=~"5.."')
    errors = f"(sum(increase({error_selector}[{window}])) or on() (0 * {total}))"
    # Absolute failures catch sparse traffic; ratio needs the explicitly agreed sample floor.
    failures = (f"(({errors} >= bool {p['http_5xx_count']}) + "
                f"(({total} >= bool {p['http_min_samples']}) * "
                f"(({errors} / clamp_min({total}, 1)) >= bool {p['http_5xx_ratio']}))) > bool 0")
    add("http-5xx", "Application HTTP 5xx", failures, limits, "api",
        f"HTTP 5xx count/ratio exceeds the agreed limits in {window}.",
        "Inspect routes, release and correlation IDs; exclude health checks.",
        "overview", 5, no_data="OK")
    n = f"sum(increase({selector('studify_http_request_duration_seconds_count', APP)}[{window}]))"
    q = f"histogram_quantile(0.95, sum by (le) (increase({selector('studify_http_request_duration_seconds_bucket', APP)}[{window}])))"
    add("http-p95", "Application p95 latency",
        f"(({q} > bool {p['p95_seconds']}) and on() ({n} >= {p['http_min_samples']}))",
        limits, "api", f"Application p95 exceeds the agreed limit with enough samples in {window}.",
        "Find the slowest routes, release and PostgreSQL pool contention.",
        "overview", 6, no_data="OK")

    ok = selector("studify_queue_scrape_success", API)
    add("queue-scrape", "Queue metrics unavailable", missing_bad("studify_queue_scrape_success", API),
        health, "workers", "The API could not read queue counts from PostgreSQL.",
        "Investigate the DB and API; missing queue values are NOT an empty queue.", "jobs", 1)
    for queue, key in (("mail", "mail_oldest_seconds"), ("file_cleanup", "file_oldest_seconds")):
        age = selector("studify_queue_oldest_ready_seconds", API + f',queue="{queue}"')
        add("queue-" + queue.replace("_", "-"), f"{queue} oldest ready job",
            f"(max({age}) > bool {p[key]}) and on() (min({ok}) == 1)",
            limits, queue, "The oldest eligible job is overdue beyond the agreed limit.",
            "Inspect workers, queue states, DB/SMTP and recent retries.", "jobs", 4)
    for suffix, metric, extra, title, panel in (
        ("mail-exhausted", "studify_mail_delivery_total", ',outcome="exhausted"', "SMTP exhausted", 6),
        ("worker-errors", "studify_worker_outcomes_total", ',outcome="error"', "Background worker errors", 7),
    ):
        query = f"sum(increase({selector(metric, API+extra)}[{window}])) > bool 0"
        add(suffix, title, query, events, "workers", "At least one recorded exhausted/error outcome.",
            "Inspect worker errors and action-specific queue status. Verify recovery.", "jobs", panel)

    for mount, min_bytes in p["disk_mounts"].items():
        suffix = hashlib.sha256(mount.encode()).hexdigest()[:10]
        m = NODE + ",mountpoint=" + literal(mount) + ',fstype!~"tmpfs|devtmpfs|squashfs"'
        avail, free, files = (selector(s, m) for s in ("node_filesystem_avail_bytes", "node_filesystem_files_free", "node_filesystem_files"))
        add("disk-" + suffix, f"Low available disk space ({mount})",
            f"min({avail}) < bool {min_bytes}", limits, "node",
            "Available disk bytes are below the agreed limit.",
            "Check storage used by containers, backups, logs and volumes.", "server", 3)
        add("inode-" + suffix, f"Low free inodes ({mount})",
            f"min({free} / ({files} > 0)) < bool {p['inode_free_fraction']}",
            limits, "node", "Free inode fraction is below the agreed limit.",
            "Inspect volumes and directories with many small files.", "server", 4)

    for event, key, label in (("backup", "backup_max_age_seconds", "Backup"),
                               ("verified_restore", "restore_max_age_seconds", "Verified restore")):
        av = f"min({selector('studify_last_'+event+'_available', NODE)})"
        age = f"max(time() - {selector('studify_last_'+event+'_timestamp_seconds', NODE)})"
        q = (f"(((1 - {av}) and on() ({av} == 0)) or on() "
             f"(({age} > bool {p[key]}) and on() ({av} == 1))) and on() "
             f"(max({selector('node_textfile_scrape_error', NODE)}) == 0)")
        add(event.replace("_", "-"), f"{label} missing or stale", q, limits, "node",
            f"{label} is explicitly missing or too old.",
            "Verify backup/restore job and its source-project success marker; never infer a recent copy.",
            "db", 10)
    return rules


def external_rules(p):
    result = []
    for service in ("external-web", "external-api"):
        matcher = BASE + f',job="studify-https",service="{service}"'
        result.append(rule("studify-" + service + "-down", f"{service} HTTPS unavailable",
                           missing_bad("probe_success", matcher), p["health_for"], service,
                           "Independent HTTPS probe failed or disappeared.",
                           "Check external monitor, DNS, certificate, Caddy, API and VPS access.",
                           "overview", 1, severity="critical"))
        expiry = selector("probe_ssl_earliest_cert_expiry", matcher)
        result.append(rule("studify-" + service + "-cert", f"{service} certificate near expiry",
                           f"min({expiry} - time()) < bool {p['cert_notice_seconds']}", p["threshold_for"], service,
                           "Observed TLS expiry is inside the agreed notice interval.",
                           "Check certificate renewal and validity from the independent host.",
                           "server", 6, no_data="NoData"))
    return result


def routing(p, receiver):
    name = "Studify operations"
    if receiver == "local-test":
        integration = {"uid": "studify-test-webhook", "type": "webhook",
                       "settings": {"url": "http://studify-alert-test-sink:8080/notification", "httpMethod": "POST"},
                       "disableResolveMessage": False}
    elif receiver == "telegram-env":
        integration = {"uid": "studify-telegram", "type": "telegram",
                       "settings": {"bottoken": "$STUDIFY_ALERT_BOT_TOKEN",
                                    "chatid": "$STUDIFY_ALERT_CHAT_ID",
                                    "message": '{{ template "studify.notice" . }}'},
                       "disableResolveMessage": False}
    else:
        raise ValueError("explicit supported receiver required")
    root = {"orgId": 1, "receiver": name,
            "group_by": ["alertname", "environment", "service"],
            "group_wait": p["group_wait"], "group_interval": p["group_interval"],
            "repeat_interval": p["repeat_interval"]}
    ret = {"apiVersion": 1,
           "contactPoints": [{"orgId": 1, "name": name, "receivers": [integration]}],
           "templates": [{"orgId": 1, "name": "studify-notice", "template": TEMPLATE}],
           "policies": [root]}
    # Root notification routes cannot be muted. If approved, mute only the Studify child route.
    maintenance = p.get("maintenance")
    if maintenance is not None:
        if not isinstance(maintenance, list) or not maintenance:
            raise ValueError("maintenance: require explicit Alertmanager time_interval objects")
        allowed = {"times", "weekdays", "days_of_month", "months", "years", "location"}
        for interval in maintenance:
            if (not isinstance(interval, dict) or not interval or set(interval) - allowed
                    or "times" not in interval or "location" not in interval):
                raise ValueError("maintenance: explicit times and timezone required")
            if not isinstance(interval["times"], list) or not interval["times"]:
                raise ValueError("maintenance: empty times")
            for part in interval["times"]:
                if not isinstance(part, dict) or set(part) != {"start_time", "end_time"}:
                    raise ValueError("maintenance: start_time/end_time required")
                if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", str(part["start_time"])) or not re.fullmatch(r"(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)", str(part["end_time"])):
                    raise ValueError("maintenance: HH:MM times")
        ret["muteTimes"] = [{"orgId": 1, "name": "studify-maintenance",
                            "time_intervals": maintenance}]
        root["routes"] = [{"receiver": name, "object_matchers": [["team", "=", OWNER_MARKER]],
                           "mute_time_intervals": ["studify-maintenance"]}]
    return ret


def https_origin(value):
    try:
        u = urlsplit(value)
        # Exclude userinfo, path, queries, fragments and ambiguous syntax.
        hostname = u.hostname
        port = u.port
        if (u.scheme != "https" or not hostname or u.username is not None or u.password is not None
                or u.path not in ("", "/") or "?" in value or "#" in value or re.search(r"[\s\\]", value)
                or not re.fullmatch(r"[A-Za-z0-9.\-]+|\[[0-9A-Fa-f:]+\]",
                                    u.netloc.rsplit(":", 1)[0] if port is not None else u.netloc)):
            raise ValueError()
        if port == 0:
            raise ValueError()
    except (ValueError, AttributeError, TypeError):
        raise ValueError("origin: use only an approved HTTPS origin (optional port), no userinfo, path or query") from None
    return "https://" + u.netloc


def external_configs(p, origin):
    origin = https_origin(origin)
    targets = [
        {"targets": [origin + "/"], "labels": {"environment": "staging", "service": "external-web",
                                               "probe_module": "studify_web"}},
        {"targets": [origin + "/api/auth/session"], "labels": {"environment": "staging", "service": "external-api",
                                                               "probe_module": "studify_api"}}]
    prom = {"global": {"scrape_interval": p["probe_interval"],
                       "scrape_timeout": p["probe_timeout"],
                       "evaluation_interval": p["evaluation_interval"]},
            "scrape_configs": [{"job_name": "studify-https", "metrics_path": "/probe",
                                "static_configs": targets,
                                "relabel_configs": [
                                    {"source_labels": ["__address__"], "target_label": "__param_target"},
                                    {"source_labels": ["probe_module"], "target_label": "__param_module"},
                                    {"source_labels": ["service"], "target_label": "instance"},
                                    {"target_label": "__address__", "replacement": "blackbox:9115"},
                                    {"regex": "probe_module", "action": "labeldrop"}]}]}
    def module(regex, accept):
        return {"prober": "http", "timeout": p["probe_timeout"],
                "http": {"method": "GET", "valid_status_codes": [200], "fail_if_not_ssl": True,
                         "follow_redirects": False, "headers": {"Accept": accept},
                         "fail_if_body_not_matches_regexp": [regex]}}
    # No cookies or login. Verify the unauthenticated JSON response so a static SPA
    # fallback or a login-page 200 cannot mask API loss. This does not exercise DB readiness.
    blackbox = {"modules": {
        "studify_web": module(r"(?i)<title>Studify</title>", "text/html"),
        "studify_api": module(r'^\s*\{\s*"authenticated"\s*:\s*false\s*\}\s*$', "application/json")}}
    return {"prometheus.yaml": prom, "blackbox.yaml": blackbox}


def build(profile, p, receiver, origin=None):
    if profile not in ("internal", "external") or not isinstance(p, dict):
        raise ValueError("invalid profile/policy")
    require_policy(profile, p)
    rules = internal_rules(p) if profile == "internal" else external_rules(p)
    for r in rules:
        r["labels"]["owner"] = p["owner"]
    config = {"alerting/rules.yaml": {"apiVersion": 1, "groups": [{
        "orgId": 1, "name": "Studify-" + profile, "folder": "Studify Alerts",
        "interval": p["evaluation_interval"], "rules": rules}]},
              "alerting/routing.yaml": routing(p, receiver)}
    if profile == "external":
        config.update(external_configs(p, origin))
    return config


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=["internal", "external"], required=True)
    parser.add_argument("--policy", type=Path, required=True)
    parser.add_argument("--receiver", choices=["local-test", "telegram-env"], required=True)
    parser.add_argument("--output", type=Path, required=True, help="new directory outside live provisioning")
    parser.add_argument("--authorized-origin", help="explicitly approved external HTTPS origin; no traffic sent")
    args = parser.parse_args()
    try:
        p = json.loads(args.policy.read_text())
        config = build(args.profile, p, args.receiver, args.authorized_origin)
        out = args.output.resolve()
        active = (Path(__file__).resolve().parents[1] / "grafana/provisioning").resolve()
        if out == active or active in out.parents:
            raise ValueError("refusing to write active repository provisioning")
        out.mkdir(mode=0o755, parents=False, exist_ok=False)
        for path, obj in config.items():
            f = out / path
            f.parent.mkdir(exist_ok=True)
            with f.open("x", encoding="utf-8") as handle:
                # JSON is a YAML subset. Grafana reads .yaml provisioning.
                json.dump(obj, handle, ensure_ascii=False, indent=2)
                handle.write("\n")
        print(f"Generated {len(config)} staged configuration files; no service or notification started.")
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
