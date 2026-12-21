"""Pausa las generaciones de Clara según las temperaturas NVIDIA."""
import csv
import http.client
import json
import socket
import subprocess
import threading
import time
from urllib.parse import urlsplit


class ThermalPause(Exception):
    def __init__(self, message, code="pausa"):
        self.code = code
        super().__init__(message)


class TemperatureGuard:
    def __init__(self):
        self.paused = False
        self.interval = 3
        self.reason = ""

    def check(self):
        try:
            result = subprocess.run(
                ["nvidia-smi", "--query-gpu=name,temperature.gpu", "--format=csv,noheader,nounits"],
                check=True, capture_output=True, text=True, timeout=4,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            readings = [(name.strip(), int(value)) for name, value in csv.reader(result.stdout.splitlines())]
            if not readings:
                raise ValueError("Sin mediciones")
        except (OSError, ValueError, subprocess.SubprocessError):
            self.paused = True
            self.reason = "No pude confirmar las temperaturas de las placas NVIDIA."
            return False
        for name, temperature in readings:
            if "RTX 3060" in name:
                limit = 63 if self.paused else 70
            else:
                limit = 69 if self.paused else 76
            must_wait = temperature > limit if self.paused else temperature >= limit
            if must_wait:
                self.paused = True
                self.reason = f"{name} a {temperature} °C. Esperando que baje la temperatura."
                return False
        self.paused = False
        self.reason = ""
        return True


class InferenceFailure(OSError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def guarded_chat(url, model, messages, guard, pause, max_tokens=500, schema=None, tool=None, cpu_only=False, *, keep_alive=0, context=None, observe=None, budget_seconds=145):
    if pause.exists():
        raise ThermalPause("Agente pausado.", "pausa_manual")
    if not guard.check():
        raise ThermalPause(guard.reason, "temperatura")
    if keep_alive not in (0, "30s", "60s", "90s"):
        raise ValueError("Residencia inválida")
    if context not in (None, 2048, 4096, 8192):
        raise ValueError("Ventana inválida")
    if sum(len(str(message.get("content", ""))) for message in messages) > 96000:
        raise ValueError("Contexto demasiado largo")
    started = time.monotonic()
    first_ms = None
    outcome = "failed"
    usage = {}
    target = urlsplit(url)
    if target.scheme not in ("http", "https"):
        raise ValueError("OLLAMA_URL debe usar HTTP o HTTPS")
    connect = http.client.HTTPSConnection if target.scheme == "https" else http.client.HTTPConnection
    connection = connect(target.hostname, target.port, timeout=75 if cpu_only else 10)
    done = threading.Event()
    interruption = []
    if not isinstance(budget_seconds,(int,float)) or not 1<=budget_seconds<=145:
        raise ValueError("Presupuesto de inferencia inválido")
    deadline = time.monotonic() + budget_seconds

    def watch(wire):
        while not done.wait(min(guard.interval,max(0,deadline-time.monotonic()))):
            if pause.exists():
                interruption.append(ThermalPause("Agente pausado.", "pausa_manual"))
            elif time.monotonic() >= deadline:
                interruption.append(ThermalPause("Ollama superó el tiempo de respuesta.", "tiempo"))
            elif not guard.check():
                interruption.append(ThermalPause(guard.reason, "temperatura"))
            if interruption:
                try:
                    wire.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                return

    monitor = None
    parts = []
    calls = []
    try:
        connection.connect()
        connection.sock.settimeout(budget_seconds)
        monitor = threading.Thread(target=watch, args=(connection.sock,), daemon=True)
        monitor.start()
        payload = {"model": model, "messages": messages, "stream": True, "think": False,
                   "keep_alive": keep_alive, "options": {"num_predict": max_tokens}}
        if context is not None:
            payload["options"]["num_ctx"] = context
        if cpu_only:
            payload['think']=False
            payload['options'].update(num_gpu=0,num_thread=5,num_ctx=4096,temperature=0)
        if schema is not None:
            payload['format']=schema
        if tool is not None:
            payload['tools']=[tool]
        connection.request("POST", target.path, body=json.dumps(payload), headers={"Content-Type": "application/json"})
        with connection.getresponse() as response:
            if response.status != 200:
                raise OSError(f"Ollama respondió {response.status}")
            for line in response:
                chunk = json.loads(line)
                if chunk.get("error"):
                    raise OSError("Ollama no completó la generación.")
                message=chunk.get("message",{})
                parts.append(message.get("content",""))
                if first_ms is None and (parts[-1] or message.get("tool_calls")):
                    first_ms = round((time.monotonic()-started)*1000)
                calls.extend(call.get("function",{}) for call in message.get("tool_calls",[]))
                if chunk.get("done"):
                    usage = {key:chunk[key] for key in ("load_duration","prompt_eval_duration","eval_duration",
                             "prompt_eval_count","eval_count") if isinstance(chunk.get(key),int)}
                    if chunk.get("done_reason") == "length":
                        raise InferenceFailure("truncada")
                    if not any(parts) and not calls:
                        raise InferenceFailure("vacia")
                    outcome = "done"
                    break
            else:
                raise OSError("Ollama cerró la respuesta antes de terminar.")
    except InferenceFailure:
        raise
    except (OSError, http.client.HTTPException) as exc:
        if interruption:
            raise interruption[0] from exc
        raise InferenceFailure("motor") from exc
    finally:
        done.set()
        connection.close()
        if monitor is not None:
            monitor.join()
        if observe is not None:
            observe({"model":model,"firstMs":first_ms,"durationMs":round((time.monotonic()-started)*1000),
                     "result":"paused" if interruption else outcome,**usage})
    if interruption:
        raise interruption[0]
    if tool is not None:
        matching=[call.get("arguments") for call in calls if call.get("name")==tool["function"]["name"]]
        if len(matching)==1 and isinstance(matching[0],dict):
            return json.dumps(matching[0],ensure_ascii=False)
    return "".join(parts)
