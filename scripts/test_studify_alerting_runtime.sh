#!/bin/sh
# D11.6 isolated runtime smoke test; no public ports, pulls, credentials, or live stack.
set -eu
umask 022
cd "$(dirname "$0")/.."
root=$PWD
go_image="${STUDIFY_ALERT_TEST_GO_IMAGE:-studify/d08-check:latest}"
prom_image=prom/prometheus:latest
graf_image=grafana/grafana:latest
# Require the already-reviewed local images instead of pulling.
test "$(docker image inspect --format '{{.Id}}' "$prom_image")" = 'sha256:a6f2ddb4d32d78318cb4b13444db5bc15121785be19b74599ae1067a9a20761c'
test "$(docker image inspect --format '{{.Id}}' "$graf_image")" = 'sha256:5733544633c2af3000acf7cb689848aaa9a87f8562d15e3f27b3f0f1341263a7'
docker image inspect --format '{{.Id}}' "$go_image" >/dev/null
name="studify-d116-$(python3 -B -c 'import uuid; print(uuid.uuid4().hex[:12])')"
tmp=$(mktemp -d)
chmod 755 "$tmp"
net="$name-net"
fixture="$name-fixture"
prom="$name-prom"
graf="$name-graf"
promvol="$name-prdata"
grafvol="$name-gfdata"
cleanup() {
  result=$?
  trap - EXIT HUP INT TERM
  if [ "$result" -ne 0 ]; then
    echo "D11.6 fixture failure: $name" >&2
    docker logs --tail 35 "$graf" 2>/dev/null || true
    docker logs --tail 12 "$fixture" 2>/dev/null || true
  fi
  # Only this randomly named test project's resources are removed.
  for c in "$graf" "$prom" "$fixture"; do
    if [ "$(docker inspect --format '{{index .Config.Labels "studify.d116.test"}}' "$c" 2>/dev/null || true)" = "$name" ]; then
      docker rm -f "$c" >/dev/null 2>&1 || true
    fi
  done
  if [ "$(docker network inspect --format '{{index .Labels "studify.d116.test"}}' "$net" 2>/dev/null || true)" = "$name" ]; then
    docker network rm "$net" >/dev/null 2>&1 || true
  fi
  for v in "$grafvol" "$promvol"; do
    if [ "$(docker volume inspect --format '{{index .Labels "studify.d116.test"}}' "$v" 2>/dev/null || true)" = "$name" ]; then
      docker volume rm "$v" >/dev/null 2>&1 || true
    fi
  done
  rm -rf "$tmp"
  exit "$result"
}
trap cleanup EXIT HUP INT TERM
cat > "$tmp/main.go" <<'GO'
package main
import (
 "encoding/json"
 "fmt"
 "log"
 "net/http"
 "os"
 "strings"
 "sync"
 "time"
)
func main() {
 state := func() string {
   b, _ := os.ReadFile("/fixture/state")
   return strings.TrimSpace(string(b))
 }
 var mu sync.Mutex
 var readyOK,readyBad,appsOK,appsBad,fast,total,exhausted,workerErrors uint64
 metric := func(w http.ResponseWriter) { w.Header().Set("Content-Type","text/plain; version=0.0.4") }
 http.HandleFunc("/metrics-api",func(w http.ResponseWriter,r *http.Request){
  metric(w)
  mode:=state()
  if mode=="api-down" {w.WriteHeader(503);return}
  mu.Lock()
  defer mu.Unlock()
  faults:=mode=="faults"
  if faults {
   readyBad++; appsBad+=100; total+=100; exhausted++; workerErrors++
  } else {
   readyOK++; appsOK+=100; fast+=100; total+=100
  }
  fmt.Fprintf(w,"# TYPE studify_requests_total counter\nstudify_requests_total{route=\"/readyz\",method=\"GET\",status=\"200\"} %d\nstudify_requests_total{route=\"/readyz\",method=\"GET\",status=\"503\"} %d\nstudify_requests_total{route=\"/api/tasks\",method=\"GET\",status=\"200\"} %d\nstudify_requests_total{route=\"/api/tasks\",method=\"GET\",status=\"503\"} %d\n",readyOK,readyBad,appsOK,appsBad)
  fmt.Fprintf(w,"# TYPE studify_http_request_duration_seconds histogram\nstudify_http_request_duration_seconds_bucket{route=\"/api/tasks\",method=\"GET\",le=\"1\"} %d\nstudify_http_request_duration_seconds_bucket{route=\"/api/tasks\",method=\"GET\",le=\"5\"} %d\nstudify_http_request_duration_seconds_bucket{route=\"/api/tasks\",method=\"GET\",le=\"+Inf\"} %d\nstudify_http_request_duration_seconds_count{route=\"/api/tasks\",method=\"GET\"} %d\nstudify_http_request_duration_seconds_sum{route=\"/api/tasks\",method=\"GET\"} %.2f\n",fast,total,total,total,float64(fast)*0.5+float64(total-fast)*4.8)
  fmt.Fprintf(w,"studify_mail_delivery_total{outcome=\"exhausted\"} %d\nstudify_worker_outcomes_total{worker=\"file_cleanup\",outcome=\"error\"} %d\n",exhausted,workerErrors)
  if mode=="queue-down" {fmt.Fprint(w,"studify_queue_scrape_success 0\n");return}
  var mailAge,fileAge int
  if faults {mailAge=999;fileAge=2345}
  fmt.Fprintf(w,"studify_queue_scrape_success 1\nstudify_queue_oldest_ready_seconds{queue=\"mail\"} %d\nstudify_queue_oldest_ready_seconds{queue=\"file_cleanup\"} %d\n",mailAge,fileAge)
 })
 http.HandleFunc("/metrics-pg",func(w http.ResponseWriter,r *http.Request){
  metric(w);fmt.Fprint(w,"pg_up 1\npg_exporter_last_scrape_error 0\n")
 })
 http.HandleFunc("/metrics-node",func(w http.ResponseWriter,r *http.Request){
  metric(w)
  faults:=state()=="faults"
  for _,mount:=range []string{"/","/data"}{
   avail,inodes:=999999999,900
   if faults && mount=="/" {avail=100;inodes=1}
   fmt.Fprintf(w,"node_filesystem_avail_bytes{mountpoint=\"%s\",fstype=\"ext4\"} %d\nnode_filesystem_files_free{mountpoint=\"%s\",fstype=\"ext4\"} %d\nnode_filesystem_files{mountpoint=\"%s\",fstype=\"ext4\"} 1000\n",mount,avail,mount,inodes,mount)
  }
  age:=int64(10)
  if faults {age=100000}
  fmt.Fprintf(w,"node_textfile_scrape_error 0\nstudify_last_backup_available 1\nstudify_last_verified_restore_available 1\nstudify_last_backup_timestamp_seconds %d\nstudify_last_verified_restore_timestamp_seconds %d\n",time.Now().Unix()-age,time.Now().Unix()-age)
 })
 http.HandleFunc("/metrics-external-api",func(w http.ResponseWriter,r *http.Request){
  metric(w)
  if state()=="faults" {fmt.Fprint(w,"probe_success 0\n");return}
  fmt.Fprintf(w,"probe_success 1\nprobe_ssl_earliest_cert_expiry %d\n",time.Now().Unix()+100000)
 })
 http.HandleFunc("/metrics-external-web",func(w http.ResponseWriter,r *http.Request){
  metric(w)
  age:=int64(100000)
  if state()=="faults" {age=10}
  fmt.Fprintf(w,"probe_success 1\nprobe_ssl_earliest_cert_expiry %d\n",time.Now().Unix()+age)
 })
 http.HandleFunc("/notification",func(w http.ResponseWriter,r *http.Request){
   // Test payload only: no user data, print just synthetic alert labels and state.
   var p struct{ Alerts []struct{ Status string; Labels map[string]string } }
   r.Body=http.MaxBytesReader(w,r.Body,65536)
   if r.Method!="POST" || json.NewDecoder(r.Body).Decode(&p)!=nil {w.WriteHeader(400);return}
   for _,a:=range p.Alerts{
    if a.Status=="firing" || a.Status=="resolved" {fmt.Printf("%s|%s\n",a.Status,a.Labels["alertname"])}
   }
   w.WriteHeader(204)
 })
 log.Fatal(http.ListenAndServe(":8080",nil))
}
GO
# Generate policy with fictitious test values; production pending policy remains untouched.
PYTHONDONTWRITEBYTECODE=1 python3 -B - "$tmp" <<'PY'
from pathlib import Path
import json
import sys
sys.path.insert(0,"scripts")
import studify_alerting as sa
from test_studify_alerting import fixture, rules
tmp=Path(sys.argv[1])
p=fixture()
p.update(evaluation_interval="10s", health_for="10s", threshold_for="10s",
         event_for="10s", observation_window="1m", probe_interval="10s", group_wait="1s", group_interval="5s", repeat_interval="1m")
