"""Exploración: planilla del REM (BCRA) y datos mensuales de la deuda (Secretaría de Finanzas)."""
from __future__ import annotations

import io
import re
import time
from pathlib import Path

import pandas as pd
import requests

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"}
REM = "https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/informes/relevamiento-expectativas-mercado-tablas-{a}-{m:02d}.xlsx"
DEUDA = "https://www.argentina.gob.ar/datos-mensuales-de-la-deuda/datos"
DEUDA2 = "https://www.argentina.gob.ar/economia/finanzas/datos-mensuales-de-la-deuda"


def volcar_xlsx(contenido: bytes, filtro=None, filas=60) -> str:
    out = []
    xl = pd.ExcelFile(io.BytesIO(contenido))
    out.append(f"hojas: {xl.sheet_names}")
    for h in xl.sheet_names:
        df = xl.parse(h, header=None)
        out.append(f"--- hoja {h} {df.shape}")
        if filtro:
            m = df.astype(str).apply(lambda c: c.str.contains(filtro, case=False, regex=True)).any(axis=1)
            sel = df[m]
            out.append(f"  filas que cumplen el filtro: {len(sel)}")
            out.append(sel.head(filas).to_string(max_colwidth=60)[:12000])
            # encabezados
            out.append(df.head(12).to_string(max_colwidth=40)[:4000])
        else:
            out.append(df.head(filas).to_string(max_colwidth=50)[:15000])
    return "\n".join(out)


def etiquetas(contenido: bytes) -> str:
    import traceback
    out = []
    xl = pd.ExcelFile(io.BytesIO(contenido))
    for h in xl.sheet_names[1:]:
        try:
            df = xl.parse(h, header=None)
            out.append(f"--- hoja {h} {df.shape}")
            for i in range(len(df)):
                fila = [str(x) for x in df.iloc[i, :3].tolist()] + [str(df.iloc[i, -1])]
                if any(x != "nan" for x in fila):
                    out.append(f"{i}: " + " | ".join(x[:90] for x in fila))
        except Exception:
            out.append(traceback.format_exc())
    return "\n".join(out)


def main() -> None:
    out = []
    try:
        x = requests.get("https://www.argentina.gob.ar/sites/default/files/boletin_mensual_31_10_2026.xlsx", headers=UA, timeout=(30, 120))
        out.append(etiquetas(x.content))
    except Exception as e:
        out.append(f"deuda ERROR {e}")
    Path(__file__).resolve().parents[1].joinpath("data", "sondeo_cobertura.txt").write_text("\n\n".join(out), encoding="utf-8")
    return
    for a, m in [(2026, 11), (2026, 10)]:
        u = REM.format(a=a, m=m)
        try:
            r = requests.get(u, headers=UA, timeout=(30, 90))
            out.append(f"== {u}\n  HTTP {r.status_code} {len(r.content)}")
            if r.ok and r.content[:2] == b"PK":
                out.append(volcar_xlsx(r.content))
                break
        except Exception as e:
            out.append(f"== {u} ERROR {e}")
    for u in [DEUDA, DEUDA2]:
        try:
            r = requests.get(u, headers=UA, timeout=(30, 90))
            links = sorted(set(re.findall(r'href="([^"]+\.(?:xlsx|xls|csv|zip))"', r.text)))
            out.append(f"== {u}\n  HTTP {r.status_code} {len(r.content)} enlaces: {links[:40]}")
            for l in links[:3]:
                url = l if l.startswith("http") else "https://www.argentina.gob.ar" + l
                x = requests.get(url, headers=UA, timeout=(30, 120))
                out.append(f"  -- {url} HTTP {x.status_code} {len(x.content)}")
                if x.ok and x.content[:2] == b"PK":
                    out.append(volcar_xlsx(x.content, filtro=r"VINCULAD|LINKED|D[ÓO]LAR ESTADOUNIDENSE", filas=80))
        except Exception as e:
            out.append(f"== {u} ERROR {e}")
    salida = Path(__file__).resolve().parents[1] / "data" / "sondeo_cobertura.txt"
    salida.write_text("\n\n".join(out), encoding="utf-8")
    print("\n\n".join(out)[:5000])


if __name__ == "__main__":
    main()
