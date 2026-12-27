# Studify staging

The staging Compose project runs production API and frontend images behind
Caddy. PostgreSQL and the API communicate over Docker networks. The edge
publishes HTTP and HTTPS. The optional Mailpit profile publishes its inbox on
loopback. PostgreSQL, uploads and certificates have dedicated volumes.

## Build and start locally

From the repository root, copy the staging environment template and restrict
access to it. Set a fresh PostgreSQL password and distinct JWT keys with
`openssl rand -hex 32`. Generate the TOTP key with
`openssl rand -base64 32`.

```sh
cp deploy/staging/staging.env.example .env.staging
chmod 600 .env.staging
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
  -f deploy/staging/compose.yaml up -d --no-deps --wait --wait-timeout 90 api edge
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
STUDIFY_PROXY_SUBNET=172.29.43.0/29
STUDIFY_PROXY_IP_RANGE=172.29.43.4/30
STUDIFY_PROXY_IP=172.29.43.2
VARS
deploy/staging/data.sh restore .env.staging.restore studify-staging-restore ../studify-staging-backup
docker compose -p studify-staging-restore --env-file .env.staging.restore \
  -f deploy/staging/compose.yaml --profile mail-test up -d --wait --wait-timeout 90
```

Verify sign-in, a subject and a known attachment through HTTPS. Compare the
attachment's content hash with the source. Confirm a second account receives
404 for the private attachment. Export the restore project's Caddy root
certificate for this drill. Stop the restore project and restart the source
project once the checks pass.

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
published interface or a reverse proxy. Staging does not deploy Grafana.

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
API container. For localhost it reads Caddy's public CA without changing the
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