internal=sa.build("internal",p,"local-test")
external=sa.build("external",p,"local-test","https://example.test")
# Both profiles share only this disposable test Grafana; production hosts remain independent.
internal["alerting/rules.yaml"]["groups"].append(external["alerting/rules.yaml"]["groups"][0])
for rel,obj in internal.items():
    file=tmp/rel
    file.parent.mkdir(exist_ok=True)
    file.write_text(json.dumps(obj),encoding="utf-8")
# Get syntax checked in the exact Prometheus image, including external expressions.
exprs=[]
for config_rules in (internal["alerting/rules.yaml"]["groups"][0]["rules"], external["alerting/rules.yaml"]["groups"][0]["rules"]):
    for i,r in enumerate(config_rules):
        exprs.append({"record": "studify_fixture:"+r["uid"].replace("-","_"),
                      "expr":r["data"][0]["model"]["expr"]})
(tmp/"promql-rules.yaml").write_text(json.dumps({"groups":[{"name":"fixture","rules":exprs}]}))
scrapes=[]
for service,path in (("api","/metrics-api"),("postgres","/metrics-pg"),("node","/metrics-node")):
    scrapes.append({"job_name":"fixture-"+service,"metrics_path":path,"static_configs":[
        {"targets":["studify-alert-test-sink:8080"],
         "labels":{"environment":"staging","service":service}}]})
