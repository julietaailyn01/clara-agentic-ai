"""Edición acotada de un archivo versionado en una rama de revisión."""
import os
from pathlib import Path, PurePosixPath
import re
import subprocess


class RepoError(Exception):
    pass


def git(repo, *args):
    result = subprocess.run(["git", "-c", "core.hooksPath=NUL", "-C", str(repo), *args],
                            capture_output=True, encoding="utf-8", timeout=25)
    if result.returncode:
        raise RepoError("Git no pudo completar " + args[0] + ".")
    return result.stdout


def source(job):
    configured = os.getenv("CLARA_CODE_REPO", "")
    if not configured or not Path(configured).is_absolute():
        raise RepoError("Configurá CLARA_CODE_REPO con un repositorio autorizado.")
    repo = Path(configured).resolve(strict=True)
    if Path(git(repo, "rev-parse", "--show-toplevel").strip()).resolve() != repo:
        raise RepoError("La carpeta configurada debe ser la raíz del repositorio.")
    path, _, brief = job["text"].partition("\n")
    path = path.strip()
    parts = PurePosixPath(path).parts
    if not brief.strip() or not parts or any(
            not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", part)
            or part.upper() in {"NUL","PRN","AUX","CON","COM1","LPT1"} for part in parts):
        raise RepoError("Primera línea: ruta del archivo. Siguientes líneas: cambio pedido.")
    if "/".join(parts) != path or Path(path).suffix not in {".py", ".js", ".mjs", ".cjs", ".ts", ".html", ".css", ".md", ".txt"}:
        raise RepoError("Elegí un archivo de código o texto compatible.")
    head = git(repo, "rev-parse", "HEAD").strip()
    entry = git(repo, "ls-tree", head, "--", path)
    if not entry.startswith(("100644 blob ", "100755 blob ")):
        raise RepoError("El archivo debe estar versionado y ser un archivo regular.")
    object_name = head + ":" + path
    if int(git(repo,"cat-file","-s",object_name)) > 10000:
        raise RepoError("Esta edición admite un archivo de hasta 10 KB.")
    return repo, head, path, git(repo,"show",object_name), brief.strip()


def validate(path, output):
    if not output.strip() or len(output) > 25000:
        raise RepoError("La edición devuelta está vacía o excede el tamaño admitido.")
    if Path(path).suffix == ".py":
        try:
            compile(output, path, "exec")
        except SyntaxError as exc:
            raise RepoError(f"La comprobación de Python falló en la línea {exc.lineno}.") from exc


def save(job, repo, head, path, output):
    validate(path, output)
    revision = job["lease"]
    if not re.fullmatch(r"[a-f0-9-]{36}", revision):
        raise RepoError("Identificador de revisión inválido.")
    branch = "clara/" + revision
    base = Path(__file__).resolve().parent.parent / ".dev" / "checkouts"
    base.mkdir(parents=True, exist_ok=True)
    if base.is_symlink():
        raise RepoError("La carpeta de revisión tiene que ser una carpeta local.")
    checkout = base / revision
    git(repo, "worktree", "add", "-b", branch, str(checkout), head)
    destination = checkout / path
    if not destination.resolve().is_relative_to(checkout.resolve()) or destination.is_symlink():
        raise RepoError("El archivo salió de la carpeta de revisión.")
    destination.write_text(output.rstrip("\n")+"\n", encoding="utf-8", newline="\n")
    diff = git(checkout,"diff","--no-ext-diff","--no-textconv","--",path)
    checked = "Python: sintaxis verificada." if Path(path).suffix == ".py" else "Verificación de sintaxis no configurada para esta extensión."
    return f"# Revisión de código\n\nRama: {branch}\nCarpeta: {checkout}\n{checked}\n\n" + (diff or "El archivo quedó igual.")
