"""Recuperación explícita de una reserva vencida del perfil local."""
import argparse
import json
from pathlib import Path

from gpu_handoff import local_json, sample


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--consumidor-detenido", action="store_true", required=True)
    parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    profile = json.loads((root / ".dev/pedido01-operativo.json").read_text(encoding="utf-8"))
    base = "http://127.0.0.1:8787/api"
    current = local_json(base + "/resources", token=profile["owner"])
    if current["state"] != "requires_verification":
        raise SystemExit("Solo puede recuperarse una reserva vencida.")
    telemetry = sample("http://127.0.0.1:11434")
    hold = local_json(base + "/resources/recover", {
        "lane": "inference", "consumer": "agent", "stopConfirmed": True, "telemetry": telemetry,
        "requirements": {"ramMiB": 2048, "gpus": []},
    }, profile["owner"]).get("reservation")
    if not hold:
        raise SystemExit("Recuperación denegada. Revisá que Studio y Ollama estén inactivos y la GPU en condiciones.")
    result = local_json(base + "/agent/resources/update", {
        "op": "release", "lease": hold["lease"], "telemetry": sample("http://127.0.0.1:11434"),
    }, profile["agent"])
    if not result.get("ok"):
        raise SystemExit("No se pudo verificar la liberación. La reserva sigue bloqueada.")
    print("Reserva liberada. Ya podés iniciar el agente.")


if __name__ == "__main__":
    main()
