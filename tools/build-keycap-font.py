"""Build the keycap legend fonts from Routed Gothic.

    pip install fonttools brotli
    python tools/build-keycap-font.py <folder with the Routed Gothic TTFs>

The TTFs (routed-gothic.ttf, -narrow and -wide) are from
https://github.com/dse/routed-gothic. The result goes in src/ui/keyboard/fonts/
with the licence, which the source font carries in its name table.

Routed Gothic is a Reserved Font Name under the SIL Open Font License, so these
changed copies are called ZX84 Keycap. What is changed:
  - only the characters on the keyboards that use it are kept. The arrows are
    left out so the stylesheet's next font draws them;
  - the figure 1 has a flag, as on the caps. The plain bar it had is `ss01`;
  - a slashed zero is added as the `zero` feature.
"""
import math
import os
import sys

from fontTools import subset
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

FAMILY = 'ZX84 Keycap'
KEEP = ''.join(map(chr, range(0x20, 0x7F))) + '£¦÷−•'
FEATURES = 'feature zero { sub zero by Oslash; } zero; feature ss01 { sub one by one.plain; } ss01;'


def stroke(pen, x0, y0, x1, y1, r, steps=10):
    """A round-ended line, wound the way TrueType fills."""
    a = math.atan2(y1 - y0, x1 - x0)
    points = []
    for cx, cy, start in ((x1, y1, a - math.pi / 2), (x0, y0, a + math.pi / 2)):
        for i in range(steps + 1):
            t = start + math.pi * i / steps
            points.append((round(cx + r * math.cos(t)), round(cy + r * math.sin(t))))
    points.reverse()
    pen.moveTo(points[0])
    for p in points[1:]:
        pen.lineTo(p)
    pen.closePath()


def flag_the_one(font, scale):
    """Keep the plain 1 as one.plain and give the usual one a flag."""
    glyf, hmtx = font['glyf'], font['hmtx']
    bounds = BoundsPen(font.getGlyphSet())
    font.getGlyphSet()['one'].draw(bounds)
    x0, y0, x1, y1 = bounds.bounds
    r = (x1 - x0) / 2
    advance, bearing = hmtx['one']
    glyf['one.plain'] = glyf['one']
    hmtx['one.plain'] = (advance, bearing)

    stem, reach = (x0 + x1) / 2 + 35 * scale, 150 * scale
    pen = TTGlyphPen(None)
    stroke(pen, stem, y0 + r, stem, y1 - r, r)
    stroke(pen, stem - reach, y1 - r - 125, stem, y1 - r, r)
    glyf['one'] = pen.glyph()
    hmtx['one'] = (round(advance + reach), round(stem - reach - r))


def build(source, target, suffix, scale):
    font = TTFont(os.path.join(source, f'routed-gothic{suffix}.ttf'))
    licence = font['name'].getDebugName(0)
    flag_the_one(font, scale)
    addOpenTypeFeaturesFromString(font, FEATURES)

    options = subset.Options()
    options.hinting = False
    options.layout_features = ['*']
    options.name_IDs = [0, 1, 2, 3, 4, 6]
    subsetter = subset.Subsetter(options)
    subsetter.populate(text=KEEP)
    subsetter.subset(font)

    # The whole licence is far bigger than it needs to be in each download; the
    # copyright line and the licence's address stay, and OFL.txt has the rest.
    notice = licence.split('\n\n')[0].replace('\n', ' ')
    name = FAMILY + suffix.replace('-', ' ').title()
    values = {0: notice, 1: name, 3: name, 4: name, 6: name.replace(' ', '')}
    for record in font['name'].names:
        record.string = values.get(record.nameID, record.toUnicode())
    font['name'].setName('SIL Open Font License, Version 1.1', 13, 3, 1, 0x409)
    font['name'].setName('https://openfontlicense.org', 14, 3, 1, 0x409)

    font.flavor = 'woff2'
    path = os.path.join(target, f'keycap{suffix}.woff2')
    font.save(path)
    print(f'{path}: {os.path.getsize(path)} bytes, {len(font.getGlyphOrder())} glyphs')
    return licence


def main():
    target = os.path.join(os.path.dirname(__file__), '..', 'src', 'ui', 'keyboard', 'fonts')
    os.makedirs(target, exist_ok=True)
    for suffix, scale in (('', 1), ('-narrow', 0.8), ('-wide', 1)):
        licence = build(sys.argv[1], target, suffix, scale)
    with open(os.path.join(target, 'OFL.txt'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(licence.strip() + '\n')


main()
