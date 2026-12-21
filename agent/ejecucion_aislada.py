"""Ejecución de un repositorio ficticio en Docker, bloqueada sin un aislamiento verificado."""
import argparse
import json
from pathlib import PurePosixPath
import re
import subprocess
import tempfile
from uuid import uuid4

from verificar_sandbox import check_host, docker, verify

IMAGE = re.compile(r"[a-z0-9][a-z0-9./:_-]*@sha256:[0-9a-f]{64}")
BOOTSTRAP = r"""
import { networkInterfaces } from 'node:os'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { spawnSync } from 'node:child_process'

const envelope=JSON.parse(readFileSync(0,'utf8'))
if(Object.values(networkInterfaces()).flat().some(info=>info&&!info.internal))throw Error('red expuesta')
if(process.env.CLARA_ISOLATION_PROBE||existsSync('/host')||existsSync('/var/run/docker.sock')||process.getuid()===0)
 throw Error('acceso fuera de alcance')
try{writeFileSync('/clara-root-probe','x');throw Error('raíz escribible')}
catch(error){if(error.code!=='EROFS'&&error.code!=='EACCES')throw error}
for(const [name,text] of Object.entries(envelope.files)){
 const path='/workspace/'+name
 mkdirSync(dirname(path),{recursive:true})
 writeFileSync(path,text,{flag:'wx'})
}
for(const name of Object.keys(envelope.files).filter(name=>name.endsWith('.mjs'))){
 const syntax=spawnSync('node',['--check','/workspace/'+name],{timeout:3500,maxBuffer:16000,encoding:'utf8'})
 if(syntax.status!==0){
  console.log(JSON.stringify({status:syntax.status,phase:'syntax',output:(syntax.stderr??'').slice(0,12000)}))
  process.exit(1)
 }
}
const result=spawnSync('node',['--test','fixture.test.mjs'],{
 cwd:'/workspace',env:{PATH:process.env.PATH},timeout:12000,maxBuffer:48000,encoding:'utf8'})
console.log(JSON.stringify({status:result.status,output:(result.stdout??'').slice(0,24000)}))
process.exitCode=result.status===0?0:1
"""


def validate(files):
    if not isinstance(files,dict) or not 0<len(files)<=60 or "fixture.test.mjs" not in files:
        raise ValueError("Conjunto de prueba inválido.")
    total=0
    for name,data in files.items():
        path=PurePosixPath(name)
        if not re.fullmatch(r"[A-Za-z0-9_./-]{1,140}",name) or path.is_absolute() or (
            any(not part or part in (".","..") or part.startswith(".") for part in name.split("/"))
        ):
            raise ValueError("Ruta fuera del repositorio de ensayo.")
        if not isinstance(data,str):
            raise ValueError("Los archivos de ensayo deben ser texto.")
        total+=len(data.encode("utf-8"))
    if total>512000:
        raise ValueError("El repositorio supera el presupuesto de la prueba.")


def run_fixture(image, files, *, verified=None):
    if not IMAGE.fullmatch(image):
        raise ValueError("Se requiere una imagen local fijada por digest verificado.")
    validate(files)
    probe=verified if verified is not None else verify(image)
    if probe["image"]!=image:
        raise ValueError("La imagen difiere de la sonda del lote.")
    name="clara-p02-"+uuid4().hex
    container=docker("create","--name",name,"--pull=never","--network=none","--read-only",
        "--cap-drop=ALL","--security-opt=no-new-privileges","--pids-limit=48","--memory=384m",
        "--memory-swap=384m","--cpus=1","--user=65534:65534","--ipc=none",
        "--tmpfs=/workspace:rw,nosuid,nodev,noexec,size=24m,mode=1777","--entrypoint=node","-i",
        image,"--input-type=module","-e",BOOTSTRAP)
    if not re.fullmatch(r"[a-f0-9]{64}",container):
        raise RuntimeError("No se verificó la identidad del contenedor de ensayo.")
    try:
        info=json.loads(docker("inspect","--format","{{json .}}",container))
        if info.get("Image")!=probe["imageId"] or info.get("Config",{}).get("User")!="65534:65534":
            raise RuntimeError("El contenedor de la prueba no coincide con la sonda.")
        check_host(info["HostConfig"],info)
        with tempfile.TemporaryFile() as output:
            try:
                proc=subprocess.run(["docker","start","--attach","--interactive",container],
                    input=json.dumps({"files":files}).encode(),stdout=output,stderr=output,timeout=35)
            except subprocess.TimeoutExpired:
                return 124,"Tiempo de ejecución agotado."
            output.seek(0)
            return proc.returncode,output.read(49000).decode("utf-8",errors="replace")
    finally:
        try:
            docker("container","rm","-f",container,timeout=8)
        except (OSError,RuntimeError,subprocess.SubprocessError) as error:
            raise RuntimeError("No se confirmó la limpieza del contenedor de ensayo "+container+". Se detuvo el lote.") from error


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image")
    args=parser.parse_args()
    result,output=run_fixture(args.image,{"fixture.test.mjs":
        'import assert from "node:assert/strict"; import test from "node:test"; test("suma",()=>assert.equal(2+3,5));'})
    print(output)
    raise SystemExit(result)
