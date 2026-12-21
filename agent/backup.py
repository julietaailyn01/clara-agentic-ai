"""Respaldo local de Clara. No importa el servicio ni carga el entorno."""
import argparse
import hmac
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
DB = '.dev/clara.sqlite'
ENV = 'config/env.aes'


def key(create=False):
    location = Path(os.environ.get('CLARA_BACKUP_KEY_FILE', ROOT / '.dev/backup.key'))
    if create and not location.exists():
        location.parent.mkdir(parents=True, exist_ok=True)
        with location.open('xb') as f:
            f.write(os.urandom(32))
    return location.read_bytes()


def protect(data, reverse=False):
    cipher = AESGCM(key())
    if reverse:
        return cipher.decrypt(data[:12], data[12:], b'clara-env-v1')
    nonce = os.urandom(12)
    return nonce + cipher.encrypt(nonce, data, b'clara-env-v1')


def signature(info):
    return hmac.digest(key(), json.dumps(info, sort_keys=True).encode(), 'sha256').hex()


def digest(p):
    with p.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def connect(p):
    return closing(sqlite3.connect(p.resolve().as_uri() + '?mode=ro', uri=True))


def check_db(p):
    with connect(p) as conn:
        if conn.execute('pragma integrity_check').fetchall() != [('ok',)]:
            raise ValueError('SQLite inconsistente')
        return dict(conn.execute('select kind,count(*) from records group by kind'))


def inventory(folder):
    result = {}
    for p in folder.rglob('*'):
        if p.is_symlink() or p.is_junction():
            raise ValueError('Enlace no admitido')
        if p.is_file() and p != folder / 'manifest.json':
            result[p.relative_to(folder).as_posix()] = digest(p)
    return result


def verify(folder):
    info = json.loads((folder / 'manifest.json').read_text(encoding='utf8'))
    if not hmac.compare_digest(info.pop('signature'), signature(info)):
        raise ValueError('Firma inválida')
    if info['format'] != 1 or inventory(folder) != info['sha256']:
        raise ValueError('Contenido alterado o incompleto')
    if check_db(folder / DB) != info['records']:
        raise ValueError('Conteos inconsistentes')
    if ENV in info['sha256']:
        protect((folder / ENV).read_bytes(), True)
    return info


def backup(root, parent):
    root = root.resolve()
    if parent.resolve().is_relative_to(root / '.dev'):
        raise ValueError('Elegí un destino fuera de .dev')
    key(True)
    now = datetime.now(timezone.utc)
    folder = parent / (now.strftime('%Y%m%dT%H%M%SZ-') + uuid4().hex[:8])
    folder.mkdir(parents=True, exist_ok=False)
    (folder / DB).parent.mkdir()
    with connect(root / DB) as src, closing(sqlite3.connect(folder / DB)) as dst:
        src.backup(dst)
    if (root / '.env').is_file():
        (folder / ENV).parent.mkdir()
        (folder / ENV).write_bytes(protect((root / '.env').read_bytes()))
    selected = ['.dev/renders', '.dev/canva/oauth.dpapi', 'documents', 'documentos',
                '.dev/documents', '.dev/attachments', '.dev/pedido02-codigo.json', '.dev/pedido02-vinculaciones.json', 'uploads', 'migrations', 'wrangler.toml']
    selected += [p.relative_to(root).as_posix() for p in (root / '.dev/visual').glob('visual-*')]
    for name in selected:
        start = root / name
        if not start.exists():
            continue
        if start.is_symlink() or start.is_junction():
            raise ValueError('Origen indirecto')
        for p in start.rglob('*') if start.is_dir() else [start]:
            if p.is_symlink() or p.is_junction() or not p.resolve().is_relative_to(root):
                raise ValueError('Origen indirecto')
            if not p.is_file() or p.suffix.lower() in {'.tmp', '.log', '.pyc'} or p.name == 'error.txt':
                continue
            dest = folder / p.relative_to(root)
            dest.parent.mkdir(parents=True, exist_ok=True)
            before = digest(p)
            shutil.copyfile(p, dest)
            if before != digest(dest) or before != digest(p):
                raise ValueError('Archivo modificado durante el respaldo')
    try:
        revision = subprocess.check_output(['git','rev-parse','HEAD'], cwd=root,
                                           stderr=subprocess.DEVNULL, text=True).strip()
    except (OSError, subprocess.CalledProcessError):
        revision = None
    info = dict(format=1, utc=now.isoformat(), revision=revision, tool_version="0.1.0",
                records=check_db(folder / DB), sha256=inventory(folder))
    info['signature'] = signature(info)
    (folder / 'manifest.json').write_text(json.dumps(info, indent=2), encoding='utf8')
    verify(folder)
    return folder


def restore(folder, target):
    info = verify(folder)
    target.mkdir(parents=True, exist_ok=False)
    for name in info['sha256']:
        dest = target / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(folder / name, dest)
    shutil.copyfile(folder / 'manifest.json', target / 'manifest.json')
    verify(target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['backup','verify','restore','export-config'])
    parser.add_argument('folder', type=Path)
    parser.add_argument('target', type=Path, nargs='?')
    args = parser.parse_args()
    if args.action == 'backup':
        print(backup(ROOT, args.folder))
    elif args.action == 'verify':
        verify(args.folder)
        print('OK')
    elif args.action == 'export-config':
        if not args.target:
            parser.error('Indicá un directorio nuevo')
        verify(args.folder)
        plain = protect((args.folder / ENV).read_bytes(), True)
        args.target.mkdir(parents=True, exist_ok=False)
        with (args.target / 'env.recovered').open('xb') as f:
            f.write(plain)
    elif args.target:
        restore(args.folder, args.target)
        print('OK')
    else:
        parser.error('Indicá un directorio nuevo')
