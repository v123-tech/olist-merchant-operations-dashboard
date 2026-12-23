"""Optional output QA: python scripts/check_pdf.py <Poppler-rendered-png>."""
from pathlib import Path
import hashlib
import json
import sys

from PIL import Image
from pypdf import PdfReader
import zxingcpp

site = "https://v123-tech.github.io/olist-merchant-operations-dashboard/"
file = Path(__file__).resolve().parents[1] / "docs" / "miaodian.pdf"
pdf = PdfReader(file)
assert len(pdf.pages) == 1 and not pdf.is_encrypted
page = pdf.pages[0]
width, height = map(float, (page.mediabox.width, page.mediabox.height))
assert abs(width - 595.28) < 1 and abs(height - 841.89) < 1
links = [entry.get_object()["/A"]["/URI"] for entry in page["/Annots"]]
assert site in links and site+"#orders/1" in links and site+"#mine" in links and all(u.startswith("https://") for u in links)
text = "".join(page.extract_text().split())
for token in ("瞄店", "电商订单排查", "99,441", "24周", "227单", "262单", "35笔", "0319-330",
              "37.5天", "我的清单", "交接表", "历史", "Olist", "人工与AI协作"):
    assert token in text, token
assert not any(s in text for s in ("商衡", "V3", "ShopPeek", "file://"))
with Image.open(sys.argv[1]) as img:
    codes = [c.text for c in zxingcpp.read_barcodes(img)]
assert codes == [site], codes
print(json.dumps(dict(pages=len(pdf.pages),points=[width, height],links=links,
                      qr=codes[0],sha256=hashlib.sha256(file.read_bytes()).hexdigest()), indent=2))
