"""Scan staged/tracked and historical Git blobs without emitting candidate secret values."""
from pathlib import Path
import re
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[1]
PATTERNS={
 'private-key':re.compile(rb'-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----'),
 'github-token':re.compile(rb'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{45,})\b'),
 'google-key':re.compile(rb'\bAIza[0-9A-Za-z_-]{35}\b'),
 'google-oauth':re.compile(rb'\b(?:ya29\.[A-Za-z0-9_-]{30,}|1//[A-Za-z0-9_-]{30,})\b'),
 'telegram-token':re.compile(rb'(?<!\d)\d{7,12}:[A-Za-z0-9_-]{30,}(?![A-Za-z0-9_-])'),
 'aws-key':re.compile(rb'\b(?:AKIA|ASIA)[A-Z0-9]{16}\b'),
 'generic-secret':re.compile(rb'''(?im)^\s*(?:[A-Z_]*(?:TOKEN|SECRET|PASSWORD|API_KEY)[A-Z_]*)\s*=\s*["']?[A-Za-z0-9_./+=-]{25,}["']?\s*$'''),
 'private-host-path':re.compile(rb'(?i)(?:[A-Z]:[/\\]Users[/\\][^/\\\s]+|[A-Z]:[/\\]Proyectos[/\\])'),
}

def git(*args):
    return subprocess.check_output(['git','-C',str(ROOT),*args])

def scan(label,data):
    return [(label,name) for name,pattern in PATTERNS.items() if pattern.search(data)]

def main():
    files=git('ls-files','-z','--cached','--others','--exclude-standard').split(b'\0')
    violations=[]; count=0
    for raw in sorted(set(files)):
        if not raw:continue
        name=raw.decode('utf8');path=ROOT/name
        if not path.is_file():continue
        count+=1
        if path.is_symlink() or path.name=='.env' or path.suffix.lower() in {'.sqlite','.db','.pem','.key','.pfx','.onnx','.gguf','.zip','.bin'} or '.dev' in path.parts:
            violations.append((name,'forbidden-file'));continue
        if name!='tools/audit_public.py':violations.extend(scan(name,path.read_bytes()))
    # New public history must also remain clean after later commits.
    head=subprocess.run(['git','-C',str(ROOT),'rev-parse','--verify','HEAD'],capture_output=True)
    blobs=0
    if head.returncode==0:
        for raw in git('rev-list','--objects','--all').splitlines():
            parts=raw.split(b' ',1);oid=parts[0].decode();name=parts[1].decode('utf8',errors='replace') if len(parts)>1 else ''
            if not name or name=='tools/audit_public.py' or git('cat-file','-t',oid).strip()!=b'blob':continue
            blobs+=1;violations.extend(scan('history:'+name,git('cat-file','blob',oid)))
    for name,rule in violations:print(f'{rule}: {name}')
    print(f'Scanned {count} files and {blobs} historical blobs; findings: {len(violations)}')
    return bool(violations)

if __name__=='__main__':sys.exit(main())
