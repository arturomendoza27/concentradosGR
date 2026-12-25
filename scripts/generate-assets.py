"""Generate PWA icons and POS sounds. Run with the bundled Python and Pillow."""
from __future__ import annotations

import math
import os
import struct
import wave
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
ICON_DIR = ROOT / "public" / "icons"
SOUND_DIR = ROOT / "public" / "sounds"
ICON_DIR.mkdir(parents=True, exist_ok=True)
SOUND_DIR.mkdir(parents=True, exist_ok=True)

BASE = 1024
FOREST_DARK = "#0B3A30"
FOREST = "#14674F"
AMBER = "#EFA935"
AMBER_LIGHT = "#F8C65F"
CREAM = "#FFF8E8"

FONT_CANDIDATES = [
    r"C:\Windows\Fonts\georgiab.ttf",
    r"C:\Windows\Fonts\timesbd.ttf",
    r"C:\Windows\Fonts\segoeuib.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
]


def load_font(size: int) -> ImageFont.FreeTypeFont:
    for candidate in FONT_CANDIDATES:
        if os.path.exists(candidate):
            return ImageFont.truetype(candidate, size=size)
    return ImageFont.load_default()


def draw_content(layer: Image.Image) -> None:
    draw = ImageDraw.Draw(layer)
    cx = BASE // 2

    # Wheat mark
    stem_color = AMBER
    draw.line([(cx, 182), (cx, 390)], fill=stem_color, width=13)
    for index, y in enumerate((356, 308, 260, 212)):
        width = 82 - index * 6
        height = 40
        for side in (-1, 1):
            grain = Image.new("RGBA", (width + 24, height + 24), (0, 0, 0, 0))
            grain_draw = ImageDraw.Draw(grain)
            grain_draw.ellipse((12, 12, width + 12, height + 12), fill=AMBER)
            grain = grain.rotate(side * -38, resample=Image.Resampling.BICUBIC, expand=True)
            px = cx + side * 62 - grain.width // 2
            py = y - grain.height // 2
            layer.alpha_composite(grain, (px, py))
    top = Image.new("RGBA", (92, 150), (0, 0, 0, 0))
    top_draw = ImageDraw.Draw(top)
    top_draw.ellipse((25, 10, 67, 140), fill=AMBER_LIGHT)
    top = top.rotate(0)
    layer.alpha_composite(top, (cx - top.width // 2, 110))

    # Monogram
    font = load_font(342)
    draw.text((cx, 665), "GR", font=font, fill=CREAM, anchor="mm", stroke_width=0)

    # Underline accent
    draw.rounded_rectangle((cx - 128, 832, cx + 128, 850), radius=9, fill=AMBER)


def icon_bytes(size: int, scale: float, mask_style: bool = False) -> Image.Image:
    gradient = ImageOps.colorize(
        Image.linear_gradient("L").resize((BASE, BASE), Image.Resampling.BICUBIC),
        black=FOREST_DARK,
        white=FOREST,
    ).convert("RGBA")

    overlay = Image.new("RGBA", (BASE, BASE), (0, 0, 0, 0))
    odraw = ImageDraw.Draw(overlay)
    odraw.ellipse((70, 70, BASE - 70, BASE - 70), outline=(239, 169, 53, 70), width=8)
    odraw.ellipse((BASE - 250, -180, BASE + 180, 250), fill=(239, 169, 53, 26))
    gradient.alpha_composite(overlay)

    content = Image.new("RGBA", (BASE, BASE), (0, 0, 0, 0))
    draw_content(content)
    target = int(BASE * scale)
    if target != BASE:
        content = content.resize((target, target), Image.Resampling.LANCZOS)
    offset = (BASE - target) // 2
    gradient.alpha_composite(content, (offset, offset))

    result = gradient.convert("RGB")
    if mask_style:
        result = gradient.convert("RGB")
    return result.resize((size, size), Image.Resampling.LANCZOS)


def make_icons() -> None:
    icon_bytes(192, 0.86).save(ICON_DIR / "icon-192.png", optimize=True)
    icon_bytes(512, 0.86).save(ICON_DIR / "icon-512.png", optimize=True)
    icon_bytes(192, 0.68).save(ICON_DIR / "maskable-192.png", optimize=True)
    icon_bytes(512, 0.68).save(ICON_DIR / "maskable-512.png", optimize=True)
    icon_bytes(180, 0.86).save(ICON_DIR / "apple-touch-icon.png", optimize=True)
    # Favicon: simpler, larger monogram crop for readability at 32px.
    fav = icon_bytes(256, 0.82).resize((32, 32), Image.Resampling.LANCZOS)
    fav.save(ICON_DIR / "favicon-32.png", optimize=True)


def tone(frequency: float, duration: float, rate: int = 44100, volume: float = 0.5, kind: str = "sine") -> list[float]:
    samples = int(rate * duration)
    out: list[float] = []
    fade = max(1, int(rate * 0.012))
    for i in range(samples):
        t = i / rate
        if kind == "square":
            value = 1.0 if math.sin(2 * math.pi * frequency * t) >= 0 else -1.0
        elif kind == "tri":
            value = 2 / math.pi * math.asin(math.sin(2 * math.pi * frequency * t))
        else:
            value = math.sin(2 * math.pi * frequency * t)
        env = 1.0
        if i < fade:
            env = i / fade
        elif i > samples - fade:
            env = (samples - i) / fade
        out.append(value * env * volume)
    return out


def silence(duration: float, rate: int = 44100) -> list[float]:
    return [0.0] * int(rate * duration)


def write_wav(name: str, samples: list[float], rate: int = 44100) -> None:
    path = SOUND_DIR / name
    peak = max(1.0, max(abs(value) for value in samples))
    with wave.open(str(path), "w") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        frames = b"".join(struct.pack("<h", int(max(-1.0, min(1.0, value / peak)) * 32767)) for value in samples)
        wav.writeframes(frames)


def make_sounds() -> None:
    write_wav("scan.wav", tone(1320, 0.085, volume=0.55) + silence(0.035))
    write_wav("sack.wav", tone(660, 0.11, volume=0.5, kind="tri") + silence(0.025))
    write_wav("bulk.wav", tone(880, 0.075, volume=0.45) + silence(0.015) + tone(1174, 0.09, volume=0.45) + silence(0.025))
    success = tone(784, 0.11, volume=0.45) + silence(0.02) + tone(988, 0.11, volume=0.45) + silence(0.02) + tone(1318, 0.24, volume=0.5)
    write_wav("success.wav", success)
    error = tone(220, 0.16, volume=0.45, kind="square") + silence(0.035) + tone(174, 0.2, volume=0.4, kind="square")
    write_wav("error.wav", error)


if __name__ == "__main__":
    make_icons()
    make_sounds()
    print("Generated icons in", ICON_DIR)
    print("Generated sounds in", SOUND_DIR)
