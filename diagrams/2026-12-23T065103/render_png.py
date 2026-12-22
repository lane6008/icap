"""把 diagrams/<时间戳>/diagram.svg 渲染为 PNG（playwright + 本机 Edge，无外部下载）。"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

src = Path(sys.argv[1]).resolve()
out = Path(sys.argv[2]).resolve()
scale = float(sys.argv[3]) if len(sys.argv) > 3 else 2.0
html = src.as_uri()
head = src.read_text(encoding="utf8")[:400]
import re
mw = int(re.search(r'width="(\d+)"', head).group(1))
mh = int(re.search(r'height="(\d+)"', head).group(1))
with sync_playwright() as p:
    b = p.chromium.launch(channel="msedge")
    pg = b.new_page(viewport={"width": mw, "height": mh}, device_scale_factor=scale)
    pg.goto(html)
    pg.wait_for_timeout(900)
    box = pg.query_selector("svg").bounding_box()
    pg.screenshot(path=str(out), clip={"x": 0, "y": 0, "width": box["width"], "height": box["height"]}, omit_background=False)
    b.close()
print(f"PNG {out} {box['width']}x{box['height']} expect={mw}x{mh} scale={scale} bytes={out.stat().st_size}")
