"""Render local mediante la API privada de Optional Local Studio."""
import json
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
from urllib import request
from urllib.error import HTTPError
import uuid
from video_brief import make_scenes, write_captions

STUDIO = "http://127.0.0.1:8765"
LIMIT = 49 * 1024 * 1024
ROOT = Path(__file__).resolve().parent.parent
_studio_process=None


class StudioError(Exception):
    pass


def studio(path, body=None, timeout=8, request_key=None):
    data=json.dumps(body).encode() if body is not None else None
    query=request.Request(STUDIO+path,data=data,headers={"Content-Type":"application/json"})
    if request_key:
        query.add_header("Idempotency-Key", request_key)
    with request.urlopen(query,timeout=timeout) as response:
        return json.load(response)


def root():
    path=Path(os.getenv("CLARA_STUDIO_ROOT",""))
    if not path.is_absolute() or not (path/"aplicacion"/"studio.py").is_file():
        raise StudioError("ConfigurÃ¡ CLARA_STUDIO_ROOT con la carpeta autorizada de Optional Local Studio.")
    return path.resolve()


def start_studio():
    global _studio_process
    if _studio_process is not None and _studio_process.poll() is None:
        return
    project=root()
    python=project/"entornos"/"wangp"/"Scripts"/"python.exe"
    if not python.is_file():
        raise StudioError("Falta el entorno WanGP de Studio en entornos/wangp.")
    env={key:value for key,value in os.environ.items() if not key.upper().startswith("CLARA_")}
    _studio_process=subprocess.Popen([str(python),str(project/"aplicacion"/"studio.py")],cwd=project,
                                     env=env,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,
                                     stderr=subprocess.DEVNULL,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))


def studio_booting():
    if _studio_process is None or _studio_process.poll() is not None:
        return False
    try:
        studio("/api/health",timeout=2)
        return False
    except OSError:return True

def gpu_for_render():
    cards=studio("/api/system/resources")["gpu"]
    ready=[card for card in cards if not card["pausada_por_temperatura"]
           and int(card["temperatura_c"])<63 and int(card["vram_libre_mib"])>=4500]
    return max(ready,key=lambda card:int(card["vram_libre_mib"]))["uuid"] if ready else None


def owned_gpu_hot(gpu):
    return any(card["uuid"]==gpu and int(card["temperatura_c"])>=70
               for card in studio("/api/system/resources")["gpu"])


def upload_reference(file_id):
    token=os.getenv("CLARA_TELEGRAM_TOKEN","")
    if not token or not re.fullmatch(r"[A-Za-z0-9_-]{12,250}",file_id):
        raise StudioError("La foto de referencia no estÃ¡ disponible con la configuraciÃ³n actual.")
    api="https://api.telegram.org/"
    query=request.Request(api+"bot"+token+"/getFile",data=json.dumps({"file_id":file_id}).encode(),
                          headers={"Content-Type":"application/json"})
    try:
        with request.urlopen(query,timeout=12) as response:
            details=json.load(response)
        file=details.get("result",{}).get("file_path","")
        if not re.fullmatch(r"photos/[A-Za-z0-9_.-]+",file):
            raise StudioError("Telegram no confirmÃ³ una foto de referencia vÃ¡lida.")
        with request.urlopen(api+"file/bot"+token+"/"+file,timeout=15) as response:
            data=response.read(12*1024*1024+1)
        if not data or len(data)>12*1024*1024:
            raise StudioError("La foto excede 12 MiB o estÃ¡ vacÃ­a.")
        marker=uuid.uuid4().hex
        form=(f'--{marker}\r\nContent-Disposition: form-data; name="file"; filename="reference.jpg"\r\n'
              'Content-Type: image/jpeg\r\n\r\n').encode()+data+f'\r\n--{marker}--\r\n'.encode()
        query=request.Request(STUDIO+"/api/references",data=form,headers={"Content-Type":"multipart/form-data; boundary="+marker})
        with request.urlopen(query,timeout=15) as response:
            result=json.load(response)
    except (OSError,ValueError):
        raise StudioError("No pude preparar la foto de referencia. ReenviÃ¡la con /referencia.") from None
    if not re.fullmatch(r"[a-f0-9]{32}",result.get("id","")):
        raise StudioError("Studio no confirmÃ³ la referencia.")
    return result["id"]


def render_payload(config, gpu, reference_id=None):
    seconds=config["seconds"]
    if not isinstance(seconds,int) or seconds not in range(5,61,5):
        raise StudioError("La duraciÃ³n del reel no es vÃ¡lida.")
    rows=make_scenes(config)
    scenes=[{"prompt":row["prompt"],"narration":row["narration"] if config.get("audio",True) else ""} for row in rows]
    return dict(scenes=scenes,format="vertical",mode="accion",scene_seconds=5,quality="alta",
                export="720p",voice="daniela" if config.get("audio",True) else "silencio",
                subtitles=False,max_retries=0,gpu=gpu,reference_id=reference_id)


