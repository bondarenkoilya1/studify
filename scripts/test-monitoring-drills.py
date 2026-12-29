#!/usr/bin/env python3
"""Local D11.8 component drills. Run from the repository root.
Usage: python3 scripts/test-monitoring-drills.py LOCAL_CANDIDATE_API_IMAGE PREVIOUS_STAGING_SHA

Only uses cached images and a randomly named disposable Compose project. No
host ports, production secrets, real mail or external notifications. The
database, Grafana history and 8 MiB disk fixture are separate test volumes.
"""
import base64
import datetime as dt
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.parse
import uuid

def call(*argv, soft=False, env=None, binary=False):
    p = subprocess.run(argv, capture_output=True, text=not binary, env=env)
    if p.returncode and not soft:
        # Keep test credentials out of failures and never display complete commands.
        raise RuntimeError(f'{argv[0]} {argv[1]} failed ({p.returncode}): '+str(p.stderr)[-450:])
    return (p.stdout if binary else p.stdout.strip()) if not p.returncode else ''

def wait(fn, why, timeout=100):
    start=time.monotonic(); last=None
    while time.monotonic()-start<timeout:
        try:
            v=fn()
            if v: return v
        except (RuntimeError, ValueError, KeyError) as e:
            last=e
        time.sleep(.5)
    raise RuntimeError(f'{why} timed out: '+str(last))

def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec='milliseconds')

def mark(s):
    print(now(), s, flush=True)

