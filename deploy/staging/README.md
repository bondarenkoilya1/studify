# Studify staging

The staging Compose project runs production API and frontend images behind
Caddy. PostgreSQL and the API communicate over Docker networks. The edge
publishes HTTP and HTTPS. The optional Mailpit profile publishes its inbox on
loopback. PostgreSQL, uploads and certificates have dedicated volumes.

## Build and start locally

From the repository root, copy the staging environment template and restrict
access to it. Set a fresh PostgreSQL password and distinct JWT keys with
`openssl rand -hex 32`. Set independent STUDIFY_GRAFANA_PASSWORD and
STUDIFY_METRICS_PASSWORD values with separate calls to
`openssl rand -hex 32` before startup. Generate the TOTP key with
`openssl rand -base64 32`.

```sh
cp deploy/staging/staging.env.example .env.staging
chmod 600 .env.staging
# Fill the required settings before continuing.
deploy/staging/host-metrics.py studify-staging init
git fetch origin main
export STUDIFY_RELEASE=$(git rev-parse origin/main)
deploy/staging/build.sh "$STUDIFY_RELEASE" https://localhost:14443
docker compose -p studify-staging --env-file .env.staging \
  -f deploy/staging/compose.yaml --profile mail-test up -d --wait --wait-timeout 90
```

The build uses the selected Git revision for the API, frontend and migrations.
Set `STUDIFY_RELEASE` in `.env.staging` as well to retain it across shell sessions.
The frontend image includes the HTTPS origin as its API base URL. Rebuild it for
a different origin. The local application listens on `https://localhost:14443`
and the development inbox listens on `http://localhost:18025`.

Export the Caddy root certificate and use it to verify the local HTTPS endpoint.
A browser or test device can trust this certificate through its certificate
settings. Keep the private signing key inside the Caddy volume.

```sh
studify_ca=$(mktemp)
docker compose -p studify-staging --env-file .env.staging \
  -f deploy/staging/compose.yaml exec -T edge \
  cat /data/caddy/pki/authorities/local/root.crt > "$studify_ca"
curl --fail --cacert "$studify_ca" https://localhost:14443/api/auth/session
```

For a hosted environment set `STUDIFY_DOMAIN` to the staging DNS name,
`STUDIFY_WEB_ORIGIN` to the matching HTTPS origin, and bind the edge on ports
80 and 443. Caddy uses the domain's DNS and reachable edge ports for certificate
issuance. Set the SMTP host, STARTTLS port, sender and any credentials supplied
by the mail provider. Start the hosted project with its normal Compose services.
The Mailpit profile is intended for local inbox verification.

## Staging monitoring

Before any Compose command add a dedicated STUDIFY_GRAFANA_PASSWORD to the
ignored .env.staging file (mode 600). Use a fresh value from
`openssl rand -hex 32`. The default username is `operator`. These settings
initialize the first admin on an empty Grafana volume. Rotate existing
credentials in Grafana and update your secret store. Anonymous access and
self-registration are disabled. Keep the dev instance local.

Grafana listens only on 127.0.0.1:13000 on the host. For a remote VPS, run
`ssh -N -L 127.0.0.1:13000:127.0.0.1:13000 user@staging-host` and open
http://127.0.0.1:13000 locally. Use a distinct STUDIFY_GRAFANA_PORT for
projects running side by side. Prometheus has no published host port.
Grafana queries http://api:9090 over the private network using datasource
UID `studify-prometheus`. In Explore verify
`up{job="studify-staging",environment="staging",service="api"}` equals 1.

Prometheus shares the API network namespace to scrape 127.0.0.1:9091
every 15 seconds. The dev job `studify-dev` runs in a separate Prometheus.
Recreate Prometheus when changing the mounted configuration. The named
volumes preserve Grafana state and Prometheus history across releases.
Retention is 15 days or 2 GiB of blocks, whichever comes first. Reserve
additional space for the WAL, head chunks, compaction and Grafana data.
Application backups exclude these monitoring volumes.

Always include prometheus when replacing api. A standalone API stop/start
can leave Prometheus attached to the old namespace even if its own health
check passes. The backup script stops and resumes both in order. Expect a
gap during maintenance. After an unexpected restart, run the smoke check.
If Grafana cannot reach api:9090 after API recovery, run the following.

