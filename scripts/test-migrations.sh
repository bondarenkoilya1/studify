#!/bin/sh
# Use a unique database on a local/test cluster, never the caller's database.
set -eu
export LC_ALL=C
runner=deploy/staging/migrate.sh
work=$(mktemp -d)
db=studify_test_$(basename "$work" | tr -cd 'a-zA-Z0-9')
createdb -T template0 "$db"
restore=
cleanup() {
	if [ -n "$restore" ]; then dropdb "$restore"; fi
	dropdb "$db"
	rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
export PGDATABASE=$db MIGRATIONS_DIR="$work/files"
mkdir "$MIGRATIONS_DIR"
cp backend/migrations/*.up.sql "$MIGRATIONS_DIR/"
sql() { psql -XAtq -v ON_ERROR_STOP=1 -c "$1"; }
expect() {
	actual=$(sql "$1")
	if [ "$actual" != "$2" ]; then
		echo "$1: expected '$2', got '$actual'" >&2
		exit 1
	fi
}
reject() {
	message=$1
	shift
	if "$@" > "$work/error" 2>&1 || ! grep -Fq "$message" "$work/error"; then
		cat "$work/error" >&2
		echo "Expected failure containing: $message" >&2
		exit 1
	fi
}

sh "$runner" status > "$work/status"
grep -q pending "$work/status"
expect "SELECT to_regclass('public.studify_schema_migrations')" ''

# Simulate a pre-journal database using the old SQL files through 000014.
for file in "$MIGRATIONS_DIR"/*.up.sql; do
	psql -Xq -v ON_ERROR_STOP=1 -f "$file"
	case "$file" in */000014_*) break ;; esac
done
sql "INSERT INTO users (email, password_hash) VALUES ('fixture@example.test','unused')"
reject 'without journal' sh "$runner" up
export BASELINE_VERSION=000014
sql 'ALTER TABLE users ADD COLUMN drift text'
reject 'does not match' sh "$runner" baseline
expect "SELECT to_regclass('public.studify_schema_migrations')" ''
sql 'ALTER TABLE users DROP COLUMN drift'
sh "$runner" baseline
reject 'already has a journal' sh "$runner" baseline
sh "$runner" status > "$work/status"
grep -q '000014_.*applied' "$work/status"
grep -q '000015_.*pending' "$work/status"
sh "$runner" up
expect 'SELECT email FROM users' 'fixture@example.test'
set -- "$MIGRATIONS_DIR"/*.up.sql
total=$#
expect 'SELECT count(*) FROM studify_schema_migrations' "$total"
history='SELECT name, checksum, applied_at FROM studify_schema_migrations ORDER BY name'
before=$(sql "$history")
sh "$runner" up
expect "$history" "$before"

# Roll back into a new database, never on top of the original.
pg_dump -Fc -f "$work/backup.dump"
createdb -T template0 "${db}_restore"
restore=${db}_restore
pg_restore --exit-on-error --single-transaction --no-owner -d "$restore" "$work/backup.dump"
(
	export PGDATABASE=$restore
	sh "$runner" up
	expect "$history" "$before"
	expect 'SELECT email FROM users' 'fixture@example.test'
)

first=$1
echo '-- edited' >> "$first"
reject 'missing or changed' sh "$runner" up
mv "$first" "$work/edited"
reject 'missing or changed' sh "$runner" status
cp "backend/migrations/${first##*/}" "$first"
echo 'SELECT 1;' > "$MIGRATIONS_DIR/000006_late.up.sql"
reject 'Out-of-order' sh "$runner" up
rm "$MIGRATIONS_DIR/000006_late.up.sql"

cat > "$MIGRATIONS_DIR/999998_once.up.sql" <<'SQL'
CREATE TABLE once_only (id integer PRIMARY KEY);
INSERT INTO once_only VALUES (1);
SELECT pg_sleep(0.2);
SQL
echo 'SELECT 1/0;' > "$MIGRATIONS_DIR/999999_fail.up.sql"
reject 'division by zero' sh "$runner" up
expect "SELECT to_regclass('public.once_only')" ''
expect "$history" "$before"
rm "$MIGRATIONS_DIR/999999_fail.up.sql"

sh "$runner" up > "$work/one" &
one=$!
sh "$runner" up > "$work/two" &
two=$!
wait "$one"
wait "$two"
expect 'SELECT count(*) FROM once_only' 1
expect 'SELECT count(*) FROM studify_schema_migrations' "$((total+1))"
echo "Migration checks passed"