scrapes.append({"job_name":"studify-https", "static_configs":[
    {"targets":["studify-alert-test-sink:8080"],"labels":{"environment":"staging","service":service}}
    for service in ("external-web","external-api")], "relabel_configs":[
    {"source_labels":["service"],"regex":"(.*)","target_label":"__metrics_path__","replacement":"/metrics-$1"}]})
(tmp/"prometheus.yaml").write_text(json.dumps({"global":{"scrape_interval":"2s","scrape_timeout":"1s"},"scrape_configs":scrapes}))
(tmp/"datasource.yaml").write_text(json.dumps({"apiVersion":1,"datasources":[
    {"name":"Prometheus","uid":sa.DS,"type":"prometheus","access":"proxy","url":"http://fixture-prom:9090","isDefault":True}]}))
(tmp/"state").write_text("healthy\n")
PY
docker run --pull=never --rm --network none -v "$tmp:/fixture" --entrypoint /bin/sh "$go_image" -ec \
 'CGO_ENABLED=0 GOTOOLCHAIN=local GO111MODULE=off go build -o /fixture/sink /fixture/main.go'
chmod 755 "$tmp/sink"
docker network create --internal --label "studify.d116.test=$name" "$net" >/dev/null
docker volume create --label "studify.d116.test=$name" "$promvol" >/dev/null
docker volume create --label "studify.d116.test=$name" "$grafvol" >/dev/null
docker run -d --pull=never --label "studify.d116.test=$name" --name "$fixture" --network "$net" --network-alias studify-alert-test-sink \
 -v "$tmp:/fixture:ro" --entrypoint /fixture/sink "$prom_image" >/dev/null
docker run -d --pull=never --label "studify.d116.test=$name" --name "$prom" --network "$net" --network-alias fixture-prom \
 -v "$tmp:/fixture:ro" -v "$promvol:/prometheus" "$prom_image" \
 --config.file=/fixture/prometheus.yaml --storage.tsdb.path=/prometheus >/dev/null
docker exec "$prom" promtool check rules /fixture/promql-rules.yaml
docker run -d --pull=never --label "studify.d116.test=$name" --name "$graf" --network "$net" \
 -v "$tmp/alerting:/etc/grafana/provisioning/alerting:ro" \
 -v "$tmp/datasource.yaml:/etc/grafana/provisioning/datasources/prometheus.yaml:ro" \
 -v "$root/grafana/provisioning/dashboards:/etc/grafana/provisioning/dashboards:ro" -v "$grafvol:/var/lib/grafana" \
 -e GF_SECURITY_ADMIN_USER=fixture -e GF_SECURITY_ADMIN_PASSWORD=fixture-only-not-secret \
 -e GF_ANALYTICS_REPORTING_ENABLED=false -e GF_ANALYTICS_CHECK_FOR_UPDATES=false \
 -e GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES=false \
 -e GF_AUTH_ANONYMOUS_ENABLED=false -e GF_USERS_ALLOW_SIGN_UP=false \
 -e GF_SERVER_ROOT_URL=http://fixture-grafana.invalid \
 "$graf_image" >/dev/null
