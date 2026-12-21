"""Transcripción de WAV y síntesis en CPU con modelos aprobados y presentes en disco."""
import hashlib
from pathlib import Path
import wave

MODEL_DIGESTS = {
    "whisper": "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
    "piper": "7ceb1fc0dab349418c5b54a639ae9ee595212d7c9ea422220d8419163d5cc985",
}


def verify_model(path, engine):
    with path.open("rb") as stream:
        digest=hashlib.file_digest(stream,"sha256").hexdigest()
    if digest!=MODEL_DIGESTS[engine]:
        raise ValueError("El modelo no coincide con el artefacto aprobado.")


def transcribe(input_path: Path, model_path: Path):
    import numpy as np
    from pywhispercpp.model import Model

    verify_model(model_path,"whisper")
    with wave.open(str(input_path),"rb") as wav:
        rate=wav.getframerate()
        count=wav.getnframes()
        channels=wav.getnchannels()
        if not 8000<=rate<=48000 or not 0<count<=rate*90 or channels not in (1,2) or wav.getsampwidth()!=2:
            raise ValueError("Usá WAV PCM de 16 bits y hasta 90 segundos.")
        values=np.frombuffer(wav.readframes(count),dtype="<i2").astype(np.float32)
    if channels==2:
        values=values.reshape(-1,channels).mean(axis=1)
    if rate!=16000:
        target=np.arange(round(len(values)*16000/rate))*rate/16000
        values=np.interp(target,np.arange(len(values)),values).astype(np.float32)
    model=Model(str(model_path),print_progress=False,print_realtime=False,n_threads=4,context_params={"use_gpu":False})
    segments=model.transcribe(values/32768,language="es")
    return " ".join(segment.text.strip() for segment in segments if segment.text.strip())


def synthesize(output_path: Path, model_path: Path, text: str):
    from piper import PiperVoice

    if not isinstance(text,str) or not text.strip() or len(text)>1600:
        raise ValueError("Ingresá un texto breve para sintetizar.")
    verify_model(model_path,"piper")
    config=model_path.with_name(model_path.name+".json")
    content=config.read_bytes()
    expected="3b4fe9ccbd36ee7c37e01ddfed39ecd8aeeae912"
    if hashlib.sha1(("blob "+str(len(content))+chr(0)).encode()+content).hexdigest()!=expected:
        raise ValueError("La configuración de voz no coincide con el artefacto aprobado.")
    voice=PiperVoice.load(model_path,config_path=config,use_cuda=False)
    with output_path.open("xb") as destination:
        with wave.open(destination,"wb") as wav:
            voice.synthesize_wav(text,wav)


if __name__=="__main__":
    import argparse
    import json
    parser=argparse.ArgumentParser(description=__doc__)
    mode=parser.add_subparsers(dest="operation",required=True)
    stt=mode.add_parser("transcribir")
    stt.add_argument("wav",type=Path)
    stt.add_argument("modelo",type=Path)
    tts=mode.add_parser("sintetizar")
    tts.add_argument("wav",type=Path)
    tts.add_argument("modelo",type=Path)
    tts.add_argument("texto",nargs="?")
    tts.add_argument("--stdin",action="store_true")
    args=parser.parse_args()
    if args.operation=="transcribir":
        print(json.dumps({"text":transcribe(args.wav,args.modelo)},ensure_ascii=True))
    else:
        if args.stdin:
            import sys
            text=sys.stdin.buffer.read(6401).decode("utf-8",errors="strict")
        else:
            text=args.texto
        synthesize(args.wav,args.modelo,text)
