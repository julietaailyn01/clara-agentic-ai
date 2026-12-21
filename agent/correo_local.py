"""Lectura local de correo EML para preparar una revisión, sin acceso de red."""
import argparse
from email import policy
from email.parser import BytesParser
import json
from pathlib import Path

LIMIT = 1024 * 1024


def read_message(path):
    with path.open("rb") as source:
        data = source.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError("El correo supera el límite de lectura local.")
    message = BytesParser(policy=policy.default).parsebytes(data)
    body = message.get_body(preferencelist=("plain",))
    text = body.get_content(errors="replace") if body else ""
    attachments = [
        {"nombre": str(part.get_filename() or "adjunto")[:120], "tipo_declarado": part.get_content_type()}
        for part in message.iter_attachments()
    ][:25]
    return {
        "asunto": str(message["Subject"] or "")[:300],
        "remitente_declarado": str(message["From"] or "")[:300],
        "fecha_declarada": str(message["Date"] or "")[:120],
        "texto_no_confiable": text[:16000],
        "adjuntos": attachments,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archivo", type=Path)
    args = parser.parse_args()
    print(json.dumps(read_message(args.archivo), ensure_ascii=True, indent=2))