for i in $(seq 1 50); do
  test "$(docker inspect --format '{{.State.Running}}' "$graf")" = true || exit 1
  if docker exec "$graf" curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1; then break; fi
  sleep 2
done
# Read actual Grafana provisioning APIs, not image metadata.
gapi() { docker exec "$graf" sh -ec 'curl -fsS -u "$GF_SECURITY_ADMIN_USER:$GF_SECURITY_ADMIN_PASSWORD" "http://127.0.0.1:3000$1"' -- "$1"; }
expected=$(python3 -B -c 'import json,sys; print(sum(len(g["rules"]) for g in json.load(open(sys.argv[1]))["groups"]))' "$tmp/alerting/rules.yaml")
gapi /api/v1/provisioning/alert-rules | python3 -B -c 'import sys,json; r=json.load(sys.stdin); assert len(r)==int(sys.argv[1]),len(r); print("Grafana provisioned",len(r),"alert rules")' "$expected"
gapi /api/v1/provisioning/contact-points | python3 -B -c 'import sys,json; r=json.load(sys.stdin); assert any(v["uid"]=="studify-test-webhook" for v in r); print("Grafana loaded local-only contact point")'
gapi /api/v1/provisioning/policies | python3 -B -c 'import sys,json;r=json.load(sys.stdin); assert r["receiver"]=="Studify operations"; print("Grafana loaded notification policy")'
# Record the prior notification counts; require a new event after each state transition.
prior() { docker logs "$fixture" > "$tmp/prior" 2>&1; }
wait_alerts() {
  for _ in $(seq 1 90); do
    docker logs "$fixture" > "$tmp/after" 2>&1
    missing=''
    for wanted in "$@"; do
      before=$(grep -Fxc "$wanted" "$tmp/prior" || true)
      after=$(grep -Fxc "$wanted" "$tmp/after" || true)
      if [ "$after" -le "$before" ]; then missing="$missing $wanted;"; fi
    done
    if [ -z "$missing" ]; then
      for wanted in "$@"; do printf '%s\n' "Received $wanted"; done
      return 0
    fi
    sleep 2
  done
  echo "Timed out waiting for:$missing" >&2
  for wanted in "$@"; do
    before=$(grep -Fxc "$wanted" "$tmp/prior" || true)
    after=$(grep -Fxc "$wanted" "$tmp/after" || true)
    if [ "$after" -gt "$before" ]; then printf '%s\n' "Received $wanted"; fi
  done
  return 1
}
state() { printf '%s\n' "$1" > "$tmp/state.next"; mv "$tmp/state.next" "$tmp/state"; }
# Allow the fresh datasource and readiness rate to collect enough samples.
sleep 15
prior; state api-down
wait_alerts 'firing|API metrics unavailable'
prior; state healthy
wait_alerts 'resolved|API metrics unavailable'
prior; state queue-down
wait_alerts 'firing|Queue metrics unavailable'
prior; state healthy
wait_alerts 'resolved|Queue metrics unavailable'
# Synthetic simultaneous failures, then explicit recovery. Distinct test-only
# counter increments persist for 1m; recovery waits for the lookback to expire.
group_alerts() {
  status=$1
  wait_alerts "$status|API readiness failure" "$status|Application HTTP 5xx" \
   "$status|Application p95 latency" "$status|mail oldest ready job" \
   "$status|file_cleanup oldest ready job" "$status|SMTP exhausted" \
   "$status|Background worker errors" "$status|Low available disk space (/)" \
   "$status|Low free inodes (/)" "$status|Backup missing or stale" \
   "$status|Verified restore missing or stale" "$status|external-api HTTPS unavailable" \
   "$status|external-web certificate near expiry"
}
prior; state faults
group_alerts firing
prior; state healthy
group_alerts resolved
# Record that an entirely absent family (rather than an observed zero) is unhealthy.
docker exec "$graf" curl -fsSG --data-urlencode \
 'query=(1 - min(probe_success{environment="staging",job="studify-https",service="external-missing-fixture"})) or on() max(absent(probe_success{environment="staging",job="studify-https",service="external-missing-fixture"}))' \
 http://fixture-prom:9090/api/v1/query | python3 -B -c 'import sys,json;v=json.load(sys.stdin)["data"]["result"];assert len(v)==1 and float(v[0]["value"][1])==1;print("Absent probe family -> explicit failure")'
echo "D11.6 isolated runtime smoke passed; cleanup follows."