```sh
docker compose -p studify-staging --env-file .env.staging \\
  -f deploy/staging/compose.yaml up -d --no-deps --force-recreate --wait prometheus
deploy/staging/check.sh .env.staging studify-staging
```

### Database, host and background jobs

Use Python 3.9+ on the deployment host. Before the first Compose start, run
`deploy/staging/host-metrics.py studify-staging init` as the deployment user.
Use the exact Compose project name throughout. Set a new random
`STUDIFY_METRICS_PASSWORD` in the protected environment file for each project.
Reserve the role name `studify_metrics` for the exporter. The one-shot
pg-monitor-init job sets its password and statement timeout policy. The role
only requires CONNECT and the public catalog aggregates. It receives no
application table grants or pg_monitor membership. PostgreSQL Exporter does
not collect statement text or parameters. Only database size, connection,
lock, deadlock and exporter health series reach Prometheus.

On a Linux VPS add the second Compose file for host metrics. The overlay
gives the unprivileged exporter a read-only host root mount and the host PID
namespace. Review this access before enabling it. Both exporters stay on the
private network. Docker Desktop reports its Linux VM and container mounts.
Do not use these readings to set VPS thresholds.

```sh
deploy/staging/host-metrics.py studify-staging init
docker compose -p studify-staging --env-file .env.staging \\
  -f deploy/staging/compose.yaml -f deploy/staging/compose.linux.yaml \\
  up -d --wait --wait-timeout 90
deploy/staging/host-metrics.py studify-staging
deploy/staging/check.sh .env.staging studify-staging
```

Use the same file pair for future full Linux deployments. If upgrading an
existing installation, recreate Prometheus to load its new scrape jobs.
Verify `node_filesystem_avail_bytes{mountpoint="/"}` and
`node_filesystem_files_free{mountpoint="/"}` against the server's df output.
Check the storage mount for Docker as well when it is on another disk.

Schedule the following in the deployment user's crontab, adjusting the path.
The script reads restart counts and start times through the host Docker CLI.
No monitoring container receives the Docker socket. It assumes one container
per service. Docker resets the restart count on replacement. Check start time
changes as well. If the snapshot is missing or over 180 seconds old, check the
scheduler before interpreting the values.

```cron
* * * * * /opt/studify/deploy/staging/host-metrics.py studify-staging
```

The ignored directory `deploy/staging/.metrics/PROJECT` stores only numeric
textfiles. Preserve it between deployments. Initialization creates
`studify_last_backup_available` and `studify_last_verified_restore_available`
with value 0 until each result exists. A successful checksummed backup
records its Unix timestamp. After the restore drill below, record the
verified result for the **source project** only after all checks pass.
A successful pg_restore alone does not count. The disposable automated
drill writes only to its own project. Inspect freshness with
`time() - studify_last_backup_timestamp_seconds` and
`time() - studify_last_verified_restore_timestamp_seconds`. Missing series
or a textfile scrape error indicate unavailable telemetry.

The Go pool exposes `go_sql_*` with db_name=studify. Use rates of
`go_sql_wait_count_total` and `go_sql_wait_duration_seconds_total` to
diagnose contention. Queue states assume the current single API instance
and one worker per queue. The in_progress sample matches the worker's
current job at collection time. Deferred includes scheduled retries and
unexpired leases left by a previous process. The oldest ready age measures
seconds since the earliest eligible attempt. It is zero for an empty
ready queue. If `studify_queue_scrape_success` is 0, counts and age disappear.
Keep gaps visible in Grafana.

## Upgrade and roll back

