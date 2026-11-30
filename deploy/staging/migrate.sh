#!/bin/sh
set -eu
export LC_ALL=C

sql=$(mktemp)
trap 'rm -f "$sql"' EXIT
trap 'exit 1' HUP INT TERM

{
	cat <<'SQL'
BEGIN;
SELECT pg_advisory_xact_lock(891309255802508291);
DO $migration$
BEGIN
	IF to_regclass('public.studify_schema_migrations') IS NULL AND EXISTS (
		SELECT 1 FROM pg_tables WHERE schemaname = 'public'
	) THEN
		RAISE EXCEPTION 'existing public schema has no Studify migration journal';
	END IF;
END;
$migration$;
CREATE TABLE IF NOT EXISTS public.studify_schema_migrations (
	name text PRIMARY KEY,
	checksum text NOT NULL,
	applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE TEMP TABLE release_migrations (name text PRIMARY KEY, checksum text NOT NULL) ON COMMIT DROP;
SQL

	for migration in /migrations/*.up.sql; do
		test -f "$migration"
		name=${migration##*/}
		if ! printf '%s\n' "$name" | grep -Eq '^[0-9]{6}_[a-z0-9_]+\.up\.sql$'; then
			printf 'Invalid migration filename: %s\n' "$name" >&2
			exit 1
		fi
		digest=$(sha256sum "$migration")
		printf "INSERT INTO release_migrations VALUES ('%s', '%s');\n" "$name" "${digest%% *}"
	done

	cat <<'SQL'
DO $migration$
DECLARE conflict text;
BEGIN
	SELECT a.name INTO conflict
	FROM public.studify_schema_migrations a
	LEFT JOIN release_migrations r ON r.name = a.name AND r.checksum = a.checksum
	WHERE r.name IS NULL LIMIT 1;
	IF conflict IS NOT NULL THEN
		RAISE EXCEPTION 'migration % is missing or changed in this release', conflict;
	END IF;
END;
$migration$;
SQL

	for migration in /migrations/*.up.sql; do
		name=${migration##*/}
		printf "SELECT NOT EXISTS (SELECT FROM public.studify_schema_migrations WHERE name = '%s') AS pending\n" "$name"
		printf '%s\n' '\gset' '\if :pending'
		printf '\\echo Applying %s\n' "$name"
		# Some existing migrations open and commit their own transactions.
		# The journal and DDL share this outer transaction instead.
		sed '/^[[:space:]]*BEGIN;[[:space:]]*$/d; /^[[:space:]]*COMMIT;[[:space:]]*$/d' "$migration"
		printf "\n;\nINSERT INTO public.studify_schema_migrations (name, checksum) SELECT name, checksum FROM release_migrations WHERE name = '%s';\n" "$name"
		printf '%s\n' '\endif'
	done
	printf '%s\n' 'COMMIT;'
} > "$sql"

psql -X -v ON_ERROR_STOP=1 -f "$sql"
