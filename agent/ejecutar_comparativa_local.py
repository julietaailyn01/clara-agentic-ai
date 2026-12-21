"""Comparación local reproducible con aislamiento Docker verificado."""
import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time

IMAGE="node@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a"
CANDIDATE="qwen2.5-coder:7b"
BASELINES=("qwen3:14b","qwen3.5:9b","gemma4:e4b-it-q4_K_M")
MANIFEST="dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364"


def inventory_files(source, models):
    manifests,blobs={},{}
    for model in models:
        name,tag=model.split(":")
        relative=Path("manifests/registry.ollama.ai/library")/name/tag
        path=source/relative
        if not path.is_file() or path.resolve()!=path or path.stat().st_size>16384:
            raise ValueError(f"No se encontró el manifiesto local de {model}.")
        raw=path.read_bytes()
        manifests[relative]=raw
        if model==CANDIDATE and hashlib.sha256(raw).hexdigest()!=MANIFEST:
            raise ValueError("El manifiesto del candidato no coincide con el descargado y verificado.")
        manifest=json.loads(raw)
        for item in [manifest["config"],*manifest["layers"]]:
            digest=item["digest"]
            size=item["size"]
            if not isinstance(digest,str) or not re.fullmatch(r"sha256:[a-f0-9]{64}",digest) or type(size) is not int or size<=0:
                raise ValueError("Manifiesto Ollama inválido.")
            relative_blob=Path("blobs")/digest.replace(":","-")
            candidate=source/relative_blob
            if not candidate.is_file() or candidate.resolve()!=candidate or candidate.stat().st_size!=size:
                raise ValueError(f"El caché local de {model} está incompleto.")
            previous=blobs.get(relative_blob)
            if previous and previous[2]!=size:
                raise ValueError("Los manifiestos discrepan sobre un blob compartido.")
            blobs[relative_blob]=(candidate,digest[7:],size)
    return manifests,blobs


def stage_cache(dest, manifests, blobs, progress=lambda **_:None):
    dest.mkdir()
    for ordinal,(relative,(source,expected,size)) in enumerate(blobs.items(),1):
        progress(blob=ordinal,total=len(blobs),bytes=0,size=size)
        target=dest/relative
        target.parent.mkdir(parents=True,exist_ok=True)
        checksum=hashlib.sha256()
        copied=0
        checkpoint=256*1024**2
        with source.open("rb") as src,target.open("xb") as dst:
            while block:=src.read(4*1024**2):
                copied+=len(block)
                if copied>size:
                    raise ValueError("Un archivo del caché excedió su tamaño verificado.")
                checksum.update(block)
                dst.write(block)
                if copied>=checkpoint:
                    progress(blob=ordinal,total=len(blobs),bytes=copied,size=size)
                    checkpoint=copied+256*1024**2
        if copied!=size or checksum.hexdigest()!=expected:
            raise ValueError("Un archivo del caché no coincide con su manifiesto.")
        progress(blob=ordinal,total=len(blobs),bytes=copied,size=size)
    for relative,raw in manifests.items():
        target=dest/relative
        target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(raw)