def render_for_telegram(path, folder, tools, config, compact=False):
    write_captions(folder/"clara-captions.ass",make_scenes(config))
    output=folder/("telegram.mp4" if compact else "subtitulado.mp4")
    filter_chain="ass=clara-captions.ass"+(",scale=540:960" if compact else "")
    subprocess.run([str(tools/"ffmpeg.exe"),"-y","-nostdin","-v","error","-i",str(path),
                    "-map","0:v:0","-map","0:a:0?","-vf",filter_chain,"-c:v","libx264",
                    "-preset","fast","-crf","21" if not compact else "26","-c:a","aac","-b:a","128k",
                    "-movflags","+faststart",str(output)],cwd=folder,capture_output=True,check=True,timeout=90)
    verify(output,tools,config["seconds"],config.get("audio",True))
    return output

def verify(path, tools, seconds, require_audio):
    report=subprocess.run([str(tools/"ffprobe.exe"),"-v","error","-show_streams","-show_format","-of","json",str(path)],
                          capture_output=True,check=True,timeout=20)
    data=json.loads(report.stdout)
    video=next((stream for stream in data["streams"] if stream["codec_type"]=="video"),{})
    width,height=video.get("width",0),video.get("height",0)
    duration=float(data["format"]["duration"])
    audio=any(stream["codec_type"]=="audio" for stream in data["streams"])
    if (not width or not height or abs(width/height-9/16)>0.025 or abs(duration-seconds)>0.7
            or "mp4" not in data["format"].get("format_name","") or require_audio and not audio):
        raise StudioError("El archivo no coincide con la duraciÃ³n, formato vertical o audio solicitado.")
    subprocess.run([str(tools/"ffmpeg.exe"),"-nostdin","-v","error","-xerror","-i",str(path),"-map","0:v:0",
                    "-f","null","-"],capture_output=True,check=True,timeout=55)
    return {"seconds":duration,"width":width,"height":height,"audio":audio}


def download(studio_id, destination, image=False):
    if destination.is_file():
        return
    temporary=destination.with_suffix(".part")
    with request.urlopen(STUDIO+("/api/images/" if image else "/api/videos/")+studio_id,timeout=25) as stream, temporary.open("wb") as local:
        shutil.copyfileobj(stream,local)
    temporary.replace(destination)


def upload(filepath, chat, caption, cover):
    user=os.getenv("CLARA_TELEGRAM_USER","")
    allowed=os.getenv("CLARA_TELEGRAM_CHAT","")
    token=os.getenv("CLARA_TELEGRAM_TOKEN","")
    if not re.fullmatch(r"\d+",user) or not re.fullmatch(r"\d+",allowed) or str(chat)!=allowed or not token:
        raise StudioError("El MP4 estÃ¡ guardado. ConfigurÃ¡ el chat privado autorizado y el token para poder enviarlo.")
    boundary=uuid.uuid4().hex
    boundary_header=f"--{boundary}\r\n"
    header=(boundary_header+'Content-Disposition: form-data; name="chat_id"\r\n\r\n'+allowed+'\r\n'+
            boundary_header+'Content-Disposition: form-data; name="supports_streaming"\r\n\r\ntrue\r\n'+
            boundary_header+'Content-Disposition: form-data; name="caption"\r\n\r\n'+caption+'\r\n'+
            boundary_header+'Content-Disposition: form-data; name="video"; filename="clara-reel.mp4"\r\n'+
            'Content-Type: video/mp4\r\n\r\n').encode()
    thumbnail=(f'\r\n--{boundary}\r\nContent-Disposition: form-data; name="thumbnail"; filename="portada.jpg"\r\n'
               'Content-Type: image/jpeg\r\n\r\n').encode()+cover.read_bytes()
    data=header+filepath.read_bytes()+thumbnail+f"\r\n--{boundary}--\r\n".encode()
    url="https://api.telegram.org/bot"+token+"/sendVideo"
    with request.urlopen(request.Request(url,data=data,headers={"Content-Type":"multipart/form-data; boundary="+boundary}),timeout=55) as response:
        receipt=json.load(response)
    item=receipt.get("result",{})
    if not receipt.get("ok") or not item.get("message_id") or str(item.get("chat",{}).get("id"))!=allowed:
        raise StudioError("Telegram no confirmÃ³ el envÃ­o del MP4.")
    return item["message_id"]


