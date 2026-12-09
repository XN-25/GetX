"""Generate a 1024x1024 squircle version of the GetX app icon.

Mask: superellipse |x|^n + |y|^n <= 1 with n = 5.0 (the classic iOS-style
squircle, equivalent to a ~22% smooth-corner rounded square), rendered at
4x supersampling and downscaled for antialiased transparent corners.
"""
from PIL import Image
import math

N = 5.0          # superellipse exponent: higher = boxier; 5 ~ iOS squircle
SUPER = 4        # supersampling factor for clean corner AA
SIZE = 1024

src = Image.open('app-icon.png').convert('RGBA')
if src.size != (SIZE, SIZE):
    src = src.resize((SIZE, SIZE), Image.LANCZOS)

# Render the mask at 4x, binary, then downscale -> smooth alpha edges.
big = SIZE * SUPER
mask = Image.new('L', (big, big), 0)
px = mask.load()
half = big / 2.0
for y in range(big):
    ny = (y - half) / half
    ny2 = abs(ny) ** N
    for x in range(big):
        nx = (x - half) / half
        if nx ** 0 == 0 and nx == 0:
            inside = ny2 <= 1.0
        else:
            inside = (abs(nx) ** N + ny2) <= 1.0
        if inside:
            px[x, y] = 255

mask = mask.resize((SIZE, SIZE), Image.LANCZOS)

out = src.copy()
out.putalpha(mask)
out.save('src-tauri/icons/app-icon-squircle.png')

# Sanity: corners transparent, center opaque.
a = out.load()
print('corner alpha (0,0):', a[0, 0][3], ' center alpha:', a[SIZE // 2, SIZE // 2][3])
print('saved src-tauri/icons/app-icon-squircle.png', out.size)