def main(temp, candidate, previous):
    assert re.fullmatch(r'[0-9a-f]{40}',previous), 'expected previous local staging SHA'
    for ref in [candidate]+[f'studify/staging-{s}:{previous}' for s in ('api','migrate','edge')]:
        call('docker','image','inspect','--format','{{.Id}}',ref)
    project='studify-d118-'+uuid.uuid4().hex[:12]
    root=Path.cwd().resolve(); src=root/'deploy/staging/compose.yaml'
    common=['docker','compose','--env-file','/dev/null','-p',project]
    env=os.environ.copy()
    # Do not import .env, staging.env or configured SMTP/notification recipients.
    for k in list(env):
        if k.startswith(('STUDIFY_','COMPOSE_','SMTP_','GF_')): del env[k]
    env.update(COMPOSE_PROJECT_NAME=project,STUDIFY_RELEASE=previous,POSTGRES_PASSWORD=secrets.token_hex(18),
        JWT_ACCESS_SECRET=secrets.token_hex(32),JWT_REFRESH_SECRET=secrets.token_hex(32),
        TOTP_ENCRYPTION_KEY=base64.b64encode(secrets.token_bytes(32)).decode(),STUDIFY_GRAFANA_USER='observer',
        STUDIFY_GRAFANA_PASSWORD=secrets.token_hex(18),STUDIFY_METRICS_PASSWORD=secrets.token_hex(18),
        STUDIFY_DOMAIN='localhost',STUDIFY_WEB_ORIGIN='https://localhost:14443',STUDIFY_HTTP_PORT='14080',
        STUDIFY_HTTPS_PORT='14443',SMTP_HOST='mailpit',SMTP_PORT='1025',MAIL_FROM='noreply@example.test')
    cfg=json.loads(call(*common,'--profile','mail-test','-f',str(src),'config','--format','json',env=env))
    private=temp/'assets'; private.mkdir(); private.chmod(0o755)
    metrics=temp/'textfiles'; metrics.mkdir(); metrics.chmod(0o755)
    for service in cfg['services'].values():
        service.pop('ports',None); service.pop('restart',None)
    svc=cfg['services']
    whitelist={'postgres','migrate','api','edge','pg-monitor-init','postgres-exporter','node-exporter','prometheus','grafana','mailpit'}
    if set(svc)-whitelist: raise ValueError('New staging services require explicit drill review')
    # New routing, no host-published service, no host/inherited DB volumes.
    for name in ('edge','private'): cfg['networks'][name]={'name':f'{project}_{name}','internal':True}
    svc['edge']['networks']={'edge':None}
    svc['api']['image']=candidate
    svc['api']['environment']['STUDIFY_RELEASE']='d118-worktree'
    svc['node-exporter']['volumes']=[{'type':'bind','source':str(metrics),'target':'/textfile','read_only':True},
        {'type':'volume','source':'small-disk','target':'/synthetic-disk'}]
    # Include only a tiny, test-only tmpfs in this drill's filesystem collector.
    svc['node-exporter']['command']+=['--collector.filesystem.mount-points-include=^/synthetic-disk$',
                                      '--collector.filesystem.fs-types-exclude=^none$']
    cfg['volumes']['small-disk']={'name':project+'_small-disk','driver':'local',
        'driver_opts':{'type':'tmpfs','device':'tmpfs','o':'size=8m,mode=0777'}}
    svc['observer']={'image':svc['grafana']['image'],'entrypoint':['sh','-c','exec sleep 1800'],
        'networks':{'edge':None,'private':None},'volumes':[{'type':'bind','source':str(private),'target':'/drill','read_only':True},
        {'type':'volume','source':'small-disk','target':'/synthetic-disk'}]}
    # Whitelist all bind mounts. No working secrets, data, Docker socket or machine roots.
    allow={root/'deploy/staging'/x for x in ('Caddyfile','pg-monitor.sh','datasource.yaml','prometheus.yaml')}
    allow|={root/'grafana/provisioning/dashboards',metrics,private}
    allow={path.resolve() for path in allow}
    for service in svc.values():
        for v in service.get('volumes',[]):
            if v.get('type')=='bind':
                if Path(v['source']).resolve() not in allow or not v.get('read_only'):
                    raise ValueError('Unexpected bind mount; re-review test configuration: '+v['target'])
    cfg_file=temp/'compose.json'; cfg_file.write_text(json.dumps(cfg)); cfg_file.chmod(0o600)
    def dc(*args,soft=False): return call(*common,'-f',str(cfg_file),'--profile','mail-test',*args,env=env,soft=soft)
    def obs(*args,soft=False): return dc('exec','-T','observer',*args,soft=soft)
    def curl(url,*args,soft=False):
        return obs('curl','-sS','--max-time','5',*args,url,soft=soft)
    public=['--cacert','/drill/test-ca.pem','--connect-to','localhost:14443:edge:14443']
    def status(url,external=False):
        return curl(url,*(public if external else []),'-o','/dev/null','-w','%{http_code}',soft=True)
    origin=env['STUDIFY_WEB_ORIGIN']
    def prom(expr,at=None):
        opts={'query':expr}
        if at is not None: opts['time']=str(at)
        result=json.loads(curl('http://api:9090/api/v1/query?'+urllib.parse.urlencode(opts),'-f'))
        assert result['status']=='success'
        return [r['value'][1] for r in result['data']['result']]
    def query_to(expr,val):
        return wait(lambda:prom(expr)==[str(val)],'Prometheus '+expr)
    def fresh_up(after):
        return wait(lambda:any(float(v)>=after for v in prom(
            'timestamp(up{job="studify-staging"}) and (up{job="studify-staging"} == 1)')),'fresh successful API scrape')
    def db_scalar(sql):
        return dc('exec','-T','postgres','psql','-XAtq','-U','studify','-d','studify','-c',sql)
    def api_metrics():
        # Mirror staging's private listener; no host binding.
        return dc('exec','-T','api','wget','-qO-','http://127.0.0.1:9091/metrics')
    def panels_loaded():
        data=json.loads(curl('http://grafana:3000/api/search?type=dash-db','-f','-u','observer:'+env['STUDIFY_GRAFANA_PASSWORD']))
        return {r.get('uid') for r in data} >= {'studify-postgresql','studify-background','studify-server','studify-overview'}
    def install_api(image,release):
        svc['api']['image']=image; svc['api']['environment']['STUDIFY_RELEASE']=release
        cfg_file.write_text(json.dumps(cfg))
        dc('up','--pull','never','-d','--no-deps','--wait','--wait-timeout','90','--force-recreate','api','prometheus')
        wait(lambda:status('http://api:8080/readyz')=='200','ready API')
        fresh_up(time.time())
        assert panels_loaded() and db_scalar("SELECT count(*) FROM users WHERE email='drill@example.test'")=='1'
    # Prevent any accidental reuse of a non-test project.
    assert not dc('ps','-aq')
    try:
        mark('BEGIN '+project+' candidate='+candidate+' previous='+previous)
        dc('up','--pull','never','-d','--wait','--wait-timeout','120')
        edge=dc('ps','-q','edge'); assert re.fullmatch('[a-f0-9]{12,64}',edge)
        call('docker','cp',edge+':/data/caddy/pki/authorities/local/root.crt',str(private/'test-ca.pem'))
        (private/'test-ca.pem').chmod(0o644)
        wait(lambda:status(origin+'/',True)=='200' and status(origin+'/api/auth/session',True)=='200','edge + API')
        assert panels_loaded(); query_to('up{job="studify-staging"}',1)
        old_time=time.time(); assert prom('up{job="studify-staging"}',old_time)==['1']
        mark('BASELINE verified local TLS/edge, API, 4 dashboards, fresh scrape')
        mark('POSTGRES fault start'); dc('stop','-t','5','postgres')
        wait(lambda:status('http://api:8080/livez')=='200' and status('http://api:8080/readyz')=='503','database stopped')
        assert 'studify_queue_scrape_success 0' in api_metrics() and 'studify_queue_entries{' not in api_metrics()
        query_to('studify_queue_scrape_success{job="studify-staging"}',0)
        assert not prom('studify_queue_entries{job="studify-staging"}')
        mark('POSTGRES detected: live 200, ready 503; Prometheus queue unknown')
        dc('start','postgres'); wait(lambda:status('http://api:8080/readyz')=='200','database recovered')
        assert 'studify_queue_scrape_success 1' in api_metrics()
        query_to('studify_queue_scrape_success{job="studify-staging"}',1)
        mark('POSTGRES recovered: ready 200, queue collection restored in Prometheus')
        mark('SMTP fault start'); dc('stop','-t','3','mailpit')
        payload=json.dumps({'email':'drill@example.test','password':secrets.token_urlsafe(24)})
        assert curl(origin+'/api/auth/register',*public,'-H','Content-Type: application/json','-X','POST','-d',payload,'-o','/dev/null','-w','%{http_code}')=='201'
        wait(lambda:db_scalar('SELECT count(*) FROM mail_outbox WHERE attempts>=1 AND next_attempt_at>now()')=='1','SMTP retry')
        assert 'studify_mail_delivery_total{outcome="retry"} 1' in api_metrics()
        mark('SMTP detected: registration 201, one deferred mail after failed delivery')
        dc('start','mailpit')
        wait(lambda:db_scalar('SELECT count(*) FROM mail_outbox')=='0','mail recovered')
        assert int(json.loads(curl('http://mailpit:8025/api/v1/messages','-f'))['total'])==1
        assert 'studify_mail_delivery_total{outcome="accepted"} 1' in api_metrics()
        mark('SMTP recovered: outbox empty, one message in isolated Mailpit')
        mark('API fault start'); dc('stop','-t','5','api')
        wait(lambda:status(origin+'/',True)=='200' and status(origin+'/api/auth/session',True) in ('502','503'),'API down with static up')
        mark('API detected: static 200, session endpoint 502/503')
        dc('start','api'); wait(lambda:status(origin+'/api/auth/session',True)=='200','API recovered')
        dc('up','--pull','never','-d','--no-deps','--wait','--force-recreate','prometheus')
        fresh_up(time.time())
        mark('API recovered: session 200, scrape restored after documented Prometheus recreation')
        mark('SCRAPE fault start'); dc('stop','-t','5','prometheus')
        wait(lambda:status('http://api:9090/-/ready') not in ('200',) and status(origin+'/api/auth/session',True)=='200','scraper down')
        mark('SCRAPE detected: collector unavailable while API is healthy')
        dc('start','prometheus'); fresh_up(time.time())
        mark('SCRAPE recovered: up=1')
        expr='node_filesystem_avail_bytes{job="studify-node",mountpoint="/synthetic-disk"}'
        before=int(float(wait(lambda:(prom(expr) or [''])[0],'bounded disk sampled')))
        assert 6*1024**2<before<=8*1024**2,before
        mark('DISK fault start: bounded 8 MiB test volume only')
        obs('dd','if=/dev/zero','of=/synthetic-disk/fixture.bin','bs=1048576','count=7')
        wait(lambda:any(0<float(v)<before*.2 for v in prom(expr)),'low free test space')
        mark('DISK detected: less than 20% free, volume not exhausted')
        obs('rm','/synthetic-disk/fixture.bin'); wait(lambda:any(float(v)>=before*.9 for v in prom(expr)),'test disk restored')
        mark('DISK recovered: free space back above 90% of initial value')
        mark('ROLLBACK start'); install_api('studify/staging-api:'+previous,previous)
        assert prom('up{job="studify-staging"}',old_time)==['1']
        mark('ROLLBACK verified: previous API healthy, dashboards/old sample/account preserved')
        install_api(candidate,'d118-worktree'); assert prom('up{job="studify-staging"}',old_time)==['1']
        mark('UPDATE verified: candidate healthy, dashboards/old sample/account preserved')
    finally:
        dc('down','--volumes','--remove-orphans','--timeout','5')
        mark('CLEANED '+project)

if __name__=='__main__':
    if len(sys.argv)!=3: raise SystemExit(__doc__)
    with tempfile.TemporaryDirectory(prefix='studify-d118-') as d:
        main(Path(d),sys.argv[1],sys.argv[2])
