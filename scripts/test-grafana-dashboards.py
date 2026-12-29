#!/usr/bin/env python3
"""Run from the repository root: python3 scripts/test-grafana-dashboards.py

Requires Docker and the already-cached, pinned staging Grafana/Prometheus
images. The test uses a newly created internal network, no published ports,
a fresh Grafana data volume in memory, and synthetic samples only.
"""
import json
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
import time
import urllib.parse
import uuid

root = Path.cwd().resolve()
compose = (root / 'deploy/staging/compose.yaml').read_text()
dash = root / 'grafana/provisioning/dashboards'
datasource = root / 'deploy/staging/datasource.yaml'
uid = 'studify-prometheus'
network = 'studify-grafana-smoke-' + uuid.uuid4().hex[:12]
owned = []
label = 'studify.dashboard-test=' + network
creds = 'smoke:' + secrets.token_urlsafe(24)
expected = {'studify-overview', 'studify-server', 'studify-postgresql', 'studify-background'}

def cli(*cmd, quiet=False):
    p = subprocess.run(cmd, text=True, capture_output=True)
    if p.returncode:
        # Never print curl arguments or credentials on failure.
        if not quiet:
            raise RuntimeError(f'{cmd[0]} failed: {p.stderr.strip()[:500]}')
        return ''
    return p.stdout.strip()

def image(name):
    refs = re.findall(r'^\s*image:\s+(' + re.escape(name) + r':[^ \r\n]+@sha256:[0-9a-f]{64})\s*$', compose, re.M)
    if not refs or len(set(refs)) != 1:
        raise RuntimeError('No unique pinned image for ' + name)
    cli('docker', 'image', 'inspect', '--format', '{{.Id}}', refs[0])
    return refs[0]

def start(service, opts, ref, args=()):
    cid = cli('docker','run','--pull=never','--label',label,'--network',network,'--network-alias',service,'--name',network+'-'+service,'-d',*opts,ref,*args)
    assert re.fullmatch('[0-9a-f]{64}',cid)
    owned.append(cid)
    return cid

def await_until(fn, timeout=70):
    start_time=time.monotonic(); last=None
    while time.monotonic()-start_time < timeout:
        try:
            v=fn()
            if v: return v
        except (RuntimeError, ValueError, KeyError) as e:
            last=e
        time.sleep(.5)
    raise RuntimeError('Check timed out: '+str(last))

def txt(directory,service,body):
    p=directory/(service+'.txt'); temp=p.with_suffix('.next')
    temp.write_text(body.strip()+'\n'); temp.chmod(0o644); temp.replace(p)

def series(name,value,**labels):
    key='{'+','.join(k+'='+json.dumps(v) for k,v in sorted(labels.items()))+'}' if labels else ''
    return f'{name}{key} {value}'

