# Setup

## Requirements

- Docker with the Compose plugin
- PostgreSQL client tools (`psql`, plus `createdb`, `dropdb` and `pg_dump` for baseline), and `sha256sum` or `shasum`
- Go 1.26, only when running or checking the backend outside Docker

## Docker Compose

Create the root environment file:

```bash
make env
```

Fill the required values in `.env`. All supported root variables are listed in
`.env.example`.

- `POSTGRES_PASSWORD` is required. Generate a random URL-safe password, for
  example with `openssl rand -hex 32`.
- `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` must each be at least 32 bytes.
  Generate a separate random value for each with `openssl rand -hex 32`.
- `TOTP_ENCRYPTION_KEY` must be base64 that decodes to exactly 32 bytes:

```bash
openssl rand -base64 32
```

Start the stack:

```bash
make docker-up
```

This starts:

- PostgreSQL on `POSTGRES_HOST_PORT` (`4444` by default);
- the Go API with hot reload (`air`, configured in `backend/.air.toml`) on
  `BACKEND_HOST_PORT` (`8080` by default);
- the React frontend on `FRONTEND_HOST_PORT` (`5173` by default);
- Swagger UI on `SWAGGER_HOST_PORT` (`8081` by default);
- Mailpit, which catches every email the API sends, on `MAILPIT_WEB_PORT`
  (`8025` by default);
- Prometheus on `PROMETHEUS_HOST_PORT` (`9090` by default), scraping
  `backend:9091/metrics` on the Compose network;
- Grafana on `GRAFANA_HOST_PORT` (`3000` by default), login `admin` / `admin`.
  Dashboard JSON files go in `grafana/provisioning/dashboards/json/`.

The development stack publishes ports on 127.0.0.1 only. Use localhost
on the same machine to access these services.