@contextmanager
def serve(cache, port, local_json):
    with socket.socket() as reservation:
        reservation.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
        reservation.bind(("127.0.0.1",port))
    env={key:value for key,value in os.environ.items() if not key.upper().startswith("OLLAMA_")}
    env.update(OLLAMA_HOST=f"127.0.0.1:{port}",OLLAMA_MODELS=str(cache),OLLAMA_NOPRUNE="1",OLLAMA_NO_CLOUD="1",
               OLLAMA_NUM_PARALLEL="1",OLLAMA_MAX_LOADED_MODELS="1",OLLAMA_KEEP_ALIVE="0")
    with tempfile.TemporaryFile() as log:
        proc=subprocess.Popen(["ollama","serve"],env=env,stdout=log,stderr=log,
                              creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        try:
            deadline=time.monotonic()+15
            while time.monotonic()<deadline and proc.poll() is None:
                try:
                    rows=local_json(f"http://127.0.0.1:{port}/api/tags",timeout=.8)["models"]
                    break
                except (OSError,ValueError):
                    time.sleep(.3)
            else:
                raise RuntimeError("No inició Ollama de ensayo.")
            yield {row["name"] for row in rows}
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(6)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(6)


def evaluate_case(evaluate, image, model, port, case, verified):
    try:
        return evaluate(image,model,port,case,verified=verified)
    except (TimeoutError,subprocess.TimeoutExpired):
        return {"model":model,"case":case,"attempts":[],"state":"timeout"}


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--workspace",type=Path,default=Path(__file__).resolve().parents[2])
    cli.add_argument("--image",default=IMAGE)
    cli.add_argument("--installed-source",type=Path,default=Path.home()/".ollama/models")
    cli.add_argument("--installed-model",action="append",choices=BASELINES)
    args=cli.parse_args()
    workspace=args.workspace.resolve(strict=True)
    checkout=(workspace/"work/clara-fase01b").resolve(strict=True)
    if (checkout/".env").exists():
        raise ValueError("El checkout de ensayo debe estar separado de la instalación y sus credenciales.")
    sys.path.insert(0,str(checkout/"agent"))
    from evaluar_codigo_aislado import CASES,evaluate
    from gpu_handoff import inventory,local_json,sample
    from verificar_sandbox import verify

    reports=workspace/"outputs/Pedido02"
    reports.mkdir(parents=True,exist_ok=True)
    timestamp=datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f")
    output=reports/f"comparativa-local-{timestamp}.jsonl"
    candidates=(workspace/"work/modelos-p02/ollama").resolve(strict=True)
    installed=args.installed_source.resolve(strict=True)
    baselines=tuple(dict.fromkeys(args.installed_model or BASELINES[:2]))
    print(f"Informe: {output}",flush=True)
    with output.open("x",encoding="utf8") as stream:
        def record(kind,**details):
            stream.write(json.dumps({"type":kind,**details},ensure_ascii=False)+"\n")
            stream.flush()
        stage="docker"
        try:
            verified=verify(args.image)
            record("sandbox",**verified)
            models=(CANDIDATE,*baselines)
            scores={model:{"cases":0,"firstPass":0,"repaired":0,"unpassed":0} for model in models}
            scratch=workspace/"work"
            count=0
            for model in models:
                stage="model-cache"
                record("model-preparing",model=model)
                manifests,blobs=inventory_files(candidates if model==CANDIDATE else installed,(model,))
                size=sum(item[2] for item in blobs.values())
                if shutil.disk_usage(scratch).free<size+2*1024**3:
                    raise RuntimeError("No hay espacio suficiente para la copia aislada del modelo.")
                print(f"Preparando {model} · {size/1024**3:.1f} GiB",flush=True)
                with tempfile.TemporaryDirectory(prefix="clara-coder-",dir=scratch) as folder:
                    isolated=Path(folder)/"models"
                    def progress(**details):
                        record("cache-progress",model=model,**details)
                    stage_cache(isolated,manifests,blobs,progress)
                    stage="ollama"
                    record("ollama-starting",model=model)
                    with serve(isolated,11437,local_json) as available:
                        if model not in available:
                            raise RuntimeError(f"Ollama no expuso {model} en la copia aislada.")
                        record("models",available=[model])
                        stage="evaluation"
                        for case in CASES:
                            source="http://127.0.0.1:11434"
                            if inventory(source) or sample(source)["studioActive"]:
                                raise RuntimeError("Hay trabajo habitual activo. Se preservó el informe parcial.")
                            print(f"{model} / {case}",flush=True)
                            record("case-started",model=model,case=case)
                            result=evaluate_case(evaluate,args.image,model,11437,case,verified)
                            record("case",**result)
                            stats=scores[model]
                            stats["cases"]+=1
                            passed=next((row["attempt"] for row in result["attempts"] if row.get("testExit")==0),None)
                            stats["firstPass" if passed==1 else "repaired" if passed else "unpassed"]+=1
                            count+=1
            record("complete",cases=count,scores=scores)
        except KeyboardInterrupt:
            record("stopped",stage=stage,reason="Interrumpido desde la consola.")
            raise SystemExit(130) from None
        except (OSError,ValueError,RuntimeError,subprocess.SubprocessError) as error:
            record("stopped",stage=stage,reason=str(error))
            raise SystemExit(f"{stage}: {error}") from None


if __name__=="__main__":
    main()
