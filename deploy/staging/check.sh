#!/bin/sh
# Read-only smoke checks for a running staging project.
set -eu
if [ "$#" -ne 2 ]; then
    echo "Usage: $0 ENV_FILE PROJECT" >&2
    exit 2
fi
env_file=$1
project=$2
dir=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
compose() {
    docker compose -p "$project" --env-file "$env_file" -f "$dir/compose.yaml" "$@"
}
origin=$(compose exec -T edge printenv STUDIFY_WEB_ORIGIN)
case "$origin" in
    https://localhost|https://localhost:*)
        ca=$(mktemp)
        trap 'rm -f "$ca"' EXIT
        compose exec -T edge cat /data/caddy/pki/authorities/local/root.crt > "$ca"
        export CURL_CA_BUNDLE="$ca"
        ;;
    https://*) ;;
    *) echo "Expected HTTPS origin" >&2; exit 1 ;;
esac
check() {
    code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "$origin$1")
    if [ "$code" != "$2" ]; then
        echo "$1 returned $code, expected $2" >&2
        exit 1
    fi
    echo "$1 $code"
}
check / 200
check /api/auth/session 200
for endpoint in metrics livez readyz; do
    check "/$endpoint" 404
done
compose exec -T api sh -ec '
    for probe in livez readyz; do
        wget -T 3 -qO /dev/null "http://127.0.0.1:8080/$probe"
        echo "$probe OK"
    done
    metrics=$(wget -T 5 -qO - http://127.0.0.1:9091/metrics)
    echo "$metrics" | grep -qx "studify_queue_scrape_success 1"
    echo "$metrics" | grep -E "^studify_(queue_entries|mail_delivery_total|worker_outcomes_total)"
'
