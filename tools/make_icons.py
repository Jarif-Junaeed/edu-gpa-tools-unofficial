"""Generate simple PNG icons (green rounded square + white bar chart). Pure stdlib."""
import struct, zlib, sys, pathlib

def rrect_cov(px, py, size, r):
    # 1 if inside rounded square
    if px < 0 or py < 0 or px > size or py > size: return 0
    cx = min(max(px, r), size - r); cy = min(max(py, r), size - r)
    return 1 if (px - cx) ** 2 + (py - cy) ** 2 <= r * r else 0

def render(size):
    S = 4  # supersample
    r = size * 0.22
    bars = [(0.24, 0.52), (0.44, 0.38), (0.64, 0.24)]  # (x0, top) as fractions
    bw, base = 0.16, 0.78
    rows = []
    for y in range(size):
        row = bytearray()
        for x in range(size):
            a = bg = fg = 0
            for sy in range(S):
                for sx in range(S):
                    px = x + (sx + .5) / S; py = y + (sy + .5) / S
                    if rrect_cov(px, py, size, r):
                        a += 1
                        for x0, top in bars:
                            if x0 * size <= px <= (x0 + bw) * size and top * size <= py <= base * size:
                                fg += 1; break
            n = S * S
            cov = a / n
            if cov == 0:
                row += bytes((0, 0, 0, 0)); continue
            f = fg / a
            R = int(46 * (1 - f) + 255 * f); G = int(125 * (1 - f) + 255 * f); B = int(50 * (1 - f) + 255 * f)
            row += bytes((R, G, B, int(255 * cov)))
        rows.append(b"\x00" + bytes(row))
    raw = b"".join(rows)
    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")

out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
for s in (16, 32, 48, 128):
    (out / f"icon{s}.png").write_bytes(render(s))
print("icons written")
