import json
import sys
from PIL import Image

path, width, height = sys.argv[1:]
expected = [round(float(value) * 96 / 2.54) for value in (width, height)]
with Image.open(path) as image:
    assert image.format == "PNG"
    assert all(abs(a - b) <= 2 for a, b in zip(image.size, expected, strict=True)), "Canva changed the dimensions"
    view = image.convert("RGB").resize((80, 80))
    dark = [(x, y) for y in range(80) for x in range(80) if max(view.getpixel((x, y))) < 115]
    assert 100 <= len(dark) <= 3000, "Cat silhouette absent or out of scale"
    assert all(5 < x < 75 and 5 < y < 75 for x, y in dark), "Cat silhouette clipped"
    print(json.dumps({"pixels": image.size, "dark_pixels": len(dark), "subject": "gato", "dimensions_cm": [float(width), float(height)]}))
