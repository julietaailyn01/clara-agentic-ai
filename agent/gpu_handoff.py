"""Local GPU handoff for the Windows consumers. Fail closed on telemetry errors."""
import argparse
import json
import os
import socket
import subprocess
import time
from urllib import request,error
from urllib.parse import urlsplit

import psutil
from threading import Event, Thread

def local_json(url, payload=None, token=None, timeout=3):
    target=urlsplit(url)
    if target.scheme!="http" or target.hostname!="127.0.0.1" or target.username or target.password:
        raise ValueError("Se requiere una API en loopback")
    headers={"Content-Type":"application/json"}
    if token:headers["Authorization"]="Bearer "+token
    with request.build_opener(request.ProxyHandler({})).open(request.Request(
        url,data=json.dumps(payload).encode() if payload is not None else None,headers=headers),timeout=timeout) as response:
        return json.load(response)

def inventory(ollama):
    rows=local_json(ollama+"/api/ps")["models"]
    names=[r["name"] for r in rows]
    if any(not isinstance(n,str) or not n for n in names):raise ValueError("Inventario invÃ¡lido")
    return set(names)

def sample(ollama):
    raw=subprocess.check_output(["nvidia-smi","--query-gpu=uuid,name,memory.free,temperature.gpu",
        "--format=csv,noheader,nounits"],text=True,timeout=4,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
    gpus=[]
    for line in raw.splitlines():
        ident,name,free,temp=map(str.strip,line.split(","))
        gpus.append(dict(id=ident,name=name,freeMiB=int(free),temperature=int(temp)))
    if not gpus: raise ValueError("Sin GPU verificable")
    try:
        try:
            with socket.create_connection(("127.0.0.1",8765),timeout=.35):pass
        except (ConnectionRefusedError,TimeoutError):
            # A timed-out TCP probe alone is not evidence that Studio is idle.
            if any(x.laddr.port==8765 and x.status=="LISTEN" for x in psutil.net_connections(kind="tcp")):raise
            jobs=[]
        else:
            jobs=local_json("http://127.0.0.1:8765/api/jobs",timeout=2)
    except error.URLError as exc:
        if getattr(exc.reason,"winerror",None)!=10061:raise
        jobs=[]
    idle={"completado","cancelado","fallido","completed","cancelled","failed","terminado","error"}
    active=any(str(row["status"]).lower() not in idle for row in jobs)
    return dict(at=int(time.time()*1000),gpus=gpus,ramFreeMiB=psutil.virtual_memory().available//1048576,
                cpuPercent=psutil.cpu_percent(),models=sorted(inventory(ollama)),studioActive=active,inferenceActive=False)

def acquire(api,token,ollama,lane,consumer):
    telemetry=sample(ollama)
    if telemetry["models"]:return None
    row=local_json(api+"/api/agent/resources/acquire",dict(lane=lane,consumer=consumer,telemetry=telemetry,
             recover=False,requirements=dict(ramMiB=2048,gpus=[])),token)
    lease=row.get("reservation")
    return {**lease,"baseline":telemetry} if lease else None

def renew(api,token,lease):
    return local_json(api+"/api/agent/resources/update",dict(op="renew",lease=lease["lease"]),token).get("ok")

def release(api,token,ollama,lease):
    now=sample(ollama)
    if now["studioActive"]:return False
    before=set(lease["baseline"]["models"])
    owned=set(lease.get("owned",[]))
    # An unexpected runner is not ours. Quarantine instead of unloading it.
    if set(now["models"])-before-owned:return False
    unloaded=set(now["models"])&owned
    for model in sorted(unloaded):
        local_json(ollama+"/api/generate",dict(model=model,keep_alive=0),timeout=8)
    for _ in range(8):
        now=sample(ollama)
        free={g["id"]:g["freeMiB"] for g in now["gpus"]}
        recovered=all(free.get(g["id"],-9999)>=g["freeMiB"]-384 for g in lease["baseline"]["gpus"])
        if not now["models"] and not now["studioActive"] and recovered:
            return local_json(api+"/api/agent/resources/update",dict(op="release",lease=lease["lease"],telemetry=now),token).get("ok")
        time.sleep(.4)
    return False

class Pulse:
    def __init__(self,api,token,lease):
        self.done=Event()
        self.lost=Event()
        def keep():
            while not self.done.wait(15):
                try:
                    if not renew(api,token,lease):break
                except (OSError,ValueError,KeyError):break
            if not self.done.is_set():self.lost.set()
        self.thread=Thread(target=keep,daemon=True)
    def __enter__(self):
        self.thread.start()
        return self
    def __exit__(self,*_):
        self.done.set()
        self.thread.join()

def main():
    p=argparse.ArgumentParser()
    p.add_argument("op",choices=["acquire","renew","release"])
    p.add_argument("--lane",default="multimedia")
    p.add_argument("--consumer",default="visual")
    args=p.parse_args()
    api=os.environ.get("CLARA_API_URL","http://127.0.0.1:8787").rstrip("/")
    ollama=(os.environ.get("CLARA_CHAT_OLLAMA_URL") or os.environ.get("OLLAMA_URL") or "http://127.0.0.1:11434").rstrip("/")
    token=os.environ.get("CLARA_AGENT_TOKEN","agente-local")
    if args.op=="acquire": result=acquire(api,token,ollama,args.lane,args.consumer)
    else:
        lease=json.load(__import__("sys").stdin)
        result=renew(api,token,lease) if args.op=="renew" else release(api,token,ollama,lease)
    print(json.dumps(result))

if __name__=="__main__":
    try:main()
    except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError):
        print("null")
