"""Inventario local de código rastreado en un repositorio elegido por el operador."""
import argparse
import json
from pathlib import Path
import re
import subprocess

SOURCE = {".js", ".jsx", ".ts", ".tsx", ".py", ".kt", ".kts", ".cs", ".sql", ".csproj"}
SYMBOL = re.compile(r"^\s*(?:(?:export|public|private|internal|protected|static|async|abstract)\s+)*"
                    r"(?:class|interface|type|function|def|fun|record|enum)\s+([A-Za-z_]\w*)")


def scan(root):
    root = root.resolve(strict=True)
    top = subprocess.check_output(["git", "rev-parse", "--show-toplevel"], cwd=root, timeout=5)
    if Path(top.decode("utf-8").strip()).resolve() != root:
        raise ValueError("Elegí la raíz de un repositorio autorizado.")
    names = subprocess.check_output(["git", "ls-files", "--cached", "-z"], cwd=root, timeout=5)
    if len(names) > 2000000:
        raise ValueError("El inventario supera el límite del analizador.")
    paths = set(names.decode("utf-8").split("\0")) - {""}
    results = []
    for name in sorted(paths):
        relative = Path(name)
        if relative.suffix.lower() not in SOURCE or any(
            part.startswith(".") or re.search(r"secret|credential|token|private", part, re.I)
            for part in relative.parts
        ):
            continue
        path = root / relative
        if path.resolve() != path or not path.is_file() or path.stat().st_size > 128000:
            continue
        if not path.is_relative_to(root):
            continue
        with path.open("rb") as stream:
            block = stream.read(128001)
        if len(block) > 128000:
            continue
        try:
            content = block.decode("utf-8")
        except UnicodeError:
            continue
        symbols = []
        for line, text in enumerate(content.splitlines(), 1):
            match = SYMBOL.match(text)
            if match:
                symbols.append({"linea": line, "nombre": match.group(1)})
            if len(symbols) == 50:
                break
        results.append({"ruta": relative.as_posix(), "simbolos": symbols})
        if len(results) == 300:
            break
    return results


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("repositorio", type=Path)
    args = cli.parse_args()
    print(json.dumps(scan(args.repositorio), ensure_ascii=True, indent=2))
