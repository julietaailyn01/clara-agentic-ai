"""Extracción local de texto; jamás abre macros ni sigue referencias externas."""
from pathlib import Path
import os
import subprocess
import tempfile
import re
from zipfile import ZipFile
import xml.etree.ElementTree as ET

MAX_FILE = 16 * 1024**2
MAX_XML = 4 * 1024**2
MAX_TEXT = 24000
MAX_ENTRIES = 1200


def xml_part(archive, name, budget):
    meta = archive.getinfo(name)
    if meta.file_size > min(MAX_XML, budget[0]) or meta.flag_bits & 1:
        raise ValueError("Parte comprimida fuera del presupuesto.")
    with archive.open(meta) as stream:
        data = stream.read(min(MAX_XML, budget[0]) + 1)
    if len(data) != meta.file_size:
        raise ValueError("Tamaño de XML inconsistente.")
    budget[0] -= len(data)
    text = data.decode("utf-8-sig", errors="strict")
    if re.search(r"<!\s*(DOCTYPE|ENTITY)", text, re.I):
        raise ValueError("Declaraciones XML activas deshabilitadas.")
    return ET.fromstring(text)


def ooxml(path, extension):
    budget=[MAX_XML * 2]
    with ZipFile(path) as archive:
        names=archive.namelist()
        if len(names)>MAX_ENTRIES or len(names)!=len(set(names)):
            raise ValueError("Archivo comprimido con exceso de entradas o entradas duplicadas.")
        if any(re.search(r"(vbaProject|activeX|embeddings)/?", name, re.I) for name in names):
            raise ValueError("El documento contiene macros o contenido incrustado.")
        if extension==".docx":
            doc=xml_part(archive,"word/document.xml",budget)
            return "\n".join("".join(t.text or "" for t in p.findall(".//{*}t")) for p in doc.findall(".//{*}p"))[:MAX_TEXT]
        shared=[]
        if "xl/sharedStrings.xml" in names:
            strings=xml_part(archive,"xl/sharedStrings.xml",budget)
            shared=["".join(t.text or "" for t in row.iterfind(".//{*}t")) for row in strings.iterfind("./{*}si")]
        lines=[]
        length=0
        for name in sorted(x for x in names if re.fullmatch(r"xl/worksheets/sheet\d+\.xml",x))[:12]:
            sheet=xml_part(archive,name,budget)
            lines.append(name.rsplit("/",1)[-1])
            for row in sheet.findall(".//{*}row")[:500]:
                cells=[]
                for cell in row.findall("./{*}c")[:60]:
                    value=cell.findtext("./{*}v",default="")
                    if cell.get("t")=="s" and value.isascii() and value.isdigit() and len(value)<7:
                        idx=int(value)
                        value=shared[idx] if idx<len(shared) else ""
                    elif cell.get("t")=="inlineStr":
                        value="".join(t.text or "" for t in cell.iterfind(".//{*}t"))
                    cells.append(value[:400])
                line="\t".join(cells)
                length+=len(line)+1
                lines.append(line)
                if length>=MAX_TEXT:
                    return "\n".join(lines)[:MAX_TEXT]
        return "\n".join(lines)[:MAX_TEXT]


def pdf_text(path):
    from pypdf import PdfReader, apply_configuration
    if path.stat().st_size>4*1024**2:
        raise ValueError("PDF fuera del presupuesto.")
    with apply_configuration(zlib_maximum_output_length=MAX_XML,lzw_maximum_output_length=MAX_XML,
           run_length_maximum_output_length=MAX_XML,jbig2_maximum_output_length=MAX_XML,
           page_tree_maximum_entries=2000,stream_decoding_work_maximum_length=MAX_XML*2):
        reader=PdfReader(path,strict=True,xref_stream_maximum_entries=10000,xref_rebuild_maximum_entries=10000)
        if reader.is_encrypted or len(reader.pages)>40:
            raise ValueError("PDF cifrado o fuera del límite de páginas.")
        parts=[]
        remaining=MAX_TEXT
        for page in reader.pages:
            fragment=(page.extract_text() or "")[:remaining]
            parts.append(fragment)
            remaining-=len(fragment)+1
            if remaining<=0:
                break
        return "\n".join(parts)[:MAX_TEXT]


def image_text(path):
    from PIL import Image
    engine=Path(os.environ.get("CLARA_P02_TESSERACT",""))
    if not engine.is_absolute() or engine.name.lower() not in ("tesseract","tesseract.exe") or not engine.is_file():
        raise ValueError("OCR local no vinculado.")
    with tempfile.TemporaryDirectory() as directory:
        clean=Path(directory)/"normalized.png"
        with Image.open(path) as image:
            if image.format not in ("PNG","JPEG") or image.width*image.height>12_000_000:
                raise ValueError("Imagen no admitida.")
            image.convert("L").save(clean)
        result=subprocess.run([str(engine),str(clean),"stdout","-l","spa"],check=True,timeout=6,
                              stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        return result.stdout.decode("utf-8",errors="replace")[:MAX_TEXT]


def extract(path: Path, declared_name: str) -> dict:
    extension=Path(declared_name).suffix.lower()
    if not path.is_file() or path.is_symlink() or path.stat().st_size>MAX_FILE:
        raise ValueError("Archivo fuera del presupuesto de extracción local.")
    if extension in {".docx",".xlsx"}:
        text=ooxml(path,extension)
    elif extension==".pdf":
        text=pdf_text(path)
        if not text.strip() and os.getenv("CLARA_P02_OCR_NATIVE")=="1":
            from ocr_windows import native_ocr
            text=native_ocr(path,pdf=True)
    elif extension in {".png",".jpg",".jpeg"}:
        if os.getenv("CLARA_P02_OCR_NATIVE")=="1":
            from ocr_windows import native_ocr
            text=native_ocr(path)
        else:
            text=image_text(path)
    elif extension in {".txt",".csv",".md",".json",".py",".js",".ts",".cs",".kt",".sql"}:
        with path.open(encoding="utf-8-sig") as stream:
            text=stream.read(MAX_TEXT)
    else:
        raise ValueError("Formato sin extractor pasivo habilitado.")
    if chr(0) in text:
        raise ValueError("El texto contiene bytes nulos.")
    return {"texto_no_confiable":text,"longitud":len(text)}


if __name__=="__main__":
    import argparse
    import json
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("ruta",type=Path)
    cli.add_argument("nombre")
    args=cli.parse_args()
    print(json.dumps(extract(args.ruta,args.nombre),ensure_ascii=True))
