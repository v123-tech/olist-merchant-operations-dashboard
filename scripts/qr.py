"""Rebuild the optional print QR. The app itself never loads a QR service."""
from pathlib import Path
from reportlab.graphics.barcode import qrencoder

url = 'https://v123-tech.github.io/olist-merchant-operations-dashboard/'
qr = qrencoder.QRCode(None, qrencoder.QRErrorCorrectLevel.M)
qr.addData(url)
qr.make()
n = qr.getModuleCount()
# Four clear modules on all sides for scanning a print or screenshot.
runs = []
for y in range(n):
    x = 0
    while x < n:
        if not qr.isDark(y, x):
            x += 1
            continue
        start = x
        while x < n and qr.isDark(y, x):
            x += 1
        runs.append(f'M{start+4} {y+4}h{x-start}v1H{start+4}Z')
svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n+8} {n+8}" '
       f'shape-rendering="crispEdges"><title>{url}</title>'
       '<rect width="100%" height="100%" fill="#fff"/>'
       f'<path fill="#10273e" d="{"".join(runs)}"/></svg>\n')
root = Path(__file__).resolve().parents[1] / 'portfolio'
root.mkdir(exist_ok=True)
(root / 'qr.svg').write_bytes(svg.encode())
