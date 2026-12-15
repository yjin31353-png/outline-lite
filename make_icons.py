import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.abspath(__file__))
ICON_OUT = os.path.join(ROOT, "desktop", "assets")
ANDROID_OUT = os.path.join(ROOT, "android", "res", "mipmap-xxxhdpi")
os.makedirs(ICON_OUT, exist_ok=True)
os.makedirs(ANDROID_OUT, exist_ok=True)

S = 1024
C1 = (91, 91, 245)
C2 = (139, 92, 246)


def gradient(size):
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            t = (x / size * 0.5 + y / size * 0.5)
            px[x, y] = (
                int(C1[0] + (C2[0] - C1[0]) * t),
                int(C1[1] + (C2[1] - C1[1]) * t),
                int(C1[2] + (C2[2] - C1[2]) * t),
            )
    return img


def rounded_mask(size, radius):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return m


def glyph_layer(size=1024):
    """在独立图层上画三条 bullet 列表，之后再整体缩放居中。"""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    white = (255, 255, 255, 255)
    lw = int(52 * size / 1024.0)
    r = int(30 * size / 1024.0)
    rows = [320, 512, 704]
    lens = [620, 520, 570]
    x0 = 236
    for i, y in enumerate(rows):
        cx = int((x0 + 30) * size / 1024.0)
        cy = int(y * size / 1024.0)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=white)
        left = int((x0 + 110) * size / 1024.0)
        right = int((x0 + 110 + lens[i]) * size / 1024.0)
        d.rounded_rectangle([left, cy - lw // 2, right, cy + lw // 2],
                            radius=lw // 2, fill=white)
    # 内容包围盒居中
    bbox = img.getbbox()
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    return img.crop(bbox), w, h


def make_app_icon(size, pad=0.0):
    big = gradient(S)
    mask = rounded_mask(S, int(S * 0.235))
    out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    out.paste(big, (0, 0), mask)

    # 顶部柔光
    sh = Image.new("L", (1, S), 0)
    for y in range(S):
        t = max(0.0, 1 - y / (S * 0.55))
        sh.putpixel((0, y), int(28 * t * t))
    sh = sh.resize((S, S))
    glow = Image.new("RGBA", (S, S), (255, 255, 255, 255))
    glow.putalpha(sh)
    out = Image.alpha_composite(out, Image.composite(glow, Image.new("RGBA", (S, S), (0, 0, 0, 0)), mask))

    layer, w, h = glyph_layer()
    target = S * (0.60 - pad)
    k = min(target / w, target / h)
    gw, gh = int(w * k), int(h * k)
    layer = layer.resize((gw, gh), Image.LANCZOS)
    out.alpha_composite(layer, ((S - gw) // 2, (S - gh) // 2))
    return out.resize((size, size), Image.LANCZOS)


def make_tray(size):
    layer, w, h = glyph_layer()
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    solid = Image.new("RGBA", (w, h), (72, 72, 210, 255))
    solid.putalpha(layer.getchannel("A"))
    k = (S * 0.94) / max(w, h)
    gw, gh = int(w * k), int(h * k)
    img.alpha_composite(solid.resize((gw, gh), Image.LANCZOS), ((S - gw) // 2, (S - gh) // 2))
    return img.resize((size, size), Image.LANCZOS)


ico_sizes = [16, 24, 32, 48, 64, 128, 256]
imgs = [make_app_icon(s) for s in ico_sizes]
imgs[-1].save(os.path.join(ICON_OUT, "icon.ico"), sizes=[(s, s) for s in ico_sizes])
make_app_icon(256).save(os.path.join(ICON_OUT, "icon.png"))
make_app_icon(512).save(os.path.join(ICON_OUT, "icon@512.png"))
make_tray(32).save(os.path.join(ICON_OUT, "tray.png"))
make_tray(64).save(os.path.join(ICON_OUT, "tray@2x.png"))

base = make_app_icon(768)
canvas = Image.new("RGBA", (768, 768), (0, 0, 0, 0))
canvas.alpha_composite(base)
canvas.save(os.path.join(ANDROID_OUT, "ic_launcher.png"))
canvas.resize((192, 192), Image.LANCZOS).save(os.path.join(ANDROID_OUT, "ic_launcher_192.png"))

print("icons ok")
