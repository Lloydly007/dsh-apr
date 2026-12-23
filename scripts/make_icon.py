"""Generate the original dsh-apr plugin icon (no third-party artwork)."""
from pathlib import Path
from PIL import Image, ImageDraw

S = 4
W = 180 * S
img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# Rounded dark slate tile with a subtle vertical gradient.
grad = Image.new("RGB", (W, W), (0, 0, 0))
gd = ImageDraw.Draw(grad)
for y in range(W):
    t = y / max(1, W - 1)
    r = int(15 + (22 - 15) * t)
    g = int(26 + (40 - 26) * t)
    b = int(48 + (68 - 48) * t)
    gd.line([(0, y), (W, y)], fill=(r, g, b))
mask = Image.new("L", (W, W), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([0, 0, W - 1, W - 1], radius=40 * S, fill=255)
img.paste(grad, (0, 0), mask)
d = ImageDraw.Draw(img)
d.rounded_rectangle([2 * S, 2 * S, W - 2 * S - 1, W - 2 * S - 1], radius=38 * S, outline=(120, 160, 210, 70), width=2 * S)

# Three production stages connected by a pipeline, ending in an accepted check.
mint = (94, 234, 212, 255)
coral = (255, 138, 101, 255)
white = (244, 248, 255, 255)
line = (148, 185, 225, 180)
cy = 84 * S
xs = [45 * S, 90 * S, 135 * S]
# connectors
d.line([(xs[0] + 13 * S, cy), (xs[1] - 16 * S, cy)], fill=line, width=5 * S)
d.line([(xs[1] + 16 * S, cy), (xs[2] - 13 * S, cy)], fill=line, width=5 * S)
# left node: pending/running pill-like circle
d.ellipse([xs[0] - 15 * S, cy - 15 * S, xs[0] + 15 * S, cy + 15 * S], fill=mint)
d.ellipse([xs[0] - 6 * S, cy - 6 * S, xs[0] + 6 * S, cy + 6 * S], fill=(15, 38, 52, 255))
# center node: worker slot (rounded square)
d.rounded_rectangle([xs[1] - 17 * S, cy - 17 * S, xs[1] + 17 * S, cy + 17 * S], radius=9 * S, fill=(23, 45, 72, 255), outline=white, width=4 * S)
d.line([(xs[1] - 7 * S, cy), (xs[1] - 1 * S, cy + 6 * S), (xs[1] + 9 * S, cy - 7 * S)], fill=mint, width=4 * S, joint="curve")
# right node: accepted output (coral ring + check)
d.ellipse([xs[2] - 16 * S, cy - 16 * S, xs[2] + 16 * S, cy + 16 * S], fill=(36, 28, 36, 255), outline=coral, width=5 * S)
d.line([(xs[2] - 7 * S, cy + 1 * S), (xs[2] - 1 * S, cy + 7 * S), (xs[2] + 8 * S, cy - 6 * S)], fill=white, width=4 * S, joint="curve")

# Durable state bars under the pipeline (an audit ledger).
d.rounded_rectangle([34 * S, 122 * S, 146 * S, 132 * S], radius=5 * S, fill=(40, 63, 92, 255))
d.rounded_rectangle([34 * S, 122 * S, 92 * S, 132 * S], radius=5 * S, fill=mint)
d.rounded_rectangle([100 * S, 122 * S, 122 * S, 132 * S], radius=5 * S, fill=(251, 191, 36, 255))
d.rounded_rectangle([130 * S, 122 * S, 146 * S, 132 * S], radius=5 * S, fill=coral)

final = img.resize((180, 180), Image.Resampling.LANCZOS)
out = Path("assets/icon-180.png")
out.parent.mkdir(parents=True, exist_ok=True)
final.save(out, "PNG", optimize=True)
print(out, out.stat().st_size, final.size)
