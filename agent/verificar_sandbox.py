"""Preflight Docker de solo ensayo. Ejecuta únicamente sondas fijas incluidas."""
import argparse
import json
import re
import subprocess
from uuid import uuid4

OFFICIAL_NODE = re.compile(r"(?:(?:docker\.io/)?library/)?node(?::[a-z0-9][a-z0-9._-]*)?@sha256:[0-9a-f]{64}")
LIMITS = {"memory": 384*1024**2, "pids": 48, "cpus": 1_000_000_000}
PROBE = r"""
const fs=require('node:fs'), os=require('node:os')
const read=(...paths)=>paths.find(path=>fs.existsSync(path))
const value=(...paths)=>{const path=read(...paths);return path?fs.readFileSync(path,'utf8').trim():null}
const memory=value('/sys/fs/cgroup/memory.max','/sys/fs/cgroup/memory/memory.limit_in_bytes')
const pids=value('/sys/fs/cgroup/pids.max','/sys/fs/cgroup/pids/pids.max')
const cpu=value('/sys/fs/cgroup/cpu.max')
const quota=value('/sys/fs/cgroup/cpu/cpu.cfs_quota_us','/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_quota_us')
const period=value('/sys/fs/cgroup/cpu/cpu.cfs_period_us','/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_period_us')
const cpuLimit=cpu?cpu.split(/\s+/).map(Number):[Number(quota),Number(period)]
const status=fs.readFileSync('/proc/self/status','utf8')
const readOnly=path=>{
 try{fs.writeFileSync(path,'p',{flag:'wx'});return false}
 catch(error){return ['EROFS','EACCES','EPERM'].includes(error.code)}
}
const probe={
 nonroot:process.getuid()===65534,
 sensitiveEnv:!Object.keys(process.env).some(key=>/token|secret|password|credential|clara|docker_host/i.test(key)),
 loopbackOnly:!Object.values(os.networkInterfaces()).flat().some(row=>!row.internal),
 noHostSockets:!['/var/run/docker.sock','/run/docker.sock','/mnt/c','/run/desktop/mnt/host','/host'].some(path=>fs.existsSync(path)),
 rootReadonly:readOnly('/probe.txt'),
 workWritable:(fs.writeFileSync('/workspace/probe.txt','ok',{flag:'wx'}),fs.readFileSync('/workspace/probe.txt','utf8')==='ok'),
 noNewPrivileges:/^NoNewPrivs:\s+1$/m.test(status),
 noEffectiveCaps:/^CapEff:\s+0+$/m.test(status),
 memory:Number(memory)===402653184,
 pidLimit:Number(pids)===48,
 cpuLimit:cpuLimit[0]>0&&cpuLimit[0]===cpuLimit[1]
}
console.log(JSON.stringify(probe))
if(!Object.values(probe).every(Boolean))process.exitCode=1
"""


def docker(*args, timeout=12):
    result=subprocess.run(["docker",*args],capture_output=True,text=True,encoding="utf-8",errors="replace",timeout=timeout)
    if result.returncode:
        raise RuntimeError(f"Docker no completó {args[0]} ({result.returncode}).")
    return result.stdout.strip()


def check_host(config, info):
    if info.get("Mounts") or config.get("Binds") or config.get("Mounts") or config.get("VolumesFrom"):
        if any(m.get("Type")!="tmpfs" or m.get("Destination")!="/workspace" for m in info.get("Mounts",[])) or any(
            config.get(k) for k in ("Binds","Mounts","VolumesFrom")):
            raise ValueError("Montajes inesperados.")
    expected={"NetworkMode":"none","ReadonlyRootfs":True,"Privileged":False,"Memory":LIMITS["memory"],
              "MemorySwap":LIMITS["memory"],"PidsLimit":LIMITS["pids"],"NanoCpus":LIMITS["cpus"]}
    if any(config.get(k)!=v for k,v in expected.items()):
        raise ValueError("Docker no aplicó los límites solicitados.")
    if config.get("PidMode") not in ("",None,"private") or config.get("IpcMode") not in ("none","private"):
        raise ValueError("Espacios de procesos o IPC no privados.")
    if config.get("CapAdd") or "ALL" not in (config.get("CapDrop") or []):
        raise ValueError("Capacidades inesperadas.")
    if not any(opt.replace("=true","").replace(":true","")=="no-new-privileges" for opt in config.get("SecurityOpt") or []):
        raise ValueError("No se confirmó la prohibición de nuevos privilegios.")
    if set(config.get("Tmpfs") or {})!={"/workspace"} or not {"noexec","nodev","nosuid"}.issubset(
        set(config["Tmpfs"]["/workspace"].split(","))):
        raise ValueError("Espacio temporal no verificado.")


