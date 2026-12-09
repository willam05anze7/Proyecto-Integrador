from textwrap import wrap

from app.schemas.notification_reports import ReportResult


def export_pdf(title: str, report: ReportResult) -> bytes:
    lines = [
        "AutoRuta · " + title,
        f"Sucursal {report.branch} · {report.start} a {report.end} (fin exclusivo)",
        f"Generado: {report.generated_at.isoformat()}",
    ]
    if report.partial:
        lines.append("Información parcial:")
        lines.extend(item for item in report.unavailable)
    for group in report.groups:
        lines.extend(("", group.name))
        for row in group.rows:
            value = "Sin verificar" if row.value is None else row.value
            lines.append(f"{row.label}: {value} {row.detail or ''}".rstrip())
    physical = [part for line in lines for part in (wrap(" ".join(line.split()), width=92) or [""])]
    pages = [physical[index:index + 46] for index in range(0, len(physical), 46)]
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b"", b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"]
    page_refs = []
    for page in pages:
        page_number = len(objects) + 1
        page_refs.append(f"{page_number} 0 R")
        content = ["BT /F 10 Tf 14 TL 48 780 Td"]
        for line in page:
            # Hex strings keep arbitrary report text out of PDF syntax.
            content.append("<" + line.encode("cp1252", errors="replace").hex() + "> Tj T*")
        stream = ("\n".join(content) + "\nET").encode("ascii")
        objects.append((f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
                        f"/Resources << /Font << /F 3 0 R >> >> /Contents {page_number + 1} 0 R >>").encode("ascii"))
        objects.append(f"<< /Length {len(stream)} >>\nstream\n".encode("ascii") + stream + b"\nendstream")
    objects[1] = f"<< /Type /Pages /Count {len(pages)} /Kids [{' '.join(page_refs)}] >>".encode("ascii")
    result = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for number, body in enumerate(objects, 1):
        offsets.append(len(result))
        result.extend(f"{number} 0 obj\n".encode("ascii") + body + b"\nendobj\n")
    start = len(result)
    result.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode("ascii"))
    for offset in offsets[1:]:
        result.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    result.extend(f"trailer << /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode("ascii"))
    return bytes(result)
