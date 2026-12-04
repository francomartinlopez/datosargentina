"""Inflación mensual esperada: mediana del Relevamiento de Expectativas de Mercado (REM) del BCRA.

Planilla «relevamiento-expectativas-mercado-tablas-AAAA-MM.xlsx», hoja «Cuadros de resultados»,
bloque «Precios minoristas (IPC nivel general-Nacional; INDEC)», filas «var. % mensual».
Se usa solo para los meses que el INDEC todavía no publicó (por ejemplo, para llevar a pesos de
hoy una cotización del mes en curso); cuando sale el dato oficial lo reemplaza.
"""
from __future__ import annotations

import io

import pandas as pd
import requests

URL = "https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/informes/relevamiento-expectativas-mercado-tablas-{a}-{m:02d}.xlsx"
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"}


def leer(contenido: bytes) -> pd.Series:
    df = pd.read_excel(io.BytesIO(contenido), sheet_name=0, header=None)
    col = df.astype(str)
    inicio = next(i for i in range(len(df)) if col.iloc[i].str.contains("IPC nivel general", case=False).any())
    out = {}
    for i in range(inicio + 1, min(inicio + 20, len(df))):
        fila = df.iloc[i].tolist()
        textos = [str(x) for x in fila]
        if any("Precios minoristas" in t for t in textos):
            break
        ref = next((j for j, t in enumerate(textos) if t.strip().lower() == "var. % mensual"), None)
        if ref is None:
            continue
        fecha = pd.to_datetime(fila[ref - 1], errors="coerce")
        mediana = pd.to_numeric(fila[ref + 1], errors="coerce")
        if pd.notna(fecha) and pd.notna(mediana):
            out[pd.Timestamp(fecha.year, fecha.month, 1)] = float(mediana)
    if not out:
        raise RuntimeError("REM: no se encontraron las expectativas mensuales de inflación")
    return pd.Series(out, dtype=float).sort_index()


def serie(campo: str | None = None) -> pd.Series:
    """Mediana de la inflación mensual esperada (%), del último REM publicado."""
    hoy = pd.Timestamp.today()
    for k in range(4):
        p = (hoy - pd.DateOffset(months=k)).to_period("M")
        r = requests.get(URL.format(a=p.year, m=p.month), headers=UA, timeout=(20, 90))
        if r.ok and r.content[:2] == b"PK":
            return leer(r.content)
    raise RuntimeError("REM: no se encontró la planilla de los últimos meses")
