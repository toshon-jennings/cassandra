#!/usr/bin/env python3
"""Render the cassandra GitHub social preview (1280x640 PNG).

Editable source for docs/og-image.png. Re-run after changing copy or colours:
    python3 docs/og-image/render.py
"""
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 1280, 640
OUT = Path(__file__).resolve().parent.parent / "og-image.png"
ROOT = Path(__file__).resolve().parents[2]
MONO = "/System/Library/Fonts/SFNSMono.ttf"
SANS = "/System/Library/Fonts/SFNS.ttf"
SERIF = "/System/Library/Fonts/NewYork.ttf"
COND = "/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf"
DIN = "/System/Library/Fonts/Supplemental/DIN Alternate Bold.ttf"
EMOJI = "/System/Library/Fonts/Apple Color Emoji.ttc"


def font(size, weight="Regular", path=MONO):
    f = ImageFont.truetype(path, size)
    if weight:
        try:
            f.set_variation_by_name(weight)
        except Exception:
            pass
    return f


def tint(c):
    c = c.lstrip("#")
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))


def tw(d, s, f):
    return d.textlength(s, font=f)


def rr(d, box, r, fill=None, outline=None, width=1):
    d.rounded_rectangle(box, radius=r, fill=fill, outline=outline, width=width)


def wrap(d, text, f, maxw):
    words, lines, cur = text.split(), [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if tw(d, trial, f) <= maxw or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def paste_rgba(img, path, box, mode="fit", radius=0):
    im = Image.open(path).convert("RGBA")
    bx1, by1, bx2, by2 = box
    bw, bh = bx2 - bx1, by2 - by1
    if mode == "stretch":
        im = im.resize((bw, bh), Image.LANCZOS)
    else:
        s = min(bw / im.width, bh / im.height)
        im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
        bx1 += (bw - im.width) // 2
        by1 += (bh - im.height) // 2
    if radius:
        mask = Image.new("L", im.size, 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, im.width - 1, im.height - 1), radius=radius, fill=255)
        im.putalpha(mask)
    img.paste(im, (int(bx1), int(by1)), im)
    return (int(bx1), int(by1), int(bx1 + im.width), int(by1 + im.height))


def save(img):
    OUT.parent.mkdir(parents=True, exist_ok=True)
    img.save(OUT, "PNG", optimize=True)
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes, {W}x{H})")


_TMP = ImageDraw.Draw(Image.new("RGB", (1, 1)))


def fit_font(text, maxw, size, weight="Heavy", path=MONO):
    while size > 12:
        f = font(size, weight, path)
        if _TMP.textlength(text, font=f) <= maxw:
            return f
        size -= 2
    return font(size, weight, path)


def shade(c, factor):
    r, g, b = tint(c)
    return tuple(max(0, min(255, round(v * factor))) for v in (r, g, b))


def tracked(d, xy, text, f, fill, spacing=2):
    x, y = xy
    for ch in text:
        d.text((x, y), ch, font=f, fill=fill)
        x += d.textlength(ch, font=f) + spacing
    return x


def bez(p0, p1, p2, n=28):
    pts = []
    for i in range(n + 1):
        t = i / n
        pts.append((
            (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0],
            (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1],
        ))
    return pts


def dashed(d, pts, fill, width=2, dash=10, gap=7):
    dist = 0.0
    on = True
    for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
        seg = math.hypot(x2 - x1, y2 - y1)
        if seg == 0:
            continue
        ux, uy = (x2 - x1) / seg, (y2 - y1) / seg
        pos = 0.0
        while pos < seg:
            step = min((dash if on else gap) - dist, seg - pos)
            if on:
                d.line((x1 + ux * pos, y1 + uy * pos, x1 + ux * (pos + step), y1 + uy * (pos + step)), fill=fill, width=width)
            pos += step
            dist += step
            if dist >= (dash if on else gap):
                dist = 0.0
                on = not on
