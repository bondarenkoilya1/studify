#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
	printf 'Usage: %s GIT_REF HTTPS_ORIGIN\n' "$0" >&2
	exit 2
fi

case "$2" in
	https://|https://*/*|*\?*|*\#*)
		printf 'Use an HTTPS origin without a path, query, or fragment.\n' >&2
		exit 2 ;;
	https://*) ;;
	*) printf 'An HTTPS origin is required.\n' >&2; exit 2 ;;
esac

deploy_dir=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
repo_dir=$(git -C "$deploy_dir" rev-parse --show-toplevel)
revision=$(git -C "$repo_dir" rev-parse --verify --end-of-options "$1^{commit}")
context=$(mktemp -d)
trap 'rm -rf "$context"' EXIT
trap 'exit 1' HUP INT TERM

git -C "$repo_dir" archive --output="$context/release.tar" "$revision" backend frontend deploy/staging/migrate.sh
tar -xf "$context/release.tar" -C "$context"
mkdir "$context/migrate"
cp -R "$context/backend/migrations" "$context/migrate/migrations"
cp "$context/deploy/staging/migrate.sh" "$context/migrate/migrate.sh"

docker build --label "org.opencontainers.image.revision=$revision" \
	-t "studify/staging-api:$revision" "$context/backend"
docker build --label "org.opencontainers.image.revision=$revision" \
	--label "io.studify.web-origin=$2" --build-arg "STUDIFY_WEB_ORIGIN=$2" \
	--label "io.studify.public-index=0" --build-arg STUDIFY_PUBLIC_INDEX=0 \
	--build-arg STUDIFY_PUBLIC_ORIGIN= --build-arg STUDIFY_SUPPORT_EMAIL= \
	-f "$deploy_dir/Dockerfile.edge" -t "studify/staging-edge:$revision" "$context/frontend"
docker build --label "org.opencontainers.image.revision=$revision" \
	-f "$deploy_dir/Dockerfile.migrate" -t "studify/staging-migrate:$revision" "$context/migrate"
printf 'STUDIFY_RELEASE=%s\n' "$revision"