def api_samples(count=10, queue=4, good=True):
    rows = [series('studify_requests_total',count,method='GET',route='/api/tasks',status='200'),
            series('studify_requests_total',count,method='GET',route='/readyz',status='200'),
            series('studify_queue_scrape_success',int(good)),series('process_resident_memory_bytes',42*1024**2)]
    for name,value in [('open_connections',2),('in_use_connections',1),('idle_connections',1),('max_open_connections',10),('wait_count_total',0),('wait_duration_seconds_total',0)]:
        rows.append(series('go_sql_'+name,value,db_name='studify'))
    for bound,n in [('.1',count//2),('1',count),('+Inf',count)]:
        rows.append(series('studify_http_request_duration_seconds_bucket',n,method='GET',route='/api/tasks',le=bound))
    rows.append(series('studify_http_request_duration_seconds_count',count,method='GET',route='/api/tasks'))
    for outcome in ('accepted','retry','exhausted','invalid'):
        rows.append(series('studify_mail_delivery_total',0,outcome=outcome))
    for outcome in ('removed','error'):
        rows.append(series('studify_worker_outcomes_total',0,worker='file_cleanup',outcome=outcome))
    if good:
        for q in ('mail','file_cleanup'):
            for state in ('ready','deferred','in_progress'):
                rows.append(series('studify_queue_entries',queue if q=='mail' and state=='ready' else 0,queue=q,state=state))
            rows.append(series('studify_queue_oldest_ready_seconds',2 if q=='mail' and queue else 0,queue=q))
    return '\n'.join(rows)

def fixtures(d):
    txt(d,'api',api_samples())
    pg=[series('pg_up',1),series('pg_locks_count',1,datname='studify',mode='accesssharelock')]
    pg.extend(series(n,v,datname='studify') for n,v in [('pg_stat_database_numbackends',2),('pg_stat_database_deadlocks',0),('pg_database_size_bytes',4096)])
    txt(d,'postgres','\n'.join(pg))
    now=int(time.time())
    node=[series('node_cpu_seconds_total',10,cpu='0',mode='idle'),series('node_memory_MemAvailable_bytes',1024**3),series('node_textfile_scrape_error',0),
          series('studify_container_snapshot_timestamp_seconds',now-5),series('studify_container_restarts',0,container_service='api')]
    for n,v in [('avail_bytes',4096),('files_free',8),('files',10)]:
        node.append(series('node_filesystem_'+n,v,mountpoint='/',fstype='ext4',device='fixture'))
    for n in ('backup','verified_restore'):
        node.extend([series('studify_last_'+n+'_available',1),series('studify_last_'+n+'_timestamp_seconds',now-60)])
    txt(d,'node','\n'.join(node))
    # No external HTTPS target is provisioned in this fixture (D11.6).
    return {'global':{'scrape_interval':'1s','evaluation_interval':'1s'},
        'scrape_configs':[{'job_name':'fixture-'+s,'metrics_path':'/user/'+s+'.txt',
            'fallback_scrape_protocol':'PrometheusText0.0.4',
            'static_configs':[{'targets':['127.0.0.1:9090'],'labels':{'environment':'staging','service':s}}]} for s in ('api','postgres','node')]}

def run(d):
    d.chmod(0o755)
    f=d/'fixtures'; f.mkdir(mode=0o755)
    prom_config=d/'prometheus.yml'; prom_config.write_text(json.dumps(fixtures(f))); prom_config.chmod(0o644)
    prom, grafana = [image(n) for n in ('prom/prometheus','grafana/grafana')]
    cli('docker','network','create','--internal','--label',label,network)
    start('api',['--network-alias','prometheus','--mount',f'type=bind,src={f},dst=/fixture,readonly','--mount',f'type=bind,src={prom_config},dst=/etc/prometheus/prometheus.yml,readonly','--tmpfs','/prometheus:uid=65534,gid=65534'],prom,
          ['--config.file=/etc/prometheus/prometheus.yml','--web.user-assets=/fixture','--storage.tsdb.path=/prometheus','--storage.tsdb.retention.time=1h'])
    gcid=start('grafana',['--env','GF_SECURITY_ADMIN_USER=smoke','--env','GF_SECURITY_ADMIN_PASSWORD='+creds.split(':',1)[1],
          '--env','GF_ANALYTICS_REPORTING_ENABLED=false','--env','GF_ANALYTICS_CHECK_FOR_UPDATES=false','--env','GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES=false',
          '--env','GF_PLUGINS_PREINSTALL_DISABLED=true','--env','GF_AUTH_ANONYMOUS_ENABLED=false',
          '--tmpfs','/var/lib/grafana:uid=472,gid=0',
          '--mount',f'type=bind,src={dash},dst=/etc/grafana/provisioning/dashboards,readonly',
          '--mount',f'type=bind,src={datasource},dst=/etc/grafana/provisioning/datasources/prometheus.yaml,readonly'],grafana)

    gf='http://127.0.0.1:3000'; direct='http://api:9090/api/v1/query'; proxy=gf+'/api/datasources/proxy/uid/'+uid+'/api/v1/query'
    def get(url):
        args=['docker','exec',gcid,'curl','-fsS','--max-time','5']
        if url.startswith(gf+'/'): args.extend(['-u',creds])
        return json.loads(cli(*args,url))
    def query(url,expr,at=None):
        opts={'query':expr}
        if at is not None: opts['time']=str(at)
        reply=get(url+'?'+urllib.parse.urlencode(opts))
        if reply.get('status')!='success': raise RuntimeError(str(reply)[:500])
        return reply['data']['result']
    def val(res):
        return [r['value'][1] for r in res]
    await_until(lambda:get(gf+'/api/health').get('database')=='ok')
    await_until(lambda:{r.get('uid') for r in get(gf+'/api/search?type=dash-db')}==expected)
    assert get(gf+'/api/datasources/uid/'+uid)['url']=='http://api:9090'
    boards={}
    for board_uid in sorted(expected):
        loaded=get(gf+'/api/dashboards/uid/'+board_uid)
        assert loaded['dashboard']['uid']==board_uid, (board_uid,loaded['dashboard']['uid'])
        # Grafana 13's legacy response may set provisioned=false even for a
        # file-backed dashboard. Verify the actual external ID and payload.
        assert Path(loaded['meta'].get('provisionedExternalId','')).name == board_uid+'.json'
        on_disk=json.loads((dash/'json'/(board_uid+'.json')).read_text())
        def content(b):
            return [(p['id'],p['title'],[t['expr'] for t in p['targets']]) for p in b['panels']]
        assert content(loaded['dashboard'])==content(on_disk),board_uid
        boards[board_uid]=loaded['dashboard']
    await_until(lambda: val(query(direct,'count(up{environment="staging"} == 1)'))==['3'])
    ready='studify_queue_entries{environment="staging",service="api",queue="mail",state="ready"}'
    assert val(query(proxy,ready))==['4']
    print('PASS: clean Grafana provisioned four dashboards, one stable datasource; all fixture targets UP.', flush=True)
    def expand(s,env='staging'):
        return s.replace('\x24__rate_interval','6s').replace('\x24environment',env)
    def pane(name,n):
        return expand(boards[name]['panels'][n]['targets'][0]['expr'])
    traffic=pane('studify-overview',3); p95=expand(boards['studify-overview']['panels'][5]['targets'][1]['expr'])
    await_until(lambda:val(query(proxy,traffic))==['0'])
    time.sleep(2); txt(f,'api',api_samples(60))
    # Capture the server's actual evaluation time for a positive observation.
    # Subtracting a local offset can land just before the scrape on fast runs.
    def active_at():
        rows=query(direct,traffic)
        if not rows or float(rows[0]['value'][1])<=0: return None
        timestamp=rows[0]['value'][0]
        if not any(float(v)>0 for v in val(query(direct,p95,timestamp))): return None
        if not query(direct,pane('studify-overview',6),timestamp): return None
        return timestamp
    at=await_until(active_at); total=0; panels=0
    for b in boards.values():
        for p in b['panels']:
            panels+=1
            for t in p['targets']:
                expr=expand(t['expr'])
                a=query(direct,expr,at); v=query(proxy,expr,at)
                canonical=lambda rows:sorted(json.dumps(r,sort_keys=True) for r in rows)
                assert canonical(a)==canonical(v),p['title']
                if 'probe_' in expr:
                    assert not v, 'unconfigured external HTTPS/TLS must stay empty'
                else:
                    assert v, 'no test observations for '+p['title']+': '+expr
                assert not query(proxy,expand(t['expr'],'missing'),at), 'absent environment rendered zero'
                total+=1
    print(f'PASS: {panels} panels / {total} queries: Grafana proxy = Prometheus. Absent environment yields zero series for every query.', flush=True)
    await_until(lambda:val(query(proxy,traffic))==['0'])
    assert val(query(proxy,p95))==['NaN']
    print('PASS: measured idle traffic is zero; p95 is undefined, not zero.', flush=True)
    # Force queue collection error, not API target loss.
    before_failure=time.time(); time.sleep(2)
    txt(f,'api',api_samples(60,good=False))
    await_until(lambda:val(query(proxy,'studify_queue_scrape_success{environment="staging"}'))==['0'])
    mail_query=next(expand(t['expr']) for p in boards['studify-background']['panels'] for t in p['targets'] if 'studify_queue_entries' in t['expr'] and 'queue="mail"' in t['expr'])
    assert val(query(proxy,'up{environment="staging",service="api"}'))==['1']
    assert not query(proxy,mail_query)
    gap_start=time.time(); time.sleep(3)
    txt(f,'api',api_samples(60,queue=0))
    await_until(lambda:val(query(proxy,ready))==['0'])
    assert val(query(proxy,'studify_queue_scrape_success{environment="staging"}'))==['1']
    assert len(query(proxy,mail_query))==3
    print('PASS: failed queue collection hides data with API still up; a restored empty queue is explicitly zero.', flush=True)
    time.sleep(2)  # Include a recovered scrape before Grafana rounds the range end.
    # Verify a real range response through Grafana's dashboard query backend,
    # including the discontinuity caused by a failed collection. No UI login
    # or existing Grafana instance is involved.
    qtarget=next(t.copy() for p in boards['studify-background']['panels'] for t in p['targets']
                 if 'studify_queue_entries' in t['expr'] and 'queue="mail"' in t['expr'])
    qtarget.update(expr=mail_query,refId='A',intervalMs=1000,interval='1s',maxDataPoints=1000,range=True,instant=False)
    payload=json.dumps({'queries':[qtarget],'from':str(int((before_failure-2)*1000)),'to':str(int(time.time()*1000))})
    response=json.loads(cli('docker','exec',gcid,'curl','-fsS','--max-time','8','-u',creds,
                            '-H','Content-Type: application/json','-X','POST','-d',payload,gf+'/api/ds/query'))
    frames=response['results']['A']['frames']
    hits=[]
    for frame in frames:
        fields=frame['schema']['fields']; values=frame['data']['values']
        for pos,field in enumerate(fields):
            if field.get('labels',{}).get('state')=='ready':
                ti=next(i for i,fld in enumerate(fields) if fld['type']=='time')
                hits.extend(zip(values[ti],values[pos]))
    assert any(v==4 for _,v in hits) and any(v==0 for _,v in hits),hits
    assert not any(v is not None for t,v in hits if gap_start*1000 < t < (gap_start+2.5)*1000),hits
    print('PASS: Grafana dashboard query returns pre-failure 4, a gap during failure, and recovered 0.', flush=True)
    (f/'api.txt').rename(f/'api.off')
    await_until(lambda:val(query(proxy,'up{environment="staging",service="api"}'))==['0'])
    assert not query(proxy,traffic)
    print('PASS: lost API scrape gives a gap, not quiet API traffic.', flush=True)

if __name__=='__main__':
    try:
        with tempfile.TemporaryDirectory(prefix='studify-grafana-check-') as tmp: run(Path(tmp))
    finally:
        for cid in reversed(owned):
            if cli('docker','inspect','--format','{{index .Config.Labels "studify.dashboard-test"}}',cid,quiet=True)==network:
                cli('docker','rm','-fv',cid)
        if cli('docker','network','inspect','--format','{{index .Labels "studify.dashboard-test"}}',network,quiet=True)==network:
            cli('docker','network','rm',network)