Once PostgreSQL is healthy, apply pending migrations. For an existing
database without a journal, see [Migrations](#migrations) first.

```bash
make migrate-up
```

Useful commands:

```bash
make docker-ps
make docker-logs
make docker-down
make migrate-status
```

`docker-down` preserves the named volumes. To remove stored data, run
`docker compose down -v`.

## HTTPS staging

The [staging runbook](deploy/staging/README.md) covers SHA-tagged builds, the
Compose stack, the migration journal, local browser checks, backup and rollback.

## Production backend image

Build the standalone backend image from the repository root.

```bash
docker build -f backend/Dockerfile -t studify-api backend
```

The runtime image contains the compiled API and runs as UID and GID 10001.
Apply the SQL migrations to the target PostgreSQL database before starting
the new image. Configure the environment with strong secrets, the database and
SMTP connections, the public HTTPS frontend URL in `APP_URL` and the frontend
origin in `CORS_ALLOWED_ORIGINS`.

```bash
docker run --name studify-api --stop-timeout 35 \
  --env-file /path/to/studify-production.env -e ENV=production \
  --mount type=volume,src=studify-data,dst=/app/data \
  -p 127.0.0.1:8080:8080 studify-api
```

Expose the API through your HTTPS reverse proxy. For a host bind mount in
place of the named volume, make the directory writable by UID and GID 10001.
The development Compose stack continues to use the Air image.

## Rotating credentials for an existing environment

1. Identify every instance sharing the old credentials and pause authentication
   writes during the cutover. Prepare independent replacements and confirm the
   database volume and a usable backup before changing the environment.
2. Count accounts with TOTP enabled or a nonempty `totp_encrypted` value. With
   existing ciphertext, coordinate a tested re-encryption using the old and new
   keys, or arrange 2FA re-enrollment if the factors may have been exposed.
   Keep the old key protected until the migration and recovery checks pass.
3. Stop the affected API instances. For Compose, change the password of the
   existing PostgreSQL role using PostgreSQL’s `\password` command. Updating
   `POSTGRES_PASSWORD` in `.env` changes the initialization environment, while
   passwords in an existing PostgreSQL volume are changed through the database.
4. Update the environment or secret store and recreate the services with the
   same data volume. Revoke sessions and any remaining unlinked refresh tokens
   before reopening the API. Verify that old credentials are rejected and that
   fresh sign-in and 2FA work. Restore service with the new credentials if a
   restart fails after revocation.

## Backend outside Docker

Create `backend/.env` from `backend/.env.example` and fill every required value:

```bash
cp backend/.env.example backend/.env
```

`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `TOTP_ENCRYPTION_KEY`, `ISSUER`,
`APP_NAME`, `APP_URL`, and `DATABASE_URL` are required. `SERVER_ADDR` defaults
to `:8080`, `ENV` defaults to `dev`, `SMTP_HOST` / `SMTP_PORT` default to
`localhost` / `1025`. Without `CORS_ALLOWED_ORIGINS`, the server uses
`APP_URL` (an origin with an optional trailing slash). Explicit entries must
be comma-separated exact origins with scheme, host and optional port. Paths,
wildcards, user information and production HTTP are rejected. Development
Compose allows only the configured localhost frontend and Swagger ports.

Before a pilot, verify the deployed HTTPS origin through the actual proxy.
Preserve Origin, Referer and Sec-Fetch-Site headers. With a disposable account,
check sign-in, session renewal, avatar upload and logout from the trusted UI.
From an unlisted test origin, verify HTTP 403, no Set-Cookie and an unchanged
session. Check the browser network panel for the actual response. A client-side
CORS error alone does not establish that the API rejected the request.

The mail transport uses SMTP and supports Mailpit. Set `MAIL_FROM` to choose
the sender. Standalone development defaults to `noreply@studify.com` and Docker
Compose defaults to `noreply@studify.dev`. Set both `SMTP_USERNAME` and
`SMTP_PASSWORD` for authenticated delivery. SMTP operations have a five-second
timeout and use STARTTLS when the server offers it. Go's SMTP client requires
TLS for plain authentication to a remote host.

Apply migrations 000020 and 000021 before releasing the API. Registration and password
reset queue mail in PostgreSQL. Confirmation and reset messages are written in
the transaction that saves the token. The worker retries after 5 seconds,
30 seconds, 2 minutes, 5 minutes, and 10 minutes while the link remains valid.
An SMTP server can accept a message just before the worker loses its
connection. Retrying in that case may deliver a duplicate with the same link.
The `studify_mail_delivery_total` metric tracks acceptance, retries, and
terminal failures. Outbox payloads are encrypted with a purpose-derived key
from `TOTP_ENCRYPTION_KEY`. Drain the outbox before routine key rotation. For
emergency rotation, ask users to request new links after the cutover.

The reminder worker checks due tasks and subject events every ten seconds.
Reminders require a verified mailbox. For an all-day task deadline, the
worker uses midnight after the deadline in the saved time zone. Scheduled
notices follow the current deadline or exam time. Completing a task,
disabling the reminder, or clearing its date makes outstanding delivery
jobs ineligible. Reminders expire at the event. Each application instance
can run the workers against the same PostgreSQL database.

The PostgreSQL pool defaults to 20 open connections and up to 5 idle
connections per process. Tune `DB_MAX_OPEN_CONNS` and `DB_MAX_IDLE_CONNS`
for your database. Idle connections are closed after 5 minutes and all
connections are recycled after 30 minutes. Statements have a default
10-second timeout. Set `statement_timeout` in the database connection
string to override it.

The authentication rate limiter uses the request's peer address by default.
If you run the API behind a reverse proxy, set `TRUSTED_PROXY_CIDRS` to the
comma-separated networks of your proxies so the API can resolve the client
address from `X-Forwarded-For`.

In standalone development, `/metrics` defaults to the API listener. Set
`METRICS_ADDR` to run it on a separate address. In production, the default is
`127.0.0.1:9091`. Keep that listener on a private network and omit it from
public proxy routes. Docker Compose uses the internal port `9091` for backend
metrics. The Prometheus UI binds to the host loopback interface.

These Prometheus queries help diagnose the local stack.

| Symptom | PromQL |
| --- | --- |
| API or file requests returning server errors | `sum by (route) (rate(studify_requests_total{status=~"5.."}[5m]))` |
| Slow API routes | `histogram_quantile(0.95, sum by (le,route) (rate(studify_http_request_duration_seconds_bucket[5m])))` |
| SMTP retries or failed deliveries | `sum by (outcome) (increase(studify_mail_delivery_total{outcome=~"retry\|exhausted\|invalid"}[15m]))` |
| Worker failures or delayed file cleanup | `sum by (worker,outcome) (increase(studify_worker_outcomes_total{outcome=~"error\|retry"}[15m]))` |
| Ready or deferred work | `studify_queue_entries` |

`studify_queue_scrape_success` is `0` if the API cannot read the queue counts
from PostgreSQL within one second. Deferred work includes scheduled retries
and leased mail jobs. Match `X-Correlation-ID` from a failed HTTP response
with `correlation_id` in the API log. Metrics use route templates and bounded
labels.

The API allows 5 seconds to read request headers, 2 minutes to read a request,
and 3 minutes to write the response. `SIGINT` and `SIGTERM` stop new requests
and allow up to 30 seconds for active requests to finish.

PostgreSQL and Mailpit can still run in Docker:

```bash
docker compose up -d postgres mailpit
```

Run or check the backend:

```bash
make backend-run
make backend-test
make -C backend fmt-check
make -C backend vet
```

The backend Makefile loads `backend/.env` automatically when it exists.

## Frontend API client

Install frontend dependencies with `bun install --frozen-lockfile` in
`frontend/`. Both the local setup and Docker use the same `bun.lock`.

The frontend API client in `frontend/src/shared/api/generated/` is generated by
[orval](https://orval.dev) from `backend/docs/openapi.yaml`, so the OpenAPI spec
is the contract between backend and frontend. After changing an endpoint, update
the spec and regenerate the client:

```bash
cd frontend && bun run gen:api
```

Commit the generated files together with the spec change. Do not edit them by
hand: every request goes through `frontend/src/shared/api/fetcher.ts`, which
sends cookies, refreshes the session on 401, and throws `ApiError`.

## Local checks with PostgreSQL

See [load, SMTP and recovery checks](D09.md) for the disposable Docker workflow and local measurements.

Use the default Compose user and ports and a dedicated test database.
Create it once after starting the stack with the default settings:

```bash
docker compose exec -T postgres createdb -U studify studify_test
```

With a hex password generated as above, run these checks from the repository
root. The subshell keeps the database URL local to this run. Without
`STUDIFY_TEST_DATABASE_URL`, Go skips the database integration tests.

```bash
(
  set -e
  export GOTOOLCHAIN=go1.26.12
  password=$(sed -n 's/^POSTGRES_PASSWORD=//p' .env)
  export STUDIFY_TEST_DATABASE_URL="postgres://studify:${password}@127.0.0.1:4444/studify_test?sslmode=disable"
  make backend-test
  make -C backend fmt-check vet lint
)
```

Use golangci-lint v2.12.2 on PATH. For frontend checks use a standalone
Node.js 24 installation and Bun 1.4.0. On macOS an application-bundled
Node binary can reject native modules such as Oxlint and Rolldown.

```bash
cd frontend
bun install --frozen-lockfile
bun run lint
bun run test
VITE_API_URL=http://localhost:8080 bun run build
```

## Browser tests

Use a dedicated development database and Mailpit inbox. Start the API and
Mailpit and apply the migrations before running the suite. Playwright can
start Vite if the frontend is down.

```bash
cd frontend
bun install --frozen-lockfile
bunx playwright install chromium
bun run test:e2e
```

If Compose already runs Vite, use `E2E_EXISTING_SERVER=1 bun run test:e2e`.
Browser tests create accounts and study data in the running API's database.
The Go test database variable does not redirect browser requests.
A full run uses the registration quota of eight accounts per IP in 15 minutes.
Use a fresh isolated API for each run, or wait for the quota to reset before
repeating the suite on the same instance.

The default addresses are `http://localhost:5173`, `http://localhost:8080`
and `http://localhost:8025` for the frontend, API and Mailpit. Override them
with `E2E_WEB_URL`, `E2E_API_URL` and `E2E_MAILPIT_URL`. Match the frontend
origin in the API's `APP_URL` and `CORS_ALLOWED_ORIGINS`. Local HTTP test runs
use `ENV=dev` for cookies. The GitHub Actions browser job uses an isolated
database and runs against the production image.

## Migrations

Development, CI and staging run `deploy/staging/migrate.sh`. The Makefile
connects to 127.0.0.1 using `POSTGRES_HOST_PORT` (4444), `POSTGRES_USER`
(studify), `POSTGRES_DB` (studify) and the password in `.env`.

```bash
make migrate-status
make migrate-up
make migrate-status
make migrate-test
```

Status lists applied and pending files without creating a persistent journal.
Up takes a transaction advisory lock, validates the journal and applies the
entire pending batch in one transaction. Each row of
`public.studify_schema_migrations` records the filename, SHA-256 and time.
Running up again leaves applied files alone. Missing or edited files,
duplicate versions and gaps introduced behind the recorded head stop the run.

Add a new `backend/migrations/NNNNNN_description.up.sql` file with a higher
six-digit version. Keep historical files byte-identical. Use transactional
PostgreSQL SQL without psql commands or transaction boundaries. The runner
unwraps the legacy first-line BEGIN and final COMMIT. It reserves the dollar
quote tags `$batch$` and `$script$`. Migration tests use fresh databases inside
the development Compose PostgreSQL container and exercise concurrent up,
schema comparison, rollback on failure and restore from a dump.

### Existing databases without a journal

Stop writers and other schema changes. [Back up the database and files](#backing-up-and-restoring-study-materials)
and rehearse on a restored copy. Identify the last applied version from
deployment records and verify data migrations separately. Schema comparisons
cannot prove that data updates ran. For example, for a database known to be
at 000014, use the following on the restored copy first.

```bash
make migrate-baseline POSTGRES_DB=studify_restore BASELINE_VERSION=000014
make migrate-status POSTGRES_DB=studify_restore
make migrate-up POSTGRES_DB=studify_restore
```

Baseline requires permission to create a disposable database. It replays
the requested prefix there, compares both public schema dumps without
owners and grants, then records only that prefix under the migration lock.
It never replays old SQL on the target. A mismatch or an existing journal
stops adoption. Inspect differences before proceeding. After verifying the
copy, repeat with the intended database name. Restart the API after up.

### Rollback

Migration 000022 requires every shared project to have an owner. If legacy
rows have a null user_id, verify ownership before assigning them. Once two
accounts have saved the same URL, the previous global constraint cannot be
restored without resolving those records. The reverse SQL fails atomically
in this case. Never delete or merge users’ bookmarks automatically.

A failed batch rolls back automatically. Correct a pending file or the
environment and rerun up. After a successful commit, prefer a forward fix
or a compatible previous API image. For incompatible changes, restore the
pre-release database and files together to a fresh destination, verify
history against the matching release, and check sign-in and attachments
before switching. The former bulk `migrate-down` command has been removed.
See the [staging backup and restore scripts](deploy/staging/README.md#backup-and-restore-drill).

Migration 000015 preserves existing accounts whose addresses differ only by
case. Users with those addresses continue to sign in with their exact spelling.
Migration 000016 creates the file cleanup queue. The API processes the queue in
the background and retries failed deletions. Files orphaned before the migration
are outside the queue. Migration 000017 keeps existing shared projects private.
Owners can publish them in the catalog from the project editor.

Migration 000018 preserves existing token expiry instants and reconstructs
creation times from their configured lifetime at issuance. Migration 000019
adds lookup and cleanup indexes. The API sweeps expired records at startup
and hourly. Revoked refresh tokens are removed after seven days, or earlier
if expired. Apply both migrations before starting the new API.

After 000014, the first authenticated request with old cookies triggers a token
refresh in the web app. A valid refresh cookie creates a tracked session, so
the user can continue without signing in again.

## Backing up and restoring study materials

The same backup must include the PostgreSQL database and the entire API
`data/` directory, including attachments, thumbnails and avatars. Stop the
API before taking either snapshot so writes and the file cleanup worker are
paused. Keep the corresponding environment secrets in their existing secret
store so TOTP and queued mail can be read after restore.

In development Compose, with the API stopped, create a fresh private backup
directory and capture both artifacts from the repository root:

```bash
docker compose stop backend
umask 077
studify_backup_dir=$(mktemp -d)
docker compose exec -T postgres sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"'   > "$studify_backup_dir/studify.dump"
tar -C backend -czf "$studify_backup_dir/data.tar.gz" data
(cd "$studify_backup_dir" && shasum -a 256 studify.dump data.tar.gz > SHA256SUMS)
```

For the production image, archive the `studify-data` volume mounted read-only
in a maintenance container at its `/app/data` path. Start the API again once
both artifacts have been created and verified.

Verify the archive before restoring. Restore the database into a fresh
database and extract the files into a fresh working directory. Configure an
isolated API to use both restored artifacts. Use an isolated SMTP inbox for
the drill. Run these commands against the database server selected through
the standard PostgreSQL connection environment. Use the same PostgreSQL
major version for the dump, restore tools and server. In development the
Compose postgres container provides matching tools.

```bash
(cd "$studify_backup_dir" && shasum -a 256 -c SHA256SUMS)
studify_restore_db=studify_restore
createdb "$studify_restore_db"
pg_restore --exit-on-error --no-owner -d "$studify_restore_db" "$studify_backup_dir/studify.dump"
studify_restore_dir=$(mktemp -d)
tar -xzf "$studify_backup_dir/data.tar.gz" -C "$studify_restore_dir"
```

On the restored API, sign in as the owner, open a subject, and download a
known attachment. Compare the downloaded file with its original checksum.
Sign in as a second account and verify that the attachment and thumbnail
cannot be opened by that account. Switch traffic to restored data only after
both checks pass.

Subject attachments and thumbnails are private to their owner. Signed-in
users can load avatar URLs for the shared catalog. Each account can store up
to 100 attachments totaling 500 MiB. The limit per attachment remains 50 MiB.
Deleting a subject releases its attachment quota.
