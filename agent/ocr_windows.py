"""OCR local con el motor español instalado en Windows."""
import asyncio
from pathlib import Path


async def recognize(path, pdf=False):
    from winrt.windows.graphics.imaging import BitmapDecoder
    from winrt.windows.media.ocr import OcrEngine
    from winrt.windows.storage import FileAccessMode, StorageFile
    from winrt.windows.storage.streams import InMemoryRandomAccessStream

    language=next((lang for lang in OcrEngine.available_recognizer_languages if lang.language_tag.lower().startswith("es-")),None)
    if not language:
        raise ValueError("OCR en español no instalado en Windows.")
    engine=OcrEngine.try_create_from_language(language)
    if not engine:
        raise ValueError("Windows no pudo iniciar OCR.")
    file=await StorageFile.get_file_from_path_async(str(path.resolve(strict=True)))

    async def raster(stream):
        decoder=await BitmapDecoder.create_async(stream)
        if decoder.pixel_width*decoder.pixel_height>12_000_000:
            raise ValueError("Raster fuera del presupuesto.")
        bitmap=await decoder.get_software_bitmap_async()
        try:
            return (await engine.recognize_async(bitmap)).text
        finally:
            bitmap.close()

    if not pdf:
        stream=await file.open_async(FileAccessMode.READ)
        try:
            return await raster(stream)
        finally:
            stream.close()
    from winrt.windows.data.pdf import PdfDocument, PdfPageRenderOptions
    document=await PdfDocument.load_from_file_async(file)
    if not 1<=document.page_count<=6:
        raise ValueError("OCR de PDF limitado a seis páginas.")
    pages=[]
    for ordinal in range(document.page_count):
        page=document.get_page(ordinal)
        stream=InMemoryRandomAccessStream()
        try:
            width,height=page.size.width,page.size.height
            if width<=0 or height<=0:
                raise ValueError("Geometría de PDF no admitida.")
            scale=min(1600/width,2200/height)
            options=PdfPageRenderOptions()
            options.destination_width=max(1,int(width*scale))
            options.destination_height=max(1,int(height*scale))
            await page.render_to_stream_async(stream,options)
            stream.seek(0)
            pages.append(await raster(stream))
        finally:
            stream.close()
            page.close()
    return "\n".join(pages)


def native_ocr(path: Path,pdf=False):
    if not path.is_file() or path.stat().st_size>4*1024**2:
        raise ValueError("Archivo fuera del presupuesto de OCR.")
    return asyncio.run(asyncio.wait_for(recognize(path,pdf),timeout=8))[:24000]