def image_receipt(path,chat,caption):
    token=os.getenv("CLARA_TELEGRAM_TOKEN","")
    user=os.getenv("CLARA_TELEGRAM_USER","")
    allowed=os.getenv("CLARA_TELEGRAM_CHAT","")
    if not re.fullmatch(r"\d+",user) or not re.fullmatch(r"\d+",allowed) or str(chat)!=allowed or not token:
        raise StudioError("La imagen estÃ¡ guardada. Falta el chat privado autorizado para enviarla.")
    if path.stat().st_size>LIMIT:
        raise StudioError("El PNG supera el lÃ­mite de envÃ­o. Revisalo en Studio.")
    boundary=uuid.uuid4().hex
    field=lambda key,value:f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'
    header=(field("chat_id",allowed)+field("caption",caption[:700])+
            f'--{boundary}\r\nContent-Disposition: form-data; name="document"; filename="clara-imagen.png"\r\n'
            'Content-Type: image/png\r\n\r\n').encode()
    data=header+path.read_bytes()+f"\r\n--{boundary}--\r\n".encode()
    query=request.Request("https://api.telegram.org/bot"+token+"/sendDocument",data=data,
                          headers={"Content-Type":"multipart/form-data; boundary="+boundary})
    with request.urlopen(query,timeout=55) as response:
        body=json.load(response)
    receipt=body.get("result",{})
    if not body.get("ok") or not receipt.get("message_id") or str(receipt.get("chat",{}).get("id"))!=allowed:
        raise StudioError("Telegram no confirmÃ³ el envÃ­o del PNG.")
    return receipt["message_id"]


def verify_image(path,tools):
    report=subprocess.run([str(tools/"ffprobe.exe"),"-v","error","-select_streams","v:0","-show_streams",
                           "-of","json",str(path)],capture_output=True,check=True,timeout=20)
    information=json.loads(report.stdout)["streams"][0]
    width,height=information["width"],information["height"]
    if information.get("codec_name")!="png" or min(width,height)<128 or max(width,height)>2048:
        raise StudioError("Studio no devolviÃ³ un PNG de dimensiones vÃ¡lidas.")
    subprocess.run([str(tools/"ffmpeg.exe"),"-nostdin","-v","error","-xerror","-i",str(path),"-frames:v","1",
                    "-f","null","-"],capture_output=True,check=True,timeout=20)
    return {"seconds":0,"width":width,"height":height,"audio":False}


