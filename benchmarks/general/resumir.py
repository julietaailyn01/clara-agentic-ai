import json,math,statistics,sys
from collections import defaultdict,Counter
from pathlib import Path
groups=defaultdict(list)
for name in sys.argv[1:]:
    for line in Path(name).read_text(encoding='utf8').splitlines():
        r=json.loads(line);groups[(r['model'],r.get('phase','suite'),r.get('ctx'),r.get('think'))].append(r)
def med(xs):return round(statistics.median(xs),3) if xs else None
def p95(xs):return round(sorted(xs)[math.ceil(.95*len(xs))-1],3) if xs else None
def peak(xs):return round(max(xs),3) if xs else None
def energy(r):
    s=r.get('samples',[])
    points=[(x['t'],sum(g[2] for g in x['gpu'])) for x in s if all(g[2] is not None for g in x['gpu'])]
    return sum((b-a)*(x+y)/2 for (a,x),(b,y) in zip(points,points[1:])) if len(points)>=2 else None
for (m,phase,ctx,think),rows in groups.items():
    observed=[r for r in rows if 'elapsed' in r]
    samples=[s for r in observed for s in r.get('samples',[])]
    objective=[r for r in rows if r.get('ok') is not None]
    cats=defaultdict(lambda:[0,0])
    for r in objective:
        cats[r['group']][0]+=int(r['ok']);cats[r['group']][1]+=1
    print(json.dumps(dict(model=m,phase=phase,ctx=ctx,think=think,n=len(rows),objective=[sum(x['ok'] for x in objective),len(objective)],
     holdout=[sum(x['ok'] for x in objective if x['split']=='reserva'),sum(x['split']=='reserva' for x in objective)],groups=cats,
     median=med([r['elapsed'] for r in observed]),p95=p95([r['elapsed'] for r in observed]),first=med([r['first'] for r in observed if r.get('first') is not None]),
     visible=med([r['visible'] for r in observed if r.get('visible') is not None]),load=med([r['load_duration']/1e9 for r in observed if r.get('load_duration') is not None]),
     prompt=med([r['prompt_eval_duration']/1e9 for r in observed if r.get('prompt_eval_duration') is not None]),
     gen=med([r['eval_duration']/1e9 for r in observed if r.get('eval_duration') is not None]),
     tps=med([r['eval_count']*1e9/r['eval_duration'] for r in observed if r.get('eval_duration')]),
     vram=[peak([s['gpu'][i][0] for s in samples if len(s['gpu'])>i and s['gpu'][i][0] is not None]) for i in range(2)],
     temp=[peak([s['gpu'][i][1] for s in samples if len(s['gpu'])>i and s['gpu'][i][1] is not None]) for i in range(2)],
     ram_gib=peak([s['ram']/2**30 for s in samples]),cpu=peak([s['cpu'] for s in samples]),
     sampled_j=med([e for r in observed if (e:=energy(r)) is not None]),end=Counter(r.get('done_reason') for r in observed)
    ),ensure_ascii=False))
