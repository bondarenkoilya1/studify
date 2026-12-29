# D11.6 — staged alerting and an independent external monitor

**Prepared, not activated.** None of these files are picked up by the existing
Studify Compose by default. No receiver, real server, Telegram credentials or
threshold is configured. Do not mount generated alerting on the working stand
until the operator approves the policy and the tests below pass.

## 1. Ownership / collect baseline

One agreed operator owns the two Grafana notification configurations. Internal
rules run near the application's Prometheus. The external host has its own
Grafana (the same alert engine and routing template), Prometheus and Blackbox
Exporter; only its HTTPS/TLS rules are local to that host. There is deliberately
no fallback to the monitored VPS for notification.

Measure on the intended **Linux VPS**, not Docker Desktop: baseline p95 and
sample counts, error count and rate, mail and cleanup ready age, backup and
verified restore schedule, available space/inodes on every data mount. Note
expected recovery and detection times. Agree the alert holds and lookbacks,
evaluation interval (a multiple of Grafana's 10-second scheduler), recipient, grouping/repeat interval and quiet windows with
the accountable owner. Copy [policy.pending.json](policy.pending.json) outside
Git and replace the nulls. The generator refuses an unset/invalid policy.
Thresholds and sample numbers in the unit test are fictitious and must never be
used as operational targets.

The alert expressions distinguish missing series from measured values:
- API, PostgreSQL and Node scrapes explicitly detect absent/down targets.
- Internal readiness uses the existing GET /readyz **inside** the API container.
  It detects a failing probe as well as a missing/stalled probe counter.
- The HTTP absolute 5xx count can fire even on sparse traffic; the 5xx ratio
  and p95 alert require the agreed minimum number of observations. The two
  traffic rules deliberately do not alert on insufficient samples (Grafana
  NoDataState=OK (Normal in UI)), not because latency/errors are assumed to be zero.
  Separate scrape/readiness rules cover loss of collection.
- The queue collector's failure is explicit; absent counts/age stay absent.
  Exhausted deliveries and worker errors are discrete events, not latency SLAs.
- Disk/inode rules cover the specified mounts. Verify / and each separate
  data/Docker mount against df. Backup age is only calculated for a verified
  marker from the source project; missing/failed textfile telemetry is separate.
- Grafana treats other no-data and evaluation failures as alerts, not a healthy
  measurement. The owner should test and tune grouping to avoid duplicate pages.

## 2. Generate, inspect, and test before activation

From the repository root, offline tests:

```sh
python3 -B -m unittest discover -s scripts -p 'test_studify_alerting.py' -v
```

Generate files **into a NEW directory outside live provisioning** with the
chosen policy and receiver. The generator does not read tokens or contact
anything. The generated JSON documents are valid YAML provisioning inputs.
The local-test receiver is hardcoded to an isolated fixture service, not Telegram.

Example commands for an operator only after agreement; paths are placeholders:

```sh
python3 scripts/studify_alerting.py --profile internal \
  --policy /private/internal-policy.json --receiver local-test \
  --output /private/new-test-alert-config
python3 scripts/studify_alerting.py --profile external \
  --policy /private/external-policy.json --receiver local-test \
  --authorized-origin https://approved-test-origin.invalid \
  --output /private/new-test-external-config
```

In an isolated Compose test project with no live secrets or data, add
compose.alerting.yaml (internal profile only, alongside staging compose.yaml)
and this directory's compose.test-receiver.yaml. Specify absolute paths using
STUDIFY_INTERNAL_CONFIG_DIR, STUDIFY_ALERT_SINK_SCRIPT, and a reviewed pinned
Python image in STUDIFY_ALERT_TEST_PYTHON_IMAGE. The sink is a private Docker
service logging only firing/resolved counts. The overlay attaches to the same
named private project bridge on either fixture. No host port is needed for the receiver. Confirm test Grafana loads all rules/contact
points, then use an isolated failure/recovery for each signal. Capture local
firing and resolved counts, times, dashboards, and proposed first action.
Inspect Grafana's preview and synthetic events before authorizing any real
notification. Offline unit tests cannot substitute for Grafana's expression
parser and end-to-end provisioning.

Generated policy replaces Grafana's notification policy for organization 1.
Only mount on a dedicated Studify Grafana after reviewing/exporting existing
rules and routing. Do not overwrite another application's routing. Grouping and
repeat times come from the approved policy. Optional maintenance accepts
explicit Alertmanager time_interval objects with time zone, times and selected
days. It applies to the Studify child route (not global root). Confirm maintenance
and restored routing in test. Missing values must be resolved in the test
instance rather than suppressed.

## 3. External monitor on an independent host

Use a **separate machine/failure domain**, with an approved network route to
the hosted HTTPS origin (VPN or access gateway for a closed pilot). Do not
open the application's private ports or expose exporter/Grafana endpoints.
Use a certificate trusted by the independent Blackbox host; for an approved
private CA, provision the proper trust anchor for that host. Never disable
certificate or hostname verification. A separate monitor detects loss of the
application VPS even when all its containers are gone, but cannot notify about
its own complete loss; review that failure domain with the operator.

The generator creates two GET probes under job studify-https, environment
staging: frontend / (requires a 200 HTTPS response with the Studify title),
and /api/auth/session (requires a 200 HTTPS response with the unauthenticated
JSON body). Redirects are rejected. No cookies, login, POST, /livez, /readyz or
/metrics are sent externally. A static SPA fallback or login page cannot satisfy
the API probe. The session endpoint intentionally does not prove PostgreSQL
readiness without a session cookie; internal readiness/queue alerts cover
that case. The external labels use stable service names external-web and
external-api rather than embedding the origin URL in alert messages.

Metrics use probe_success and probe_ssl_earliest_cert_expiry, matching the
overview/server dashboard panels. These panels show data in the independent
Grafana. The main VPS Grafana has no external data connection by default, so
those panels correctly show no data there; don't expose Prometheus publicly
just to populate them.

Use the supplied compose.yaml **only on that independent host** once the
route and actual test origin are authorized. Supply STUDIFY_EXTERNAL_CONFIG_DIR
as an absolute generated directory, a reviewed digest-pinned Blackbox Exporter
image in STUDIFY_BLACKBOX_IMAGE and unrelated protected operator Grafana
credentials. Review Compose configuration without sharing env values.
Grafana binds loopback and references your approved private operator URL via
STUDIFY_EXTERNAL_GRAFANA_ROOT_URL. Reach it via an approved private tunnel.
The exporter and Prometheus have no published ports. Use a unique Compose
project name. There is no dependency on the monitored Studify Compose stack.

## 4. Production notification approval

After a policy, recipient and tests are explicitly approved, generate a
**different** directory with receiver telegram-env. The contact point references
STUDIFY_ALERT_BOT_TOKEN and STUDIFY_ALERT_CHAT_ID as environment variables only;
set them outside Git in a protected environment on the relevant Grafana host.
The message template restricts output to alert name, environment, service,
time, summary, dashboard link and first action; no raw values, logs, request
contents or credentials. Resolved notifications are enabled.
Do not start this overlay or send test alerts through a real Telegram bot
without recipient authorization. The owner must coordinate routing and compare
external notification to internal in the isolated test before inviting users.

## 5. Local validation (2026-12-28)

Repository base: `92bc29c`, with uncommitted D11 configuration and tests.

```sh
python3 -B -m unittest discover -s scripts -p 'test_studify_alerting.py' -v
sh scripts/test_studify_alerting_runtime.sh
```

The runtime command needs a running Docker daemon, the checked local
Grafana/Prometheus image digests, and an existing local Go builder
(`STUDIFY_ALERT_TEST_GO_IMAGE` may select another reviewed local Go image).
It does not pull images or publish ports. Each run creates a randomly named
internal Docker network and labelled scratch resources, then removes only
its own resources. No existing Studify stack is read or changed. The simulated
webhook uses a compiled local Go fixture which logs only synthetic alert names
and states; the Python sink has separate offline parsing/privacy tests. The
fixture does not perform Blackbox or Telegram requests.

Verified results:
- 9 offline tests pass; both internal and external Compose + test receiver
  overlay configurations parse with explicitly fictitious values.
- `promtool check rules`: SUCCESS, 22 expressions (18 internal for two
  fixture mountpoints, 4 external).
- Fresh Grafana actually provisioned 22 rules, local test contact point and
  notification policy. The two profiles share this disposable Grafana only
  in this test, not in production.
- After each state change the local receiver obtained new `firing` and
  `resolved` events for **15** alert names: API metrics unavailable, Queue
  metrics unavailable, API readiness failure, Application HTTP 5xx,
  Application p95 latency, mail oldest ready job, file_cleanup oldest ready
  job, SMTP exhausted, Background worker errors, Low available disk space
  (/), Low free inodes (/), Backup missing or stale, Verified restore missing
  or stale, external-api HTTPS unavailable, external-web certificate near
  expiry. A missing external probe family separately evaluated to explicit
  failure. Runtime exit code 0; labelled test containers, volumes and network
  were absent afterwards.
- Runtime exposed two provisioning constraints now enforced: no-data state
  spelling `OK` (Normal in UI) and 10-second Grafana scheduler granularity.

All thresholds, event counts and test intervals were fabricated, not measured
VPS targets. The external probe metrics were synthetic; the Blackbox image
was not available locally, so the actual HTTPS/TLS probing and independent
host failure are not verified. There was no outbound traffic or real
notification; no production recipient, credentials, or monitoring host was
configured.

## 6. Acceptance checklist

- [x] PromQL syntax checked for all generated fixture rules; representative
      expressions evaluated in the isolated Prometheus/Grafana runtime.
- [x] Fresh Grafana loaded 22 rules, local test contact point and policy;
      15 new failure/recovery notification pairs were received on the fixture.
- [ ] Policy values derived from VPS measurements and recipient agreed.
- [ ] Test approved real notification template and recipient, repeat
      suppression/grouping and maintenance window routing end-to-end.
- [ ] External host verified frontend/API HTTPS, real certificate and loss
      of a disposable test VPS/network path. Monitor remained independent.
- [ ] Correlate required D11.8 failure and recovery tests with actual agreed
      notifications, SHA, timestamps and follow-up. No production service
      should be interrupted for these tests.
