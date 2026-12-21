"""Delegación opcional mediante el CLI oficial de Codex."""
import os
from pathlib import Path
import re
import shutil
import subprocess

from repo_work import RepoError, git


def delegate(job):
    if os.getenv("CLARA_CODEX_ENABLED")!="1":
        raise RepoError("La delegación automática a Codex todavía no está habilitada.")
    command=os.getenv("CLARA_CODEX_BIN") or shutil.which("codex")
    configured=os.getenv("CLARA_CODE_REPO","")
    if not command or not configured or not Path(configured).is_absolute():
        raise RepoError("Configurá el ejecutable oficial de Codex y el repositorio autorizado.")
    repo=Path(configured).resolve(strict=True)
    if Path(git(repo,"rev-parse","--show-toplevel").strip()).resolve()!=repo:
        raise RepoError("CLARA_CODE_REPO tiene que apuntar a la raíz del repositorio.")
    revision=job["lease"]
    if not re.fullmatch(r"[a-f0-9-]{36}",revision):
        raise RepoError("Identificador de revisión inválido.")
    base=Path(__file__).resolve().parent.parent/".dev"/"checkouts"
    base.mkdir(parents=True,exist_ok=True)
    if base.is_symlink():
        raise RepoError("La carpeta de revisión tiene que ser local.")
    checkout=base/revision
    branch="clara/codex-"+revision
    git(repo,"worktree","add","-b",branch,str(checkout),"HEAD")
    prompt=("Trabajá únicamente en el checkout autorizado. Hacé los cambios solicitados y las pruebas locales pertinentes. "
            "No hagas push, no publiques, no despliegues y no envíes nada ni abras otros repositorios. "
            "Informá qué pruebas corriste y el resultado. Pedido:\n"+job["text"])
    options=[str(command),"-a","never","exec","--sandbox","workspace-write","--ephemeral",
             "--ignore-user-config","-c","sandbox_workspace_write.network_access=false","-"]
    result=subprocess.run(options,cwd=checkout,input=prompt,capture_output=True,encoding="utf-8",
                          errors="replace",timeout=140)
    if result.returncode:
        raise RepoError("Codex no confirmó el trabajo. Revisá el inicio de sesión del CLI y el checkout "+str(checkout)+".")
    diff=git(checkout,"diff","--no-ext-diff","--no-textconv","HEAD")
    status=git(checkout,"status","--short")
    return ("# Codex · "+branch+"\n\nCheckout: "+str(checkout)+"\n\nCambios:\n"+status+
            "\nResultado informado por Codex:\n"+result.stdout[-12000:]+"\nDiff:\n"+diff[:65000])