Take a coordinated backup before updating the release. Build the new Git SHA,
set it as `STUDIFY_RELEASE` and run Compose `up --wait` again. The migration
service records applied SQL files and their checksums in PostgreSQL, then the
API starts. It can rerun against the same release. Its initial run expects a
fresh schema or a [verified baseline](../../SETUP.md#migrations).
The selected revision supplies both the runner and SQL files. A failed
batch rolls back its schema changes and journal entries together.
Inspect the release against the running database without applying changes:

```sh
docker compose -p studify-staging --env-file .env.staging \
  -f deploy/staging/compose.yaml run --rm --no-deps migrate status
```

An image rollback selects the previously built API and edge images while
retaining the schema and data. Check the older revision for compatibility
with the migrated schema. On the local stack, run the following with
`STUDIFY_RELEASE` set to the previous SHA.

```sh
docker compose -p studify-staging --env-file .env.staging \
  -f deploy/staging/compose.yaml up -d --no-deps --wait --wait-timeout 90 api edge prometheus
```

If the older revision requires an earlier schema, restore the matching backup
into a fresh project and verify it before switching traffic.

## Backup and restore drill

Choose a new backup directory. The script briefly stops a running API, dumps
the database and archives its data volume, verifies the checksums, then resumes
the API. Retain the environment secrets in your secret store so a restored API
can decrypt TOTP data and queued mail.

```sh
deploy/staging/data.sh backup .env.staging studify-staging ../studify-staging-backup
```

Restore into a fresh project using a copy of the environment file and a separate
proxy subnet. To reuse the local ports and origin, stop the source edge, API
and inbox first. Retain the original encryption key in the restore environment.

```sh
cp .env.staging .env.staging.restore
chmod 600 .env.staging.restore
cat >> .env.staging.restore <<'VARS'
STUDIFY_GRAFANA_PORT=13001
STUDIFY_PROXY_SUBNET=172.29.43.0/29
STUDIFY_PROXY_IP_RANGE=172.29.43.4/30
STUDIFY_PROXY_IP=172.29.43.2
VARS
deploy/staging/host-metrics.py studify-staging-restore init
deploy/staging/data.sh restore .env.staging.restore studify-staging-restore ../studify-staging-backup
docker compose -p studify-staging-restore --env-file .env.staging.restore \
  -f deploy/staging/compose.yaml --profile mail-test up -d --wait --wait-timeout 90
```

Verify sign-in, a subject and a known attachment through HTTPS. Compare the
attachment's content hash with the source. Confirm a second account receives
404 for the private attachment. Export the restore project's Caddy root
certificate for this drill. Stop the restore project and restart the source
project once the checks pass. Record the successful verification with
`deploy/staging/host-metrics.py studify-staging verified_restore`.

## Release smoke check

The Playwright suite can target the running Compose stack. The local CA option
is restricted to a single HTTPS loopback origin. Keep TLS verification enabled
when pointing the suite at a hosted environment.

```sh
cd frontend
E2E_EXISTING_SERVER=1 E2E_ALLOW_LOCAL_CA=1 \
  E2E_WEB_URL=https://localhost:14443 E2E_API_URL=https://localhost:14443 \
  E2E_MAILPIT_URL=http://localhost:18025 bun run test:e2e
```

Set `E2E_BROWSER=webkit` to repeat the browser suite using WebKit. For another
full local run, restart the isolated API after the preceding suite to reset
its in-memory registration rate limiter.

## Security reports

GitHub Actions runs Govulncheck with the production Go version, checks the
Bun lockfile, and builds and scans the API, Caddy edge, and migration
images with Trivy. Open the workflow's summary or download the
`go-vulnerabilities`, `bun-vulnerabilities`, and
`release-image-vulnerabilities` artifacts for the individual findings.
The security-review job reads all five reports. Missing files, invalid
reports and scanner failures fail CI. Gitleaks independently blocks findings
in both the checkout and history. Keep development ports on loopback.
Grafana's local admin credentials must never be exposed via a tunnel, a
published interface or a reverse proxy. Staging uses separate credentials.

### Reviewing critical findings

Download the artifacts with `gh run download RUN_ID -D reports` and run
`python3 scripts/security_gate.py reports` from the repository root.
Review the summary before release. It lists Bun and Trivy critical entries
and Go call paths. A Go SARIF error describes reachability, not severity.
Check the advisory, affected code, actual inputs and runtime image. Record
the evidence in the PR. Unconfirmed findings are informational.

For a confirmed critical issue that affects Studify, copy its exact summary
key into `scripts/confirmed-critical.json` with an `evidence` field linking
the review. This blocks CI until fixed. Remove the entry in the fix PR
once the finding disappears. Stale decisions fail the check.

If a release must proceed temporarily, obtain reviewer approval in the PR
for an `exception` on that single key. Include the responsible owner, issue,
mitigation and first blocked UTC date. Remove it when fixed. Extensions
require a new review. Example with fictional data

```json
{
  "bun/example/GHSA-example": {
    "evidence": "Issue #42 confirms critical impact on the release path",
    "exception": {
      "owner": "example-team",
      "ticket": "#42",
      "reason": "Affected route disabled pending patch",
      "expires": "2026-12-31"
    }
  }
}
```

Scanner references include [Govulncheck](https://go.dev/doc/security/vuln/) ·
[Bun audit](https://bun.sh/docs/pm/cli/audit) ·
[Trivy image scans](https://trivy.dev/docs/latest/target/container_image/)

## Pilot verification

Before inviting pilot users, record the following against the staging Git SHA.

- HTTPS sign-in, registration, email confirmation, password reset and 2FA.
- Task creation, search and a reminder link on physical iOS Safari and Android
  Chrome, including the redirect back to the task after sign-in.
- A successful restore with identical attachment contents and a successful
  image rollback rehearsal.

### Readiness and privacy

Run `deploy/staging/check.sh .env.staging studify-staging` after each rollout.
It verifies the HTTPS frontend and session endpoint, checks that Caddy returns
404 for internal endpoints, then checks the probes and queue metrics from the
API container. It also checks anonymous Grafana access is denied and waits
for a fresh successful staging scrape from the Grafana network. For localhost it reads Caddy's public CA without changing the
system trust store.

| Request inside the API container | Healthy | Dependency failure |
| --- | --- | --- |
| GET 127.0.0.1:8080/livez | 200 | 200 while the server responds |
| GET 127.0.0.1:8080/readyz | 200 | 503 on failed database ping or one-second timeout |
| GET 127.0.0.1:9091/metrics | queue scrape success 1 | queue scrape success 0 |

Compose waits for readiness before starting Caddy. A later unhealthy state
does not automatically stop traffic. On a disposable stack only, stop
PostgreSQL, check both probes from the API container, restart PostgreSQL
and repeat the smoke check. For a rollback across the introduction of
/readyz, use the previous release's Compose healthcheck as well as its
image tags. The older API only supports /api/auth/session.

### Rehearse the closed pilot

Use a fresh stack with the mail-test profile. From frontend, run the
following once per engine. The test creates a synthetic account, verifies
email, creates a subject and timed task, checks the calendar through the API,
schedules a reminder, waits for Mailpit to receive it, checks the exact URL,
opens the task and exports and deletes the account.

```sh
E2E_EXISTING_SERVER=1 E2E_ALLOW_LOCAL_CA=1 E2E_PILOT=1 E2E_MOBILE=1 E2E_BROWSER=webkit \
  E2E_WEB_URL=https://localhost:14443 E2E_API_URL=https://localhost:14443 \
  E2E_MAILPIT_URL=http://localhost:18025 bun run test:e2e --grep 'pilot follows'
```

Repeat with E2E_BROWSER=chromium. The mobile profiles emulate iPhone 13 and Pixel 5 respectively. Keep the synthetic tests off real inboxes.
Use [the pilot record](PILOT.md) for physical-device and hosted checks.

## API logs and disk budget

The staging API writes JSON with `environment=staging`, `service=api` and
`release` from the same STUDIFY_RELEASE Git SHA used for the image tag.
Request duration is in milliseconds (`duration_ms`). The path is a route
template or `unknown`. Successful health checks are DEBUG only. A 503 on
`/readyz` indicates a failed database readiness check. Inspect the database
and pool before restarting the API. Driver errors retain SQLSTATE or SMTP
status when available. Generic errors may show only a Go type.

To find related entries, use the UUID from the response X-Correlation-ID
header and adjust the time window if necessary.

```sh
id='00000000-0000-4000-8000-000000000000'
docker compose -p studify-staging --env-file .env.staging \
  -f deploy/staging/compose.yaml logs --no-log-prefix --no-color --since 1h api \
  | grep -F -- "$id"
```

Both Compose projects use Docker json-file rotation with three 10 MiB files
per container. Budget about 30 MiB per container, 270 MiB for staging
including both one-shot jobs, 300 MiB with Mailpit, and 210 MiB for all seven dev
services. Allow extra space for metadata, large records, old containers and
volumes. Rotation settings take effect on container creation. Capture relevant
logs before replacing a container.

## Индексация

Стейджинг и локальная сборка всегда закрыты по умолчанию. Подготовка отдельной публичной главной, двойное включение режима на build/edge и критерии проверки: [frontend/SEO_LAUNCH.md](../../frontend/SEO_LAUNCH.md).
