#!/bin/sh
# Use locally built staging images and two fresh, disposable Compose projects.
set -eu
cd "$(dirname "$0")/.."
release=${1:?pass the tag of the built staging images}
for image in api migrate; do
 docker image inspect "studify/staging-$image:$release" >/dev/null
done
umask 077
work=$(mktemp -d)
env_file="$work/env"
source_project=studify-src-$(openssl rand -hex 8)
target_project=studify-dst-$(openssl rand -hex 8)
# Avoid inherited Compose settings pointing the drill at another release.
unset COMPOSE_PROJECT_NAME COMPOSE_FILE
export STUDIFY_RELEASE="$release"
# Allow the real staging project to stay online during the rehearsal.
export STUDIFY_PROXY_SUBNET=${DRILL_SUBNET:-172.29.44.0/29}
export STUDIFY_PROXY_IP_RANGE=${DRILL_IP_RANGE:-172.29.44.4/30}
export STUDIFY_PROXY_IP=${DRILL_PROXY_IP:-172.29.44.2}
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_ACCESS_SECRET=$(openssl rand -hex 32)
JWT_REFRESH_SECRET=$(openssl rand -hex 32)
TOTP_ENCRYPTION_KEY=$(openssl rand -base64 32)
STUDIFY_GRAFANA_PASSWORD=$(openssl rand -hex 32)
STUDIFY_METRICS_PASSWORD=$(openssl rand -hex 32)
export STUDIFY_METRICS_PASSWORD
export POSTGRES_PASSWORD JWT_ACCESS_SECRET JWT_REFRESH_SECRET TOTP_ENCRYPTION_KEY STUDIFY_GRAFANA_PASSWORD
cp deploy/staging/staging.env.example "$env_file"
compose() {
 project_name=$1
 shift
 docker compose -p "$project_name" --env-file "$env_file" -f deploy/staging/compose.yaml "$@"
}
cleanup() {
 for project in "$source_project" "$target_project"; do
  compose "$project" down -v || echo "Check temporary project $project" >&2
 done
 rm -rf "$work" "deploy/staging/.metrics/$source_project"
}
trap cleanup EXIT
sql() {
 compose "$1" exec -T postgres psql -X -At -v ON_ERROR_STOP=1 -U studify -d studify -c "$2"
}
media() {
 compose "$1" run --rm --no-deps -T --entrypoint sh api -ec "$2"
}
compose "$source_project" up -d --wait postgres
compose "$source_project" run --rm --no-deps -T migrate up
name=5e250655-676a-42ba-b793-af789dda3134.txt
openssl rand -hex 4096 >"$work/original"
media "$source_project" "mkdir -p data/files && cat >data/files/$name" <"$work/original"
size=$(wc -c <"$work/original")
sql "$source_project" "WITH u AS (INSERT INTO users(email,password_hash) VALUES ('restore@example.com','test') RETURNING id),
s AS (INSERT INTO subjects(user_id,name) SELECT id,'restore' FROM u RETURNING id)
INSERT INTO subjects_files(subject_id,path,original_name,mime_type,size_bytes)
SELECT id,'/static/files/$name','example.txt','text/plain',$size FROM s"
deploy/staging/data.sh backup "$env_file" "$source_project" "$work/snapshot"
# The staging edge network uses a fixed subnet. Release it before restoring.
compose "$source_project" down
deploy/staging/data.sh restore "$env_file" "$target_project" "$work/snapshot"
actual=$(sql "$target_project" "SELECT f.path FROM subjects_files f JOIN subjects s ON s.id=f.subject_id
 JOIN users u ON u.id=s.user_id WHERE u.email='restore@example.com' AND f.size_bytes=$size")
test "$actual" = "/static/files/$name"
media "$target_project" "cat data/files/$name" >"$work/restored"
cmp "$work/original" "$work/restored"
echo "Database ownership, path, length and attachment bytes match"
deploy/staging/host-metrics.py "$source_project" verified_restore
for event in backup verified_restore; do
 grep -Eq "^studify_last_${event}_timestamp_seconds [1-9][0-9]*$" "deploy/staging/.metrics/$source_project/$event.prom"
done
