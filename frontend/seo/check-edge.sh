#!/bin/sh
# Caddy integration smoke: fixture builds only; no live app, host ports or DNS.
# Usage: check-edge.sh LOCAL_CADDY_IMAGE CLOSED_DIST PUBLIC_FIXTURE_DIST CADDYFILE
set -eu
[ "$#" -eq 4 ] || { printf 'Usage: %s LOCAL_CADDY_IMAGE CLOSED_DIST PUBLIC_FIXTURE_DIST CADDYFILE\n' "$0" >&2; exit 2; }
image=$1
closed=$(CDPATH= cd -- "$2" && pwd)
public=$(CDPATH= cd -- "$3" && pwd)
fixture=seo-contract-fixture.notrealru
[ -f "$public/_seo/$fixture/index.html" ] && [ ! -e "$closed/_seo" ] || { printf 'Use only the synthetic SEO test artifacts.\n' >&2; exit 2; }
tmp=$(mktemp -d)
name="studify-seo-test-$$"
cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
# Add local TLS to the existing Caddyfile, with no external ACME/DNS.
awk '{print} /^https:/ {print "\ttls internal"}' "$4" > "$tmp/Caddyfile"
fetch() { docker exec "$name" wget --no-check-certificate -S -O- "https://$host:14443$1" 2>&1 || true; }
start() {
  host=$1
  docker run -d --name "$name" --network none --add-host "$host:127.0.0.1" --pull never \
    -e "STUDIFY_DOMAIN=$host" -e "STUDIFY_WEB_ORIGIN=$2" -e "STUDIFY_PUBLIC_INDEX=$3" \
    -e STUDIFY_HTTP_PORT=18080 -e STUDIFY_HTTPS_PORT=14443 \
    -v "$4:/srv:ro" -v "$tmp/Caddyfile:/etc/caddy/Caddyfile:ro" \
    --entrypoint caddy "$image" run --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
  attempts=0
  while ! fetch /robots.txt | grep -q 'HTTP/1.1 200'; do
    attempts=$((attempts+1)); [ "$attempts" -lt 20 ] || { docker logs "$name"; exit 1; }; sleep 1
  done
}
stop() { docker rm -f "$name" >/dev/null; }
assert_has() { printf '%s\n' "$1" | grep -Fq "$2" || { printf 'Missing %s\n' "$2" >&2; exit 1; }; }
assert_lacks() { if printf '%s\n' "$1" | grep -Fq "$2"; then printf 'Unexpected %s\n' "$2" >&2; exit 1; fi; }
private() {
  for path in / /login /dashboard /no-such-route; do
    body=$(fetch "$path"); assert_has "$body" 'HTTP/1.1 200'; assert_has "$body" 'X-Robots-Tag: noindex, nofollow'; assert_has "$body" 'content="noindex, nofollow"'; assert_lacks "$body" 'rel="canonical"'
  done
  body=$(fetch /robots.txt); assert_has "$body" 'Disallow: /'; assert_lacks "$body" 'Sitemap:'
  body=$(fetch /sitemap.xml); assert_has "$body" 'HTTP/1.1 404'
}
start "$fixture" "https://$fixture" 1 "$public"
body=$(fetch /); assert_has "$body" 'HTTP/1.1 200'; assert_has "$body" 'content="index, follow"'; assert_has "$body" "href=\"https://$fixture/\""; assert_has "$body" "content=\"https://$fixture/og-preview.png\""; assert_has "$body" 'href="/register"'; assert_lacks "$body" 'X-Robots-Tag: noindex'
body=$(fetch /robots.txt); assert_has "$body" "Sitemap: https://$fixture/sitemap.xml"
body=$(fetch /sitemap.xml); assert_has "$body" 'HTTP/1.1 200'; assert_has "$body" "<loc>https://$fixture/</loc>"; assert_lacks "$body" '/login'
for path in /login /dashboard /no-such-route /index.html; do
  body=$(fetch "$path"); assert_has "$body" 'HTTP/1.1 200'; assert_has "$body" 'X-Robots-Tag: noindex, nofollow'; assert_has "$body" 'content="noindex, nofollow"'; assert_lacks "$body" 'rel="canonical"'
done
for path in "/_seo/$fixture/index.html" "/%5fseo/$fixture/index.html" "//_seo/$fixture/index.html" "/_seo/$fixture/sitemap.xml"; do
  body=$(fetch "$path"); assert_has "$body" 'HTTP/1.1 404'; assert_lacks "$body" 'content="index, follow"'
done
stop; printf 'Public matched origin: root/robots/sitemap only; private and direct paths denied.\n'
start "$fixture" "https://$fixture" 0 "$public"; private; stop
printf 'Edge disabled despite public artifacts: closed.\n'
start "$fixture" "https://$fixture" 1 "$closed"; private; stop
printf 'No public build despite edge opt-in: closed.\n'
start "$fixture" "https://$fixture:14443" 1 "$public"; private; stop
printf 'Nonstandard origin port: closed.\n'
start "$fixture" 'https://other-seo-contract-fixture.notrealru' 1 "$public"; private; stop
printf 'Origin mismatch: closed.\n'
start 'other-seo-contract-fixture.notrealru' 'https://other-seo-contract-fixture.notrealru' 1 "$public"; private; stop
printf 'Artifact hostname mismatch: closed.\n'
