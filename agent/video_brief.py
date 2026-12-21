"""Prepara un relato breve, planos coherentes y subtítulos legibles."""
import re
import textwrap


def make_scenes(config):
    brand=config["brand"]
    target=config.get("product") or brand
    notes=config.get("direction","")
    if brand.casefold()=="moonleaf studio":
        base=(
            ("Overhead macro of an unbranded cream-paper journal on a dark walnut desk, a sharpened pencil beside it. "
             "Camera slowly pushes toward a spread, warm window light crosses the paper.", "¿Demasiadas cosas en la cabeza?"),
            ("The same journal and desk, almost still camera, two open blank pages and natural paper texture. "
             "The pencil lies by a simple empty box on the right page.", "Elegí una sola prioridad para hoy."),
            ("Hold on the same open spread in soft daylight, a quiet push-in, leave clear space in the lower middle. "
             "Show the result as an uncluttered, inviting plan.", "Si querés una muestra, escribí AGENDA."),
        )
        subject="Same cream paper, dark walnut, plum-colored linen and soft side daylight in every shot."
    else:
        base=(
            ("Close-up of the same subject fully visible. Stable camera, natural side light, clean composition.",
             "Mirá este detalle, de cerca."),
            ("Slow camera slide to show one practical detail. Keep the same physical scene and appearance.",
             "Elegí un detalle que te sirva de verdad."),
            ("Hold on the result, a small pullback, clean negative space for typography.",
             f"Si querés ver más, escribile a {brand}."),
        )
        subject=f"Subject for this campaign: {target}. Keep location, framing palette and product consistent."
    if config.get("referenceFile"):
        subject=("Use the reference image as the anchor. Preserve the object's proportions, visible branding, "
                 "main colors and identifiable features. Animate only camera and light. ")
    else:
        subject += " Use an illustrative setting, keep products unbranded and avoid synthetic lettering."
    middle=(
        "Primero, anotá una sola prioridad.",
        "Escribí cuál es el primer paso.",
        "Elegí cuándo lo vas a hacer.",
        "Dejá las demás tareas en otra lista.",
        "Si te trabás, achicá el primer paso.",
        "Dejá un espacio para lo que cambie.",
        "Probalo una mañana y volvé a mirar.",
        "Guardá esta idea para tu próxima semana.",
        "Mañana revisá qué te sirvió.",
        "La idea es salir con un plan corto.",
    )
    count=config["seconds"]//5
    scenes=[]
    for index in range(count):
        index_in_story=0 if index==0 else 2 if index==count-1 else 1
        shot,spoken=base[index_in_story]
        if count==1 and brand.casefold()=="moonleaf studio":
            spoken="¿Mil pendientes? Anotá una sola prioridad para hoy."
        if index_in_story==1 and brand.casefold()=="moonleaf studio":
            spoken=middle[index-1]
        if index_in_story==1 and index>1:
            shot+=" Vary the crop slightly, keep the same object and add no new props."
        prompt=(f"Photorealistic live-action tabletop footage, realistic textures, restrained motion. {subject} "
                f"{shot} Stable object shapes, no invented text, avoid visible hands. "
                + (f"Creative direction from the owner: {notes}. " if notes else ""))
        scenes.append({"prompt":prompt[:3000],"narration":spoken[:110],"caption":spoken[:100]})
    return scenes


def _clock(seconds):
    minutes,remainder=divmod(seconds,60)
    return f"0:{minutes:02d}:{remainder:02d}.00"


def write_captions(path,scenes):
    header="""[Script Info]
ScriptType: v4.00+
PlayResX: 720
PlayResY: 1280
WrapStyle: 0
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,Segoe UI,46,&H00FFFFFF,&H000000FF,&H00151716,&H60151716,-1,0,0,0,100,100,0,0,3,9,0,2,56,56,270,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    rows=[]
    for index,scene in enumerate(scenes):
        text=re.sub(r"[{}\\\r\n]"," ",scene["caption"])
        wrapped="\\N".join(textwrap.wrap(text,27))
        rows.append(f"Dialogue: 0,{_clock(index*5)},{_clock((index+1)*5)},Caption,,0,0,0,,{wrapped}")
    path.write_text(header+"\n".join(rows)+"\n",encoding="utf-8")
