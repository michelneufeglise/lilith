# Arranges the raw captures from scripts/screenshots.cjs into the README's screenshots.
# Usage: python3 scripts/compose-screenshots.py   (needs Pillow)
from pathlib import Path
from PIL import Image

shots = Path(__file__).resolve().parent.parent / 'docs/screenshots'
raw = shots / 'raw'

# Eight of her moods, four by two, on her paper.
names = ['curious', 'amused', 'surprised', 'thinking', 'sad', 'angry', 'sly', 'awestruck']
cells = [Image.open(raw / f'mood-{n}.png').convert('RGB') for n in names]
w, h = cells[0].size
grid = Image.new('RGB', (w * 4, h * 2), cells[0].getpixel((4, 4)))
for i, c in enumerate(cells):
    grid.paste(c, ((i % 4) * w, (i // 4) * h))
grid = grid.resize((grid.width // 2, grid.height // 2), Image.LANCZOS)
grid.save(shots / 'moods.jpg', quality=86, optimize=True)

for name in ['panel', 'window']:
    Image.open(raw / f'{name}.png').convert('RGB').save(shots / f'{name}.jpg', quality=86, optimize=True)
print('done')
