"""Exploración: ¿responden desde GitHub las fuentes de cobertura cambiaria?

- BCRA: planilla de Reservas Internacionales y Liquidez en Moneda Extranjera (ítem IV.1.b, posición en futuros).
- A3 Mercados: API de precios de cierre (interés abierto de los futuros de dólar).
- Secretaría de Finanzas: comunicados de licitaciones (valor en circulación de los dólar linked).
"""
from __future__ import annotations

import io
import time
from pathlib import Path

import requests

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"}
PLANILLAS = ["https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/temp1026.pdf",
             "https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/temp0926.pdf",
             "https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/temp1025.pdf"]
A3 = "https://apicem.matbarofex.com.ar/api/v2/closing-prices"
FINANZAS = "https://www.argentina.gob.ar/economia/finanzas/noticias"


def probar(nombre, f, out):
    t = time.time()
    try:
        out.append(f"== {nombre}\n{f()}\n  ({time.time() - t:.0f}s)")
    except Exception as e:
        out.append(f"== {nombre}\n  ERROR {type(e).__name__}: {e} ({time.time() - t:.0f}s)")


def planilla(url):
    r = requests.get(url, headers=UA, timeout=(30, 90))
    texto = ""
    if r.ok and r.content[:4] == b"%PDF":
        from pypdf import PdfReader
        texto = "\n".join(p.extract_text() or "" for p in PdfReader(io.BytesIO(r.content)).pages)
        i = texto.find("liquidados por otros medios")
        texto = texto[max(0, i - 200): i + 900] if i >= 0 else texto[:1500]
    return f"  HTTP {r.status_code} {len(r.content)} bytes\n{texto}"


def a3():
    r = requests.get(A3, headers=UA, timeout=(30, 90), params={
        "product": "DLR", "segment": "Monedas", "type": "FUT", "excludeEmptyVol": "false",
        "from": "2026-11-25", "to": "2026-12-04", "page": 1, "pageSize": 50, "_ds": 1})
    return f"  HTTP {r.status_code} {len(r.content)} bytes\n  {r.text[:1500]}"


def finanzas():
    r = requests.get(FINANZAS, headers=UA, timeout=(30, 90))
    return f"  HTTP {r.status_code} {len(r.content)} bytes"


def main() -> None:
    out = []
    for u in PLANILLAS:
        probar(u, lambda u=u: planilla(u), out)
    probar("A3 Mercados, precios de cierre DLR", a3, out)
    probar("Secretaría de Finanzas, noticias", finanzas, out)
    salida = Path(__file__).resolve().parents[1] / "data" / "sondeo_cobertura.txt"
    salida.write_text("\n\n".join(out), encoding="utf-8")
    print("\n\n".join(out))


if __name__ == "__main__":
    main()