def verify(image):
    if not OFFICIAL_NODE.fullmatch(image):
        raise ValueError("Indicá una imagen oficial Node fijada por digest y ya presente localmente.")
    endpoint=json.loads(docker("context","inspect","--format","{{json .Endpoints.docker.Host}}"))
    if not isinstance(endpoint,str) or not endpoint.lower().startswith("npipe:////./pipe/"):
        raise ValueError("Se requiere el motor Docker local de Windows.")
    if docker("info","--format","{{.OSType}}")!="linux":
        raise ValueError("Se requiere un motor de contenedores Linux.")
    image_id=docker("image","inspect",image,"--format","{{.Id}}")
    if not re.fullmatch(r"sha256:[0-9a-f]{64}",image_id):
        raise ValueError("No se comprobó la identidad local de la imagen.")
    base=["--pull=never","--network=none","--read-only","--cap-drop=ALL",
          "--security-opt=no-new-privileges","--pids-limit=48","--memory=384m","--memory-swap=384m",
          "--cpus=1","--user=65534:65534","--ipc=none",
          "--tmpfs=/workspace:rw,nosuid,nodev,noexec,size=24m,mode=1777","--entrypoint=node"]

    def run(source, timeout):
        name="clara-p02-probe-"+uuid4().hex
        container=docker("create","--name",name,*base,image,"-e",source)
        if not re.fullmatch(r"[0-9a-f]{64}",container):
            raise ValueError("Identidad de contenedor no verificable.")
        try:
            info=json.loads(docker("inspect","--format","{{json .}}",container))
            if info.get("Image")!=image_id or info.get("Config",{}).get("User")!="65534:65534":
                raise ValueError("Imagen o usuario distintos a los autorizados.")
            check_host(info["HostConfig"],info)
            try:
                return docker("start","--attach",container,timeout=timeout),False
            except subprocess.TimeoutExpired:
                return "",True
        finally:
            docker("container","rm","-f",container)
            ids=docker("container","ls","-a","--no-trunc","--filter","id="+container,"--format","{{.ID}}")
            if ids:
                raise RuntimeError("Quedó un contenedor de ensayo pendiente de recuperación.")

    output,timed_out=run(PROBE,12)
    if timed_out:
        raise RuntimeError("La sonda de aislamiento superó su presupuesto.")
    policy=json.loads(output)
    if set(policy)!={"nonroot","sensitiveEnv","loopbackOnly","noHostSockets","rootReadonly","workWritable",
                     "noNewPrivileges","noEffectiveCaps","memory","pidLimit","cpuLimit"} or not all(x is True for x in policy.values()):
        raise ValueError("Una comprobación de aislamiento falló.")
    _,expired=run("setInterval(()=>{},1000)",4)
    if not expired:
        raise RuntimeError("No se pudo comprobar la interrupción de una tarea larga.")
    return {"image":image,"imageId":image_id,"controls":policy,"timeoutAndRemoval":expired}


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image")
    args=parser.parse_args()
    try:
        print(json.dumps(verify(args.image),ensure_ascii=True,indent=2))
    except (OSError,ValueError,RuntimeError,subprocess.TimeoutExpired) as error:
        raise SystemExit(str(error))
