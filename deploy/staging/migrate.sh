#!/bin/sh
set -eu
export LC_ALL=C

die() { echo "$*" >&2; exit 1; }
mode=${1:-up}
dir=${MIGRATIONS_DIR:-/migrations}
case "$mode" in
	up|status) ;;
	baseline) : "${BASELINE_VERSION:?Specify the last verified six-digit version}" ;;
	*) die "Usage: $0 [up|status|baseline]" ;;
esac

work=$(mktemp -d)
reference=
cleanup() {
	if [ -n "$reference" ]; then
		dropdb "$reference" || echo "Remove temporary database $reference manually" >&2
	fi
	rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

# Snapshot the SQL so the checksum always describes the exact bytes used.
mkdir "$work/files"
previous=
for file in "$dir"/*.up.sql; do
	test -f "$file" || die "No migrations found in $dir"
	name=${file##*/}
	case "$name" in *[!a-z0-9_.]*) die "Invalid filename: $name" ;; esac
	printf '%s\n' "$name" | grep -Eq '^[0-9]{6}_[a-z0-9_]+\.up\.sql$' || die "Invalid filename: $name"
	version=${name%%_*}
	test "$previous" != "$version" || die "Duplicate migration version: $version"
	previous=$version
	cp "$file" "$work/files/$name"
	if [ "$mode" = baseline ] && [ "$version" = "$BASELINE_VERSION" ]; then break; fi
done

if [ "$mode" = baseline ]; then
	test "$previous" = "$BASELINE_VERSION" || die "Unknown baseline: $BASELINE_VERSION"
	# Create a disposable reference from the requested prefix only. Never
	# drop a database unless this invocation successfully created it.
	db=studify_ref_$(basename "$work" | tr -cd 'a-zA-Z0-9')
	createdb -T template0 "$db"
	reference=$db
	PGDATABASE=$reference MIGRATIONS_DIR="$work/files" sh "$0" up > /dev/null
	export STUDIFY_COMPARE_DIR="$work"
	cat > "$work/compare" <<'SH'
set -eu
cd "$STUDIFY_COMPARE_DIR"
# Ignore pg_dump's random psql guards, but preserve all schema definitions.
pg_dump --schema-only --schema=public --no-owner --no-privileges "$@" > raw
sed '/^\\restrict /d; /^\\unrestrict /d' raw
SH
	PGDATABASE=$reference sh "$work/compare" --exclude-table=public.studify_schema_migrations > "$work/expected"
fi

{
	cat <<'SQL'
BEGIN;
SET LOCAL search_path = public;
DO $$ BEGIN PERFORM pg_advisory_xact_lock(891309255802508291); END $$;
SELECT to_regclass('public.studify_schema_migrations') IS NOT NULL AS tracked,
       EXISTS (SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace)
       OR EXISTS (SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
       OR EXISTS (SELECT FROM pg_type WHERE typnamespace = 'public'::regnamespace) AS populated
\gset
CREATE TEMP TABLE release_migrations (name text COLLATE "C" PRIMARY KEY, checksum text NOT NULL) ON COMMIT DROP;
CREATE TEMP TABLE installed (LIKE release_migrations INCLUDING ALL) ON COMMIT DROP;
\if :tracked
INSERT INTO installed SELECT name, checksum FROM public.studify_schema_migrations;
\endif
SQL
	for file in "$work/files"/*.up.sql; do
		if command -v sha256sum >/dev/null; then digest=$(sha256sum < "$file")
		else digest=$(shasum -a 256 < "$file"); fi
		printf "INSERT INTO release_migrations VALUES ('%s', '%s');\n" "${file##*/}" "${digest%% *}"
	done
	cat <<'SQL'
DO $history$
DECLARE conflict text;
BEGIN
	SELECT i.name INTO conflict FROM installed i
	LEFT JOIN release_migrations r USING (name, checksum)
	WHERE r.name IS NULL LIMIT 1;
	IF FOUND THEN
		RAISE EXCEPTION 'Applied migration missing or changed: %', conflict;
	END IF;
	SELECT r.name INTO conflict FROM release_migrations r
	WHERE r.name < (SELECT max(name) FROM installed)
	AND NOT EXISTS (SELECT FROM installed i WHERE i.name = r.name) LIMIT 1;
	IF FOUND THEN
		RAISE EXCEPTION 'Out-of-order migration: %', conflict;
	END IF;
	IF to_regclass('public.studify_schema_migrations') IS NOT NULL AND NOT EXISTS (SELECT FROM installed) THEN
		RAISE EXCEPTION 'Empty migration journal requires review';
	END IF;
END;
$history$;
SQL
	if [ "$mode" = baseline ]; then
		cat <<'SQL'
\if :tracked
DO $$ BEGIN RAISE EXCEPTION 'Database already has a journal'; END $$;
\endif
-- Compare while holding the same lock as up. Only the reference dump
-- excludes the journal. Missing tools or dump failures must fail closed.
\set matches `sh "$STUDIFY_COMPARE_DIR/compare" > "$STUDIFY_COMPARE_DIR/actual" && diff -u "$STUDIFY_COMPARE_DIR/expected" "$STUDIFY_COMPARE_DIR/actual" >&2 && echo true || echo false`
\if :matches
\else
DO $$ BEGIN RAISE EXCEPTION 'Schema does not match the requested baseline'; END $$;
\endif
SQL
	else
		cat <<'SQL'
\if :tracked
\elif :populated
DO $$ BEGIN RAISE EXCEPTION 'Existing schema without journal: verify a backup and run an explicit baseline'; END $$;
\endif
SQL
	fi
	if [ "$mode" = status ]; then
		cat <<'SQL'
SELECT r.name, CASE WHEN i.name IS NULL THEN 'pending' ELSE 'applied' END AS status
FROM release_migrations r LEFT JOIN installed i USING (name) ORDER BY r.name;
ROLLBACK;
SQL
	else
		cat <<'SQL'
\if :tracked
\else
CREATE TABLE public.studify_schema_migrations (
	name text PRIMARY KEY,
	checksum text NOT NULL,
	applied_at timestamptz NOT NULL DEFAULT now()
);
\endif
SQL
		if [ "$mode" = baseline ]; then
			echo 'INSERT INTO public.studify_schema_migrations (name, checksum) SELECT name, checksum FROM release_migrations;'
		else
			for file in "$work/files"/*.up.sql; do
				name=${file##*/}
				printf "SELECT NOT EXISTS (SELECT FROM installed WHERE name = '%s') AS pending\n" "$name"
				printf '%s\n' '\gset' '\if :pending' "\echo Applying $name"
				# Execute SQL as one server-side string. Transaction control
				# inside EXECUTE cannot commit outside the migration journal.
				if grep -Fq -e '$batch$' -e '$script$' "$file"; then die "Reserved SQL delimiter in $name"; fi
				echo 'DO $batch$ BEGIN EXECUTE $script$'
				# Only unwrap exact legacy file boundaries, never function bodies.
				sed '1{/^BEGIN;$/d;}; ${/^COMMIT;$/d;}' "$file"
				printf '\n%s\n' '$script$; END $batch$;'
				printf "INSERT INTO public.studify_schema_migrations (name, checksum) SELECT name, checksum FROM release_migrations WHERE name = '%s';\n" "$name"
				printf '%s\n' '\endif'
			done
		fi
		echo 'COMMIT;'
	fi
} > "$work/run.sql"

psql -X -q -v ON_ERROR_STOP=1 -f "$work/run.sql"
