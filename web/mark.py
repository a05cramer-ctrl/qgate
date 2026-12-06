"""The QUANTUM GATE mark as a pixel grid (12 x 14 cells): a stepped archway, white at the crown
fading to grey at the feet, a lime QTC block floating in the opening, a lime floor glow.
One source for mark.svg, the inline nav/intro mark and og.jpg."""
LIME = '#CEFD48'
BG = '#070707'
ARCH = {  # row -> list of (from, to) column runs
    0: [(4, 7)], 1: [(3, 8)], 2: [(2, 4), (7, 9)], 3: [(1, 3), (8, 10)], 4: [(1, 2), (9, 10)],
    5: [(0, 2), (9, 11)], 6: [(0, 1), (10, 11)], 7: [(0, 1), (10, 11)], 8: [(0, 1), (10, 11)],
    9: [(0, 1), (10, 11)], 10: [(0, 1), (10, 11)], 11: [(0, 1), (10, 11)],
}
BLOCK = [(5, 6), (6, 6), (5, 7), (6, 7)]  # the lime QTC block
W, H = 12, 14

def mix(a, b, t):
    a = [int(a[i:i + 2], 16) for i in (1, 3, 5)]; b = [int(b[i:i + 2], 16) for i in (1, 3, 5)]
    return '#' + ''.join(f'{round(a[i] + (b[i] - a[i]) * t):02X}' for i in range(3))

def cells():
    """[(x, y, colour, kind)] kind: a = arch, b = block, f = floor"""
    out = []
    for y, runs in ARCH.items():
        col = mix('#FFFFFF', '#6B6E75', y / 11)
        for a, b in runs:
            for x in range(a, b + 1):
                out.append((x, y, col, 'a'))
    for x, y in BLOCK:
        out.append((x, y, LIME, 'b'))
    for x in range(2, 10):
        out.append((x, 12, mix(BG, LIME, 0.5 if 3 <= x <= 8 else 0.28), 'f'))
    for x in range(3, 9):
        out.append((x, 13, mix(BG, LIME, 0.2 if 4 <= x <= 7 else 0.1), 'f'))
    return out

def svg(unit=10, pad=0, bg=None, glow=True):
    w, h = W * unit + 2 * pad, H * unit + 2 * pad
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" shape-rendering="crispEdges">']
    if bg:
        parts.append(f'<rect width="{w}" height="{h}" fill="{bg}"/>')
    for x, y, c, k in cells():
        parts.append(f'<rect x="{pad + x * unit}" y="{pad + y * unit}" width="{unit}" height="{unit}" fill="{c}"/>')
    parts.append('</svg>')
    return ''.join(parts)
