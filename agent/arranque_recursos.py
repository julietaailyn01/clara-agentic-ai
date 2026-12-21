"""Exclusive startup recovery for the Windows production agent."""
from contextlib import contextmanager
import os
from pathlib import Path
import re
import time

import psutil
from gpu_handoff import local_json,sample


@contextmanager
def singleton(path):
    import msvcrt
    with Path(path).open("a+b") as stream:
        stream.seek(0,2)
        if not stream.tell():
            stream.write(b"1")
            stream.flush()
        stream.seek(0)
        try:
            msvcrt.locking(stream.fileno(),msvcrt.LK_NBLCK,1)
        except OSError as error:
            raise SystemExit("Ya hay un agente de Clara activo.") from error
        try:
            yield
        finally:
            stream.seek(0)
            msvcrt.locking(stream.fileno(),msvcrt.LK_UNLCK,1)


def previous_consumer_absent():
    for proc in psutil.process_iter(["pid","name"]):
        if proc.pid==os.getpid():
            continue
        name=(proc.info["name"] or "").lower()
        if not name.startswith(("python","node")):
            continue
        try:
            args=proc.cmdline()
        except psutil.NoSuchProcess:
            continue
        except psutil.AccessDenied:
            return False
        if any(re.search(r"clara_agent\.py|visual-runner\.mjs|gpu_handoff\.py|programar_local\.py",value,re.I) for value in args):
            return False
    return True


def recover_at_start(api,ollama,owner,agent,*,exchange=local_json,telemetry=sample,alone=previous_consumer_absent):
    status=exchange(api+"/api/resources",token=owner)
    if status["state"]!="requires_verification":
        return True
    if status.get("lane")!="inference" or not alone():
        return False
    before=telemetry(ollama)
    if any(before.get(key) for key in ("studioActive","inferenceActive","models")):
        return False
    time.sleep(.25)
    current=telemetry(ollama)
    if not alone() or any(current.get(key) for key in ("studioActive","inferenceActive","models")):
        return False
    held=exchange(api+"/api/resources/recover",{
        "lane":"inference","consumer":"agent","stopConfirmed":True,"telemetry":current,
        "expectedExpires":status["expires"],"requirements":{"ramMiB":2048,"gpus":[]}},owner).get("reservation")
    if not held:
        return False
    return exchange(api+"/api/agent/resources/update",{
        "op":"release","lease":held["lease"],"telemetry":telemetry(ollama)},agent).get("ok") is True