def step(job, update):
    config=job["config"]
    image=job.get("kind")=="studio-image"
    phase=job.get("phase","queued")
    strict=os.getenv("CLARA_STRICT_APPROVALS")=="1"
    if strict and phase=="queued" and config.get("referenceFile") and not config.get("studioReference"):
        return {"phase":"review","error":"La referencia remota requiere el broker de aprobaciones."}
    product=config.get("engine")=="product-composition"
    asmr=config.get("engine")=="asmr"
    if phase in ("submitting","uploading"):
        return {"phase":"review","error":"La operaciÃ³n anterior quedÃ³ sin comprobante. RevisÃ¡ Studio o Telegram antes de repetirla."}
    if phase=="queued":
        root()
        try:
            studio("/api/health")
        except OSError:
            start_studio()
            return {"phase":"queued","waiting":"Iniciando Optional Local Studio en Windows.","retry":12}
        try:
            active=studio("/api/jobs")
            gpu=None if product else gpu_for_render()
        except OSError:
            return {"phase":"queued","waiting":"Studio abriÃ³, pero la cola o las GPU no respondieron.","retry":20}
        if (not product and not gpu) or any(item["status"] in ("pendiente","ejecutando","cancelando") for item in active):
            return {"phase":"queued","waiting":"Esperando que Studio o una GPU autorizada queden disponibles.","retry":12}
        reference=config.get("studioReference") or (upload_reference(config["referenceFile"]) if config.get("referenceFile") else None)
        if not update({"checkpoint":"submitting","gpu":gpu}):
            return None
        try:
            if image:
                payload={"prompt":config["prompt"],"format":config["format"],"gpu":gpu,"reference_id":reference}
                studio_id=studio("/api/images/generate",payload)["id"]
            elif asmr:
                payload={"scenes":[{"prompt":config["description"]}],"mode":"asmr","format":"vertical",
                         "asmr_description":config["description"],"asmr_seconds":config["seconds"],
                         "asmr_whisper":config["whisper"],"reference_id":reference,"gpu":gpu,"max_retries":1}
                studio_id=studio("/api/videos/generate",payload,request_key=job["id"])["id"]
            elif product:
                palette={"arena":"#716352","claro":"#869493","oscuro":"#283648"}
                payload={"scenes":[{"prompt":config["direction"] or "Foto de producto"}],"mode":"producto",
                         "format":"vertical","original_description":job["text"],
                         "restrictions":config["preserve"],
                         "product":{"title":"Vaso tÃ©rmico","subtitle":"Northstar Goods Â· Consultanos por colores",
                                    "seconds":config["seconds"],"background":palette[config["background"]]},
                         "reference_id":reference}
                (ROOT/".dev"/"renders").mkdir(parents=True,exist_ok=True)
                (ROOT/".dev"/"renders"/(job["id"]+"-brief.json")).write_text(json.dumps(payload,ensure_ascii=False,indent=2),encoding="utf-8")
                parent=config.get("parentStudioId")
                studio_id=(studio("/api/videos/"+parent+"/background",{"background":palette[config["background"]]})
                           if parent else studio("/api/videos/generate",payload,request_key=job["id"]))["id"]
            else:
                studio_id=studio("/api/videos/generate",render_payload(config,gpu,reference))["id"]
        except HTTPError:
            return {"phase":"failed","error":"Optional Local Studio rechazÃ³ el brief. RevisÃ¡ el motor y la voz en el estudio."}
        except (OSError,ValueError,KeyError):
            return {"phase":"review","error":"Studio no confirmÃ³ si tomÃ³ el render. RevisÃ¡ su cola antes de repetirlo."}
        return {"phase":"rendering","studioId":studio_id,"gpu":gpu,"retry":2}
    studio_id=job.get("studioId","")
    if not re.fullmatch(r"[0-9a-f]{32}",studio_id):
        return {"phase":"review","error":"Falta un identificador de render confirmado."}
    try:
        status=studio("/api/jobs/"+studio_id)["status"]
        if status in ("pendiente","ejecutando") and owned_gpu_hot(job.get("gpu")):
            studio("/api/jobs/"+studio_id+"/cancel",{})
            return {"phase":"failed","error":"Corte tÃ©rmico confirmado: cancelÃ© el render al llegar a 70 Â°C."}
    except OSError:
        return {"phase":"rendering","waiting":"No pude consultar el render. Voy a verificar su estado antes de tomar otro pedido.","retry":5}
    if status in ("pendiente","ejecutando","cancelando"):
        return {"phase":"rendering","studioStatus":status,"retry":2}
    if status!="completado":
        return {"phase":"failed","error":"Optional Local Studio informÃ³ que el render terminÃ³ en "+status+"."}
    tools=root()/"externos"/"WanGP"/"ffmpeg_bins"
    folder=ROOT/".dev"/"renders"/studio_id
    folder.mkdir(parents=True,exist_ok=True)
    if image:
        path=folder/"imagen.png"
        download(studio_id,path,image=True)
        result={"file":str(path),"metadata":verify_image(path,tools),"sha256":hashlib.sha256(path.read_bytes()).hexdigest()}
        if strict or not job.get("chatId"):
            return {"phase":"verified",**result}
        if not update({"checkpoint":"uploading",**result}):
            return None
        try:
            receipt=image_receipt(path,job["chatId"],"Imagen de Clara Â· borrador para revisar.")
        except (OSError,ValueError,StudioError) as exc:
            return {"phase":"review","error":str(exc) if isinstance(exc,StudioError) else "Telegram no confirmÃ³ la entrega del PNG.",**result}
        return {"phase":"delivered","messageId":receipt,**result}
    original=folder/"original.mp4"
    download(studio_id,original)
    metadata=verify(original,tools,config["seconds"],config.get("audio",True))
    outgoing=original if product or asmr else render_for_telegram(original,folder,tools,config)
    result={"file":str(outgoing),"metadata":metadata}
    if strict or not job.get("chatId"):
        result["sha256"]=hashlib.sha256(outgoing.read_bytes()).hexdigest()
        return {"phase":"verified",**result}
    if outgoing.stat().st_size>LIMIT:
        outgoing=render_for_telegram(original,folder,tools,config,compact=True)
        if outgoing.stat().st_size>LIMIT:
            return {"phase":"review","error":"El original estÃ¡ guardado. La copia supera el lÃ­mite de Telegram.",**result}
    cover=folder/"portada.jpg"
    subprocess.run([str(tools/"ffmpeg.exe"),"-y","-nostdin","-v","error","-ss","1","-i",str(outgoing),
                    "-frames:v","1","-vf","scale=-2:300","-q:v","3",str(cover)],capture_output=True,check=True,timeout=20)
    result.update(file=str(outgoing),sha256=hashlib.sha256(outgoing.read_bytes()).hexdigest())
    if not update({"checkpoint":"uploading",**result}):
        return None
    try:
        caption=(job["text"].split("Â·",1)[0].strip()[:100]+" Â· v"+str(job.get("version",1))+
                 "\nBorrador para revisar. PedÃ­ cambios con /corregir "+job["id"]+" CAMBIO.")
        receipt=upload(outgoing,job["chatId"],caption,cover)
    except (OSError,ValueError,StudioError) as exc:
        reason=str(exc) if isinstance(exc,StudioError) else "Telegram no confirmÃ³ la subida. RevisÃ¡ el chat antes de reintentar."
        return {"phase":"review","error":reason,**result}
    return {"phase":"delivered","messageId":receipt,**result}