def main():
    INK, MUTED, COPPER, CYAN, GOLD = "#E9E4DC", "#9C948A", "#D97757", "#7B9CB8", "#F5D76E"
    img = Image.new("RGB", (W, H), "#0D0C0B")
    d = ImageDraw.Draw(img)

    # soft copper glow behind wordmark
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse((40, 90, 580, 420), fill=(217, 119, 87, 20))
    glow = glow.filter(ImageFilter.GaussianBlur(120))
    img = Image.alpha_composite(img.convert("RGBA"), glow).convert("RGB")
    d = ImageDraw.Draw(img)

    # ---------------- left column ----------------
    logo = Image.open(ROOT / "public/brand/logomark-copper.png").convert("RGBA")
    lh = 66
    lw = round(logo.width * lh / logo.height)
    logo_s = logo.resize((lw, lh), Image.LANCZOS)
    img.paste(logo_s, (58, 38), logo_s)
    tracked(d, (58 + lw + 14, 62), "REAL-TIME OSINT DASHBOARD", font(18, "Semibold"), "#B9AFA3", 2.0)

    word = Image.open(ROOT / "public/brand/wordmark-light.png").convert("RGBA")
    ww = 470
    wh = round(word.height * ww / word.width)
    word_s = word.resize((ww, wh), Image.LANCZOS)
    img.paste(word_s, (56, 128), word_s)
    d = ImageDraw.Draw(img)

    serif = font(34, "Medium", SERIF)
    d.text((64, 256), "The world\u2019s open signals,", font=serif, fill=INK)
    d.text((64, 298), "on one live map.", font=serif, fill=INK)

    sub = font(21, "Regular", SANS)
    y = 360
    for line in wrap(d, "Aviation, maritime, CCTV, seismic, conflict, cyber, weather, and markets \u2014 fused into a single real-time picture.", sub, 490):
        d.text((66, y), line, font=sub, fill="#B5ADA3")
        y += 30

    domains = ["AVIATION", "MARITIME", "CCTV", "SEISMIC", "FIRES", "WEATHER", "SPACE", "CYBER", "CONFLICT", "CRYPTO"]
    px, py = 66, 478
    for k, dom in enumerate(domains):
        f = font(14, "Semibold")
        w = tw(d, dom, f) + 28
        if px + w > 590:
            px, py = 66, py + 38
        rr(d, (px, py, px + w, py + 30), 15, fill="#171412", outline="#2E2822", width=1)
        dot = COPPER if k % 2 == 0 else CYAN
        d.ellipse((px + 9, py + 11, px + 17, py + 19), fill=dot)
        d.text((px + 22, py + 6), dom, font=f, fill="#CFC7BC")
        px += w + 8

    d.text((66, 592), "github.com/toshon-jennings/cassandra", font=font(18), fill="#6F675E")

    # ---------------- right panel ----------------
    px1, py1, px2, py2 = 612, 44, 1220, 596
    pw, ph = px2 - px1, py2 - py1
    panel = Image.new("RGB", (pw, ph), "#11100E")
    pd = ImageDraw.Draw(panel)

    # graticule
    for gx in range(0, pw, 56):
        pd.line((gx, 0, gx, ph), fill="#191713", width=1)
    for gy in range(0, ph, 56):
        pd.line((0, gy, pw, gy), fill="#191713", width=1)

    # abstract land masses
    land = "#1B1814"
    coast = "#2C2620"
    for poly in (
        [(0, 60), (70, 40), (150, 70), (190, 130), (140, 190), (90, 240), (40, 220), (0, 250)],
        [(120, 320), (200, 280), (260, 320), (300, 400), (250, 500), (170, 530), (100, 470)],
        [(330, 40), (470, 20), (560, 70), (608, 150), (608, 260), (540, 300), (470, 250), (420, 180), (350, 130)],
        [(400, 330), (480, 310), (560, 360), (608, 430), (608, 540), (500, 540), (430, 470)],
    ):
        pd.polygon(poly, fill=land)
        pd.line(poly + [poly[0]], fill=coast, width=2)

    # radar rings + sweep
    cx, cy = 338, 236
    for r in (62, 118, 176, 236):
        pd.ellipse((cx - r, cy - r, cx + r, cy + r), outline="#3A2C22", width=2 if r < 200 else 1)
    pd.arc((cx - 176, cy - 176, cx + 176, cy + 176), 300, 338, fill=COPPER, width=3)
    pd.line((cx, cy, cx + 176 * math.cos(math.radians(-30)), cy + 176 * math.sin(math.radians(-30))), fill="#6A4433", width=2)
    pd.ellipse((cx - 6, cy - 6, cx + 6, cy + 6), fill=COPPER)

    # signals
    signs = [
        (cx + 96, cy - 98, COPPER, "plane", "AVIATION"),
        (cx + 148, cy + 52, CYAN, "ship", "MARITIME"),
        (cx - 138, cy + 118, GOLD, "wave", "M 5.8"),
        (cx - 112, cy - 100, "#E0705C", "alert", "CYBER"),
        (cx + 40, cy + 140, "#7B9CB8", "cam", "CCTV"),
        (cx - 176, cy + 24, COPPER, "dot", ""),
        (cx + 12, cy - 150, GOLD, "dot", ""),
    ]
    for sx, sy, col, kind, label in signs:
        pd.ellipse((sx - 17, sy - 17, sx + 17, sy + 17), outline=col, width=1)
        if kind == "plane":
            pd.polygon([(sx, sy - 10), (sx + 9, sy + 8), (sx, sy + 4), (sx - 9, sy + 8)], fill=col)
        elif kind == "ship":
            pd.polygon([(sx - 10, sy), (sx + 10, sy), (sx + 6, sy + 8), (sx - 6, sy + 8)], fill=col)
            pd.line((sx, sy, sx, sy - 11), fill=col, width=2)
            pd.polygon([(sx, sy - 11), (sx + 8, sy - 6), (sx, sy - 2)], fill=col)
        elif kind == "wave":
            pts = [(sx - 12 + k * 3, sy + (6 if k % 2 else -6)) for k in range(9)]
            pd.line(pts, fill=col, width=2)
        elif kind == "alert":
            pd.polygon([(sx, sy - 10), (sx + 10, sy + 8), (sx - 10, sy + 8)], outline=col, width=2)
            pd.line((sx, sy - 3, sx, sy + 3), fill=col, width=2)
        elif kind == "cam":
            pd.rounded_rectangle((sx - 10, sy - 6, sx + 4, sy + 7), radius=2, outline=col, width=2)
            pd.polygon([(sx + 4, sy - 1), (sx + 11, sy - 5), (sx + 11, sy + 6), (sx + 4, sy + 3)], fill=col)
        else:
            pd.ellipse((sx - 3, sy - 3, sx + 3, sy + 3), fill=col)
        if label:
            f = font(13, "Semibold")
            lw = tw(pd, label, f) + 14
            lx = min(max(sx - lw / 2, 8), pw - lw - 8)
            ly = sy - 38 if sy - 38 > 40 else sy + 24
            pd.rounded_rectangle((lx, ly, lx + lw, ly + 22), radius=5, fill="#0E0D0C", outline="#2A2521", width=1)
            pd.text((lx + 7, ly + 4), label, font=f, fill=col)

    # HUD
    pd.ellipse((26, 27, 36, 37), fill=COPPER)
    tracked(pd, (46, 24), "LIVE SIGNAL GRID", font(16, "Semibold"), "#D8CFC4", 1.8)
    pd.text((pw - 26, 25), "12 DOMAINS", font=font(15, "Medium"), fill=MUTED, anchor="ra")

    # bottom signal strip
    pd.rectangle((0, 420, pw, ph), fill="#141210")
    pd.line((0, 420, pw, 420), fill="#2A2521", width=1)
    feed = [
        (COPPER, "AVIATION", "4,812 tracks live"),
        (CYAN, "MARITIME", "AIS vessel stream"),
        (GOLD, "SEISMIC", "M 5.8 event flagged"),
        ("#E0705C", "CYBER", "anomaly detected"),
    ]
    for k, (col, name, detail) in enumerate(feed):
        col_x = 28 + (k % 2) * 292
        row_y = 440 + (k // 2) * 52
        pd.ellipse((col_x, row_y + 6, col_x + 9, row_y + 15), fill=col)
        pd.text((col_x + 20, row_y), name, font=font(17, "Heavy"), fill=col)
        pd.text((col_x + 20, row_y + 22), detail, font=font(16), fill="#9C948A")

    mask = Image.new("L", (pw, ph), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, pw - 1, ph - 1), radius=24, fill=255)
    img.paste(panel, (px1, py1), mask)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((px1, py1, px2 - 1, py2 - 1), radius=24, outline="#2E2822", width=2)
    save(img)


if __name__ == "__main__":
    main()
