#!/bin/sh
# Build an explicitly requested public SEO edge candidate. Never deploys it.
set -eu
if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then
  printf 'Usage: %s GIT_REF CONFIRMED_HTTPS_ORIGIN [PUBLIC_SUPPORT_EMAIL]\n' "$0" >&2
  exit 2
fi
origin=$2
support=${3-}
# The committed frontend generator also validates the exact HTTPS origin,
# credentials, DNS syntax, no reserved hosts and no ports/paths.
case "$origin" in
  https://|https://*/*|*\?*|*\#*|*@*|https://*:*)
    printf 'A confirmed HTTPS DNS origin without a port, path, query or fragment is required.\n' >&2; exit 2 ;;
  https://*) ;;
  *) printf 'An HTTPS origin is required.\n' >&2; exit 2 ;;
esac
deploy_dir=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
repo_dir=$(git -C "$deploy_dir" rev-parse --show-toplevel)
revision=$(git -C "$repo_dir" rev-parse --verify --end-of-options "$1^{commit}")
# Distinct repository/tag: never overwrite the existing staging-edge identity.
config_id=$(printf '%s\n%s\n' "$origin" "$support" | git -C "$repo_dir" hash-object --stdin)
image="studify/public-edge:$revision-$config_id"
context=$(mktemp -d)
trap 'rm -rf "$context"' EXIT
trap 'exit 1' HUP INT TERM
git -C "$repo_dir" archive --output="$context/release.tar" "$revision" frontend deploy/staging/Dockerfile.edge
tar -xf "$context/release.tar" -C "$context"
docker build -f "$context/deploy/staging/Dockerfile.edge" \
  --label "org.opencontainers.image.revision=$revision" \
  --label "io.studify.web-origin=$origin" --label "io.studify.public-index=1" \
  --build-arg "STUDIFY_WEB_ORIGIN=$origin" --build-arg "STUDIFY_PUBLIC_ORIGIN=$origin" \
  --build-arg STUDIFY_PUBLIC_INDEX=1 --build-arg "STUDIFY_SUPPORT_EMAIL=$support" \
  -t "$image" "$context/frontend"
actual=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}|{{index .Config.Labels "io.studify.web-origin"}}|{{index .Config.Labels "io.studify.public-index"}}' "$image")
[ "$actual" = "$revision|$origin|1" ] || { printf 'Public edge candidate labels do not match request.\n' >&2; exit 1; }
printf 'PUBLIC_EDGE_IMAGE=%s\nPUBLIC_EDGE_ORIGIN=%s\nPUBLIC_EDGE_REVISION=%s\n' "$image" "$origin" "$revision"
