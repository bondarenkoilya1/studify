#!/bin/sh
# Linux profile with a disposable PostgreSQL instance and no published ports.
set -eu
cd "$(dirname "$0")/.."
image=$(docker build -q --target build backend)
postgres=$(awk '/image: postgres:/{print $2; exit}' docker-compose.yaml)
db=$(docker run -d --network none --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_HOST_AUTH_METHOD=trust "$postgres")
trap 'docker rm -f "$db" >/dev/null' EXIT
for i in $(seq 1 30); do
    if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
    sleep 1
done
docker exec "$db" pg_isready -h 127.0.0.1 -U postgres
docker run --rm --network "container:$db" \
    -v "$PWD/backend/migrations:/src/migrations:ro" \
    -e STUDIFY_TEST_DATABASE_URL='postgres://postgres@127.0.0.1/postgres?sslmode=disable' \
    "$image" sh -ec '
        go test -c -o /tmp/profile ./internal/subject
        cd internal/subject
        for n in 8 24 8 24 8 24; do
            STUDIFY_LOAD_WORKERS=$n /tmp/profile -test.v -test.run "^TestReadBaseline$"
        done
        for n in 1 4; do
            STUDIFY_LOAD_WORKERS=$n /tmp/profile -test.v -test.run "^TestWebPBaseline$"
        done
    '
