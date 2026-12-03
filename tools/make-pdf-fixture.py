# Makes test/fixtures/datasheet.pdf: a three-page datasheet for read_pdf_pages (#151). Page 1 is
# text; page 2 a package drawing (a body outline, leads, dimension lines and numbers); page 3 the
# recommended land pattern. Plain PDF 1.4 written by hand, so no libraries are needed.
# Usage: python3 tools/make-pdf-fixture.py
import os

pages = [
    """BT /F1 20 Tf 60 760 Td (TST1234 Example Regulator) Tj ET
BT /F1 12 Tf 60 730 Td (Features: 1 A output, 2.5 V to 5.5 V input, SOT-23-5 package.) Tj ET
BT /F1 12 Tf 60 712 Td (Applications: battery powered devices.) Tj ET""",
    """BT /F1 16 Tf 60 760 Td (Package Dimensions: SOT-23-5) Tj ET
2 w 200 450 m 400 450 l 400 600 l 200 600 l h S
1 w 230 600 m 230 640 l 300 600 m 300 640 l 370 600 m 370 640 l S
1 w 230 450 m 230 410 l 370 450 m 370 410 l S
0.5 w 200 680 m 400 680 l S 200 670 m 200 690 l 400 670 m 400 690 l S
BT /F1 11 Tf 275 688 Td (2.90) Tj ET
0.5 w 440 450 m 440 600 l S 430 450 m 450 450 l 430 600 m 450 600 l S
BT /F1 11 Tf 448 520 Td (1.60) Tj ET
BT /F1 10 Tf 60 380 Td (All dimensions in mm. Lead pitch 0.95, lead width 0.40.) Tj ET""",
    """BT /F1 16 Tf 60 760 Td (Recommended Land Pattern) Tj ET
1 w 220 500 m 260 500 l 260 560 l 220 560 l h S 340 500 m 380 500 l 380 560 l 340 560 l h S
BT /F1 11 Tf 250 580 Td (0.95) Tj ET BT /F1 11 Tf 400 525 Td (1.10 x 0.60) Tj ET""",
]

objs = ['<< /Type /Catalog /Pages 2 0 R >>', None, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
kids = []
for content in pages:
    data = content.encode('latin-1')
    objs.append(f'<< /Length {len(data)} >>\nstream\n{content}\nendstream')
    c = len(objs)
    objs.append(f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {c} 0 R >>')
    kids.append(len(objs))
objs[1] = f"<< /Type /Pages /Kids [{' '.join(f'{k} 0 R' for k in kids)}] /Count {len(kids)} >>"

out, offs = bytearray(b'%PDF-1.4\n'), []
for i, o in enumerate(objs, 1):
    offs.append(len(out))
    out += f'{i} 0 obj\n{o}\nendobj\n'.encode('latin-1')
x = len(out)
out += f'xref\n0 {len(objs) + 1}\n0000000000 65535 f \n'.encode()
for o in offs:
    out += f'{o:010d} 00000 n \n'.encode()
out += f'trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n'.encode()
path = os.path.join(os.path.dirname(__file__), '..', 'test', 'fixtures', 'datasheet.pdf')
open(path, 'wb').write(out)
print(path, len(out), 'bytes')
