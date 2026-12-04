"""Exploración: texto (pdfplumber) del ítem IV.1.b de la planilla de reservas del BCRA."""
from __future__ import annotations

import io
from pathlib import Path

import requests

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"}
URLS = ["https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/temp{mm}{yy}.pdf",
        "https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/temp{mm}{yyyy}.pdf"]
MESES = ["2011-11", "2013-12", "2015-11", "2016-07", "2019-06", "2022-07", "2025-09", "2026-09", "2026-10", "2026-11"]


def main() -> None:
    import pdfplumber
    out = []
    for mes in MESES:
        for p in URLS:
            u = p.format(mm=mes[5:], yy=mes[2:4], yyyy=mes[:4])
            try:
                r = requests.get(u, headers=UA, timeout=(30, 90))
            except Exception as e:
                out.append(f"== {mes} {u} ERROR {e}")
                continue
            out.append(f"== {mes} {u} HTTP {r.status_code} {len(r.content)}")
            if r.ok and r.content[:4] == b"%PDF":
                with pdfplumber.open(io.BytesIO(r.content)) as pdf:
                    t = "\n".join((pg.extract_text() or "") for pg in pdf.pages)
                i = t.find("liquidados por otros medios")
                k = t.find("final del per")
                out.append("FECHA: " + t[max(0, k - 50):k + 120].replace("\n", " / "))
                out.append(t[max(0, i - 400):i + 900] if i >= 0 else "SIN ITEM\n" + t[:800])
                break
    Path(__file__).resolve().parents[1].joinpath("data", "sondeo_cobertura.txt").write_text("\n\n".join(out), encoding="utf-8")


if __name__ == "__main__":
    main()
