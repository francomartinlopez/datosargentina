"""Posición del BCRA en futuros de dólar (cobertura cambiaria que vende o compra el Banco Central).

Fuente: planilla mensual de Reservas Internacionales y Liquidez en Moneda Extranjera del BCRA
(formato del FMI), ítem IV.1.b «Instrumentos financieros denominados en moneda extranjera y
liquidados por otros medios (por ejemplo, en moneda nacional) - derivados financieros (forwards,
futuros y opciones)»: posiciones cortas y largas, en millones de US$, a fin de cada mes. En la
práctica son los futuros de dólar de A3 Mercados (ex Rofex), que se liquidan en pesos.

El BCRA informa este ítem desde noviembre de 2011 (antes viene en blanco). La planilla del mes se
publica unas tres semanas después del cierre. Posición vendida neta = cortas − largas: positiva
cuando el BCRA vende cobertura, negativa cuando queda comprado.

Caché: data/derivados/bcra_futuros.csv (solo se bajan los meses que faltan y los dos últimos).
"""
from __future__ import annotations

import io
import re
from functools import lru_cache
from pathlib import Path

import pandas as pd
import requests

CACHE = Path(__file__).resolve().parents[2] / "data" / "derivados" / "bcra_futuros.csv"
URLS = ["https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/temp{mm}{yy}.pdf",
        "https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/temp{mm}{yyyy}.pdf"]
DESDE = "2011-11"
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"}


def numero(x: str) -> float:
    """Los PDF viejos usan punto decimal (3,662.05) y los nuevos coma (-6.843,78)."""
    x = x.strip()
    m = re.search(r"[.,](\d{1,2})$", x)
    entero, dec = (x[:m.start()], m.group(1)) if m else (x, "0")
    return float(re.sub(r"[.,]", "", entero) + "." + dec)


def leer_texto(texto: str) -> dict | None:
    """Posiciones cortas y largas del ítem IV.1.b y fecha de cierre ('AAAA-MM')."""
    f = re.search(r"final del per[ií]odo\)?\s*(\d{2})/(\d{2})[/.](\d{2,4})", texto)
    i = texto.find("liquidados por otros medios")
    if not f or i < 0:
        return None
    anio = f.group(3) if len(f.group(3)) == 4 else "20" + f.group(3)
    tramo = texto[i:i + 600]
    num = r"[ \t]+(-?\d[\d.,]*)"
    c = re.search(r"Posiciones cortas" + num, tramo)
    l = re.search(r"Posiciones largas" + num, tramo)
    if c is None and l is None:
        return {"fecha": f"{anio}-{f.group(2)}", "cortas": None, "largas": None, "vendida_neta": None}
    cortas = abs(numero(c.group(1))) if c else 0.0
    largas = abs(numero(l.group(1))) if l else 0.0
    return {"fecha": f"{anio}-{f.group(2)}", "cortas": cortas, "largas": largas, "vendida_neta": round(cortas - largas, 2)}


def bajar_mes(mes: str) -> dict | None:
    import pdfplumber
    for p in URLS:
        url = p.format(mm=mes[5:], yy=mes[2:4], yyyy=mes[:4])
        r = requests.get(url, headers=UA, timeout=(20, 90))
        if r.ok and r.content[:4] == b"%PDF":
            with pdfplumber.open(io.BytesIO(r.content)) as pdf:
                texto = "\n".join((pg.extract_text() or "") for pg in pdf.pages)
            out = leer_texto(texto)
            if out is None:
                raise RuntimeError(f"planilla {mes}: no se encontró el ítem IV.1.b")
            out["fecha"] = mes
            return out
    return None  # todavía no publicada


@lru_cache(maxsize=None)
def tabla() -> pd.DataFrame:
    previo = pd.read_csv(CACHE, dtype={"fecha": str}) if CACHE.exists() else pd.DataFrame(columns=["fecha", "cortas", "largas", "vendida_neta"])
    hechos = set(previo["fecha"])
    meses = [p.strftime("%Y-%m") for p in pd.period_range(DESDE, pd.Timestamp.today().to_period("M") - 1, freq="M")]
    # los dos últimos meses ya guardados se vuelven a leer por si el BCRA los corrigió
    revisar = set(sorted(hechos)[-2:])
    nuevos, errores = [], 0
    for mes in meses:
        if mes in hechos and mes not in revisar:
            continue
        try:
            fila = bajar_mes(mes)
        except Exception:
            errores += 1
            if errores > 5:
                break  # el sitio no responde: se sigue con lo guardado
            continue
        if fila:
            nuevos.append(fila)
    if not nuevos:
        return previo
    out = pd.concat([previo[~previo["fecha"].isin({f["fecha"] for f in nuevos})], pd.DataFrame(nuevos)]).sort_values("fecha")
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    out.to_csv(CACHE, index=False)
    return out


def serie(campo: str = "vendida_neta") -> pd.Series:
    t = tabla().dropna(subset=[campo])
    return pd.Series(t[campo].astype(float).values, index=pd.to_datetime(t["fecha"] + "-01"), dtype=float).sort_index()
