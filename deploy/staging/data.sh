#!/bin/sh
set -eu

if [ "$#" -ne 4 ]; then
	printf 'Usage: %s backup|restore ENV_FILE PROJECT DIRECTORY\n' "$0" >&2
	exit 2
fi

deploy_dir=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
env_file=$(CDPATH= cd -- "$(dirname "$2")" && pwd)/$(basename "$2")
project=$3
directory=$4

compose() {
	docker compose -p "$project" --env-file "$env_file" -f "$deploy_dir/compose.yaml" "$@"
}

checksum() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$@"
	else
		shasum -a 256 "$@"
	fi
}

case "$1" in
	backup)
		"$deploy_dir/host-metrics.py" "$project" init
		umask 077
		mkdir -m 700 -- "$directory"
		running_api=$(compose ps --status running -q api)
		if [ -n "$running_api" ]; then
			# The collector must rejoin the new API network namespace.
			running_prometheus=$(compose ps --status running -q prometheus)
			resume_api() {
				status=$?
				trap - EXIT
				docker start "$running_api" >&2 || status=1
				if [ -n "$running_prometheus" ]; then
					docker start "$running_prometheus" >&2 || status=1
				fi
				exit "$status"
			}
			trap resume_api EXIT
			trap 'exit 1' HUP INT TERM
			if [ -n "$running_prometheus" ]; then
				compose stop prometheus
			fi
			compose stop api
		fi

		compose exec -T postgres pg_dump -U studify -d studify -Fc > "$directory/studify.dump"
		compose run --rm --no-deps -T --user 0 --entrypoint tar api -C /app -czf - data \
			> "$directory/data.tar.gz"
		(cd "$directory" && checksum studify.dump data.tar.gz > SHA256SUMS && checksum -c SHA256SUMS)
		"$deploy_dir/host-metrics.py" "$project" backup
		;;

	restore)
		(cd "$directory" && checksum -c SHA256SUMS)
		running_apps=$(compose ps --status running -q api edge)
		if [ -n "$running_apps" ]; then
			printf 'Restore requires a fresh project with no running API or edge.\n' >&2
			exit 1
		fi
		compose up -d --wait --wait-timeout 90 postgres
		database_empty=$(compose exec -T postgres psql -X -U studify -d studify -At -v ON_ERROR_STOP=1 \
			-c "SELECT NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public')")
		if [ "$database_empty" != t ]; then
			printf 'The restore destination already contains application tables.\n' >&2
			exit 1
		fi
		compose run --rm --no-deps -T --user 0 --entrypoint sh api \
			-ec 'test -z "$(ls -A /app/data)"' ||
			{ printf 'The restore destination data volume is not empty or is unavailable.\n' >&2; exit 1; }

		compose exec -T postgres pg_restore -U studify -d studify --exit-on-error \
			--single-transaction --no-owner --no-privileges < "$directory/studify.dump"
		compose run --rm --no-deps -T --user 0 --entrypoint sh api \
			-ec 'tar -C /app -xzf - && chown -R 10001:10001 /app/data' < "$directory/data.tar.gz"
		;;

	*) printf 'Expected backup or restore.\n' >&2; exit 2 ;;
esac
