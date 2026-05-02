"""PWA アイコンを生成するスクリプト
   実行: python generate_icons.py
   依存: Pillow"""
from PIL import Image, ImageDraw, ImageFont
import os

OUT_DIR = os.path.dirname(os.path.abspath(__file__))

# カラー
BG_TOP = (15, 23, 42)        # #0f172a
BG_BOTTOM = (245, 158, 11)   # #f59e0b
MARKER = (251, 191, 36)      # #fbbf24
TEXT_COLOR = (255, 255, 255)


def gradient_bg(size):
    img = Image.new("RGB", (size, size), BG_TOP)
    px = img.load()
    for y in range(size):
        t = y / (size - 1)
        r = int(BG_TOP[0] * (1 - t) + BG_BOTTOM[0] * t)
        g = int(BG_TOP[1] * (1 - t) + BG_BOTTOM[1] * t)
        b = int(BG_TOP[2] * (1 - t) + BG_BOTTOM[2] * t)
        for x in range(size):
            px[x, y] = (r, g, b)
    return img


def draw_icon(size, maskable=False):
    img = gradient_bg(size)
    draw = ImageDraw.Draw(img, "RGBA")
    pad = int(size * (0.20 if maskable else 0.10))

    # 紙のような白い角丸
    rect = [pad, pad, size - pad, size - pad]
    radius = int(size * 0.12)
    draw.rounded_rectangle(rect, radius=radius, fill=(255, 255, 255, 230))

    # マーカーで隠したような帯
    bar_h = int(size * 0.14)
    bar_y = int(size * 0.45)
    bar_x1 = pad + int(size * 0.05)
    bar_x2 = size - pad - int(size * 0.05)
    draw.rounded_rectangle(
        [bar_x1, bar_y, bar_x2, bar_y + bar_h],
        radius=int(bar_h * 0.5),
        fill=MARKER + (240,),
    )
    # 上下に文字風の細線
    line_y_top = pad + int(size * 0.20)
    line_y_bot = size - pad - int(size * 0.22)
    line_h = max(2, int(size * 0.025))
    draw.rounded_rectangle(
        [pad + int(size * 0.08), line_y_top,
         size - pad - int(size * 0.20), line_y_top + line_h],
        radius=line_h // 2, fill=(15, 23, 42, 200))
    draw.rounded_rectangle(
        [pad + int(size * 0.08), line_y_top + int(size * 0.07),
         size - pad - int(size * 0.10), line_y_top + int(size * 0.07) + line_h],
        radius=line_h // 2, fill=(15, 23, 42, 200))
    draw.rounded_rectangle(
        [pad + int(size * 0.08), line_y_bot,
         size - pad - int(size * 0.30), line_y_bot + line_h],
        radius=line_h // 2, fill=(15, 23, 42, 200))

    # M の文字
    try:
        font_path = None
        for cand in [
            "C:/Windows/Fonts/YuGothB.ttc",
            "C:/Windows/Fonts/meiryob.ttc",
            "C:/Windows/Fonts/Arial.ttf",
        ]:
            if os.path.exists(cand):
                font_path = cand
                break
        font = ImageFont.truetype(font_path, int(size * 0.18)) if font_path else ImageFont.load_default()
    except Exception:
        font = ImageFont.load_default()

    text = "M"
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = (size - tw) / 2 - bbox[0]
    ty = bar_y + (bar_h - th) / 2 - bbox[1]
    draw.text((tx, ty), text, fill=(15, 23, 42), font=font)

    return img


def main():
    out_specs = [
        ("icon-192.png", 192, False),
        ("icon-512.png", 512, False),
        ("icon-maskable-512.png", 512, True),
        ("apple-touch-icon.png", 180, False),
    ]
    for name, size, maskable in out_specs:
        img = draw_icon(size, maskable=maskable)
        path = os.path.join(OUT_DIR, name)
        img.save(path, "PNG", optimize=True)
        print(f"wrote: {path}  ({size}x{size})")


if __name__ == "__main__":
    main()
