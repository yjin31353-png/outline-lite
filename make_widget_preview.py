"""生成「纲」桌面小部件的预览图（放进小部件选择器里看的那张）。
小部件现在默认 2×1（横两个格、竖一个格），预览图按 2:1 画。"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "android", "res", "drawable-nodpi")
os.makedirs(OUT, exist_ok=True)

W, H = 720, 360
S = 4  # 超采样
img = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

pad = 10 * S
card = [pad, pad, W * S - pad, H * S - pad]
d.rounded_rectangle(card, radius=30 * S, fill=(255, 255, 255, 255),
                    outline=(236, 236, 242, 255), width=2 * S)

yh = "C:\\Windows\\Fonts\\msyh.ttc"
yhb = "C:\\Windows\\Fonts\\msyhbd.ttc"
f_date = ImageFont.truetype(yhb, 74 * S)
f_week = ImageFont.truetype(yh, 42 * S)
f_body = ImageFont.truetype(yh, 46 * S)

x = 58 * S
y = 104 * S

d.text((x, y), "11月8日", font=f_date, fill=(23, 23, 28, 255))
w_date = d.textlength("11月8日", font=f_date)
d.text((x + w_date + 18 * S, y + 34 * S), "周日", font=f_week, fill=(141, 141, 192, 255))

d.text((x + 2 * S, y + 104 * S), "点一下，写今天的事", font=f_body, fill=(154, 154, 168, 255))

img = img.resize((W, H), Image.LANCZOS)
img.save(os.path.join(OUT, "widget_preview.png"))
print("widget preview ok", os.path.getsize(os.path.join(OUT, "widget_preview.png")))
