"""Stock en circulación de los instrumentos del Tesoro atados al dólar oficial (dólar linked y duales).

Fuente: comunicados de resultados de la Secretaría de Finanzas
(argentina.gob.ar/economia/finanzas/noticias), desde la primera licitación de bonos dólar linked
(octubre de 2020).

- Licitaciones: cada comunicado trae, por instrumento, el valor nominal adjudicado y (desde 2021)
  el "VNO total en circulación" después de la licitación, en millones de US$. Con ese dato se fija
  el stock del instrumento; si el comunicado no lo trae, se suma lo adjudicado.
- Conversiones: el instrumento que vence se canjea por otro. Se resta lo rescatado del que se
  entrega y se suma lo adjudicado al que se recibe.
- Al vencimiento el instrumento sale del stock.

Se cuentan las letras y bonos vinculados al dólar (LELINK y bonos dólar linked) y los duales que
pagan el máximo entre una tasa en pesos y el dólar oficial (cobertura cambiaria). Los meses de
agosto de 2022 a octubre de 2024 no se publican (ver HUECO).

Caché: data/derivados/finanzas_dl_eventos.csv (eventos por instrumento) y
data/derivados/finanzas_dl_urls.txt (comunicados ya leídos).
"""
from __future__ import annotations

import html
import re
import time
from functools import lru_cache
from pathlib import Path

import pandas as pd
import requests

BASE = "https://www.argentina.gob.ar"
NOTICIAS = BASE + "/economia/finanzas/noticias"
DERIVADOS = Path(__file__).resolve().parents[2] / "data" / "derivados"
EVENTOS = DERIVADOS / "finanzas_dl_eventos.csv"
LEIDOS = DERIVADOS / "finanzas_dl_urls.txt"
DESDE = pd.Timestamp("2020-09-01")
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"}
COLUMNAS = ["fecha", "evento", "clave", "ticker", "vencimiento", "operacion", "valor", "url"]
MESES = {m: i + 1 for i, m in enumerate("enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre".split())}

DL = re.compile(r"VINCULAD[AO]S? AL D[ÓO]LAR|D[ÓO]LAR LINKED|DOLLAR LINKED", re.I)
DUAL = re.compile(r"DUAL", re.I)
# duales de 2023 (en dólares, pagan el máximo entre el dólar oficial y una tasa en pesos) y TAMAR / dólar linked;
# los duales solo en pesos (tasa fija / TAMAR, CER / TAMAR) no son cobertura cambiaria
DUAL_DOLAR = re.compile(r"MONEDA DUAL|^BONO DUAL\b", re.I)
INSTRUMENTO = re.compile(r"^(LETRA|BONO|LELINK)\b", re.I)
CORTE = re.compile(r"^(LETRA|BONO|LELINK|\(\*|[a-h]\)|\d\)|Resultado|Total|Seguidamente|TITULO|VNO|Adicionalmente|Se recuerda)", re.I)
NUMERO = re.compile(r"^(USD|U\$S|\$)?\s*(-?[\d\.]+(?:,\d+)?)\s*(USD)?\s*(\(\*+\))?$", re.I)


def _get(url: str) -> str:
    for k in range(3):
        try:
            r = requests.get(url, headers=UA, timeout=(20, 60))
            r.raise_for_status()
            return r.text
        except requests.RequestException:
            if k == 2:
                raise
            time.sleep(3 * (k + 1))
    return ""


def lineas(texto_html: str) -> list[str]:
    i = texto_html.find("<article")
    s = texto_html[i:] if i > 0 else texto_html
    j = s.find("Descargas")
    s = s[:j] if j > 0 else s
    s = re.sub(r"<(script|style).*?</\1>", "", s, flags=re.S)
    s = re.sub(r"<br\s*/?>", "\n", s)
    s = re.sub(r"</(p|td|th|tr|li|h\d|div)>", "\n", s)
    txt = html.unescape(re.sub(r"<[^>]+>", "", s))
    return [re.sub(r"\s+", " ", l).strip() for l in txt.splitlines() if l.strip()]


def numero(v: str) -> float | None:
    """Monto en millones. Algunos comunicados de 2022-2023 dan el total en dólares (USD 4.641.313.443):
    se pasa a millones."""
    v = v.strip()
    m = NUMERO.match(v)
    if not m:
        return 0.0 if re.fullmatch(r"desiert[oa]", v, re.I) else None
    x = float(m.group(2).replace(".", "").replace(",", "."))
    return round(x / 1e6, 3) if x >= 1e7 else x


def vencimiento(texto: str) -> str | None:
    """Fecha de vencimiento del título. Con fecha numérica (VTO. 30/08/2024) o, en los duales de 2023
    que solo dicen el mes (VENCIMIENTO JULIO DE 2023), el último día de ese mes."""
    t = texto.upper()
    m = re.search(r"VTO\.?\s*(\d{1,2})/(\d{1,2})/(\d{4})", t)
    if m:
        return f"{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}"
    m = re.search(r"(?:VENCIMIENTO|VTO\.?) (?:EL )?(\d{1,2}) DE ([A-ZÁÉÍÓÚ]+) (?:DE )?(\d{4})", t)
    if not m:
        m2 = re.search(r"VENCIMIENTO (?:EN )?([A-ZÁÉÍÓÚ]+) (?:DE )?(\d{4})", t)
        mes = MESES.get(m2.group(1).lower().replace("é", "e").replace("á", "a")) if m2 else None
        if not mes:
            return None
        return (pd.Timestamp(int(m2.group(2)), mes, 1) + pd.offsets.MonthEnd(0)).strftime("%Y-%m-%d")
    mes = MESES.get(m.group(2).lower().replace("é", "e").replace("á", "a"))
    return f"{m.group(3)}-{mes:02d}-{int(m.group(1)):02d}" if mes else None


def ticker(texto: str) -> str:
    """Código del título; sin la "D" final de la especie que se liquida en dólares (TV23D = TV23)."""
    for par in re.findall(r"\(([^)]*)\)", texto):
        for t in re.findall(r"\b([A-Z][A-Z0-9]{3,5})\b", par.split(" - ")[0].split(" – ")[0]):
            if re.search(r"\d", t) and not re.fullmatch(r"TE\d", t):
                return t[:-1] if len(t) == 5 and t.endswith("D") and not t.startswith("D") else t
    return ""


def fecha_comunicado(L: list[str]) -> str | None:
    for l in L[:20]:
        m = re.fullmatch(r"(\d{1,2}) de ([a-z]+) de (\d{4})", l.strip())
        if m and m.group(2) in MESES:
            return f"{m.group(3)}-{MESES[m.group(2)]:02d}-{int(m.group(1)):02d}"
    return None


def es_cobertura(l: str) -> str | None:
    """'dl' o 'dual' si el renglón es un instrumento atado al dólar oficial."""
    if not (len(l) > 25 and INSTRUMENTO.match(l) and (DL.search(l) or (DUAL_DOLAR.search(l) and not re.search(r"EN PESOS", l, re.I)))):
        return None
    return "dual" if DUAL.search(l) else "dl"


def leer_licitacion(L: list[str], fecha: str, url: str) -> list[dict]:
    out = []
    # en los comunicados con licitación y conversión juntas, la parte de conversión va aparte
    for k, l in enumerate(L):
        if k > 8 and re.match(r"^([A-Z0-9]\)|\d\.)?\s*(Resultado de la )?Licitaci[oó]n (por|de|para) (la )?conversi", l, re.I):
            L = L[:k]
            break
    encabezado = ""
    for i, l in enumerate(L):
        if l.upper().startswith(("VNO TOTAL", "TITULO", "VNO OFERTADO", "VALOR NOMINAL")) or "Circulación" in l:
            encabezado += " " + l
        tipo = es_cobertura(l)
        if not tipo:
            if INSTRUMENTO.match(l):
                pass
            elif re.match(r"^[a-h]\)", l):
                encabezado = ""
            continue
        vals = []
        for v in L[i + 1:i + 16]:
            if CORTE.match(v):
                break
            vals.append(v)
        nums = [n for n in (numero(v) for v in vals if "%" not in v) if n is not None]
        if len(nums) < 2:
            continue
        venc = vencimiento(l)
        if not venc:
            continue
        clave = f"{tipo}:{venc}"
        adjudicado = nums[1]
        circ = nums[-1] if "irculaci" in encabezado and len(nums) >= 4 else None
        base = {"fecha": fecha, "evento": "licitacion", "clave": clave, "ticker": ticker(l), "vencimiento": venc, "url": url}
        out.append({**base, "operacion": "fijar" if circ is not None else "sumar", "valor": circ if circ is not None else adjudicado})
    if not out:
        # comunicados de 2020: un solo bono, con los totales en dólares (no en millones) en el texto
        txt = " || ".join(L)
        ad = re.search(r"Total VNO Adjudicado en USD \|\| ([\d\.]+)", txt)
        bono = next((l for l in L if es_cobertura(l)), None)
        if ad and bono and vencimiento(bono):
            venc = vencimiento(bono)
            out.append({"fecha": fecha, "evento": "licitacion", "clave": f"{es_cobertura(bono)}:{venc}", "ticker": ticker(bono),
                        "vencimiento": venc, "operacion": "sumar", "valor": round(numero(ad.group(1)) / 1e6, 3), "url": url})
    return out


def leer_conversion(L: list[str], fecha: str, url: str) -> list[dict]:
    titulo = next((l for l in L if re.match(r"Resultado de la (licitaci[oó]n (para|de) la )?conversi", l, re.I)), "")
    origen = ticker("(" + " ".join(re.findall(r"\b([A-Z]\d{2}[A-Z]\d)\b", titulo)) + ")") if titulo else ""
    out, rescatado_total = [], 0.0
    # canjes de 2022-2023: los títulos dólar linked o duales que aparecen como «elegibles» se entregan
    # (salen del stock); el valor que sale es el VNO adjudicado del título elegible
    bloque = ""
    for i, l in enumerate(L):
        if re.search(r"Elegibles|a Entregar|a Emitir|Nuevo", l, re.I) and not INSTRUMENTO.match(l):
            bloque = l
        if not (es_cobertura(l) and re.search(r"Elegible", bloque, re.I)):
            continue
        vals = []
        for v in L[i + 1:i + 9]:
            if CORTE.match(v):
                break
            vals.append(v.strip())
        usd = [numero(v.replace("USD", "USD ")) for v in vals if v.upper().startswith(("USD", "U$S"))]
        pes = [numero(v) for v in vals if v.startswith("$") and "%" not in v]
        monto = usd[1] if len(usd) >= 2 else (pes[0] if pes else None)
        t, venc = ticker(l), vencimiento(l)
        if monto and (t or venc):
            out.append({"fecha": fecha, "evento": "conversion", "clave": f"ticker:{t}" if t else f"{es_cobertura(l)}:{venc}",
                        "ticker": t, "vencimiento": venc or "", "operacion": "sumar", "valor": -monto, "url": url})
    elegibles = {i for i, l in enumerate(L) if es_cobertura(l)} if any(e["valor"] < 0 for e in out) else set()
    pct = next((float(m.group(1).replace(".", "").replace(",", ".")) for l in L
                for m in [re.search(r"representa (?:el )?([\d\.]+(?:,\d+)?)\s*% del VNO en circulaci", l, re.I)] if m), None)
    for i, l in enumerate(L):
        tipo = es_cobertura(l)
        if not tipo or (i in elegibles and any(e["valor"] < 0 and (e["ticker"] == ticker(l) or e["vencimiento"] == vencimiento(l)) for e in out)):
            continue
        nums = []
        for v in L[i + 1:i + 8]:
            if CORTE.match(v):
                break
            n = numero(v)
            if n is not None and "%" not in v:
                nums.append(n)
        venc = vencimiento(l)
        if len(nums) < 2 or not venc:
            continue
        out.append({"fecha": fecha, "evento": "conversion", "clave": f"{tipo}:{venc}", "ticker": ticker(l), "vencimiento": venc,
                    "operacion": "sumar", "valor": nums[1], "url": url})
        if len(nums) >= 4:
            rescatado_total += nums[3]
    if origen and rescatado_total:
        base = {"fecha": fecha, "evento": "conversion", "clave": f"ticker:{origen}", "ticker": origen, "vencimiento": "", "url": url}
        if pct:  # el porcentaje convertido dice cuánto había en circulación antes del canje
            out.append({**base, "operacion": "fijar", "valor": round(rescatado_total / (pct / 100), 3)})
        out.append({**base, "operacion": "sumar", "valor": -rescatado_total})
    return out


def leer_canje_2023(L: list[str], fecha: str, url: str) -> list[dict]:
    """Conversiones de 2022-2023 de bonos dólar linked y duales por nuevos bonos duales: cada título
    entregado figura con «(TICKER - OPCIÓN ...)» y su VNO adjudicado; el bono nuevo, con «TOTAL NUEVO»."""
    out, seccion = [], None
    for i, l in enumerate(L):
        if es_cobertura(l) and re.search(r"OPCI[ÓO]N", l, re.I):
            vals = []
            for v in L[i + 1:i + 9]:
                if CORTE.match(v):
                    break
                vals.append(v)
            usd = [numero(v.replace("USD", "USD ")) for v in vals if v.upper().startswith(("USD", "U$S"))]
            t = ticker(l)
            if len(usd) >= 2 and t:
                out.append({"fecha": fecha, "evento": "conversion", "clave": f"ticker:{t}", "ticker": t, "vencimiento": "",
                            "operacion": "sumar", "valor": -usd[1], "url": url})
        if re.search(r"NUEVO BONO DUAL VTO\.?\s*\d", l, re.I):
            seccion = vencimiento(l)  # «...por NUEVO BONO DUAL VTO. 31/01/2025»: manda sobre el texto del total
        m = re.match(r"TOTAL NUEVO .*?(VTO\.? .*)$", l, re.I)
        if m and i + 1 < len(L) and (vencimiento(m.group(1)) or seccion):
            n = numero(L[i + 1].replace("USD", "USD "))
            if n:
                venc = seccion or vencimiento(m.group(1))
                out.append({"fecha": fecha, "evento": "conversion", "clave": f"dual:{venc}", "ticker": "", "vencimiento": venc,
                            "operacion": "sumar", "valor": n, "url": url})
    return out


def leer_comunicado(texto_html: str, url: str = "") -> list[dict]:
    L = lineas(texto_html)
    fecha = fecha_comunicado(L)
    if not fecha:
        return []
    titulo = " ".join(L[:6])
    if re.search(r"Resultado de la (licitaci[oó]n (para|de) la )?conversi", titulo, re.I):
        if any(re.search(r"OPCI[ÓO]N", l) and es_cobertura(l) for l in L):
            return leer_canje_2023(L, fecha, url)
        return leer_conversion(L, fecha, url)
    return leer_licitacion(L, fecha, url)


def _urls_pagina(p: int) -> tuple[list[str], str | None]:
    t = _get(f"{NOTICIAS}?page={p}")
    urls = []
    for h in re.findall(r'href="(/noticias/[^"]*resultado[^"]*)"', t):
        if h not in urls and re.search(r"licitaci|conversi", h):
            urls.append(h)
    fechas = [pd.Timestamp(int(a), MESES[m], int(d)) for d, m, a in re.findall(r"(\d{1,2}) de ([a-z]+) de (20\d\d)", t) if m in MESES]
    return urls, (min(fechas).strftime("%Y-%m-%d") if fechas else None)


def actualizar(max_paginas: int = 120) -> pd.DataFrame:
    """Lee los comunicados nuevos y devuelve todos los eventos (caché incluido)."""
    eventos = pd.read_csv(EVENTOS, dtype=str) if EVENTOS.exists() else pd.DataFrame(columns=COLUMNAS)
    leidos = set(LEIDOS.read_text(encoding="utf-8").split()) if LEIDOS.exists() else set()
    nuevos, nuevas_urls = [], []
    for p in range(max_paginas):
        urls, mas_vieja = _urls_pagina(p)
        pendientes = [u for u in urls if u not in leidos]
        for u in pendientes:
            try:
                nuevos += leer_comunicado(_get(BASE + u), u)
                nuevas_urls.append(u)
            except Exception:
                pass  # se reintenta en la próxima corrida
            time.sleep(0.3)
        # con caché: se corta en la primera página sin comunicados nuevos; sin caché, al llegar a 2020
        if (leidos and not pendientes and p >= 1) or (mas_vieja and pd.Timestamp(mas_vieja) < DESDE) or (not urls and p > 3):
            break
        time.sleep(0.3)
    if nuevos or nuevas_urls:
        eventos = pd.concat([eventos, pd.DataFrame(nuevos, columns=COLUMNAS).astype(str)], ignore_index=True)
        eventos = eventos.drop_duplicates().sort_values(["fecha", "evento", "clave"])
        DERIVADOS.mkdir(parents=True, exist_ok=True)
        eventos.to_csv(EVENTOS, index=False)
        LEIDOS.write_text("\n".join(sorted(leidos | set(nuevas_urls))) + "\n", encoding="utf-8")
    return eventos


def stock_diario(eventos: pd.DataFrame, hasta: pd.Timestamp | None = None) -> pd.DataFrame:
    """Stock por día (millones de US$ de valor nominal), columnas dl y dual."""
    ev = eventos.copy()
    ev["fecha"] = pd.to_datetime(ev["fecha"])
    ev["valor"] = pd.to_numeric(ev["valor"], errors="coerce")
    # Cada instrumento se identifica por tipo, vencimiento y ticker (dos bonos pueden vencer el mismo día).
    # Los comunicados viejos a veces no traen el ticker: si ese vencimiento tiene uno solo, es ese.
    # Las conversiones nombran el instrumento que se entrega solo por su ticker.
    ev["ticker"] = ev["ticker"].fillna("")
    con_venc = ev[ev["clave"].str.contains(r":\d{4}-\d{2}-\d{2}$")]
    tickers = con_venc[con_venc["ticker"] != ""].groupby("clave")["ticker"].agg(lambda x: sorted(set(x)))
    por_ticker = {t: c for c, ts in tickers.items() for t in ts}

    def clave_final(r):
        if r["clave"].startswith("ticker:"):
            c = por_ticker.get(r["ticker"])
            return f"{c}:{r['ticker']}" if c else None
        t = r["ticker"] or (tickers[r["clave"]][0] if r["clave"] in tickers and len(tickers[r["clave"]]) == 1 else "")
        return f"{r['clave']}:{t}"
    ev["clave"] = ev.apply(clave_final, axis=1)
    ev = ev[ev["clave"].notna()]
    hasta = hasta or pd.Timestamp.today().normalize()
    dias = pd.date_range(DESDE, hasta, freq="D")
    total = pd.DataFrame(0.0, index=dias, columns=["dl", "dual"])
    orden = {"licitacion": 0, "conversion": 1}
    for clave, g in ev.groupby("clave"):
        tipo, venc, _ = clave.split(":", 2)
        venc = pd.Timestamp(venc)
        nivel, puntos = 0.0, {}
        g = g.assign(o=g["evento"].map(orden), f=(g["operacion"] != "fijar").astype(int)).sort_values(["fecha", "o", "f"])
        for _, e in g.iterrows():
            nivel = e["valor"] if e["operacion"] == "fijar" else nivel + e["valor"]
            puntos[e["fecha"]] = max(nivel, 0.0)
        s = pd.Series(puntos).reindex(dias).ffill().fillna(0.0)
        total[tipo] += s.where(dias < venc, 0.0)
    return total


def releer() -> pd.DataFrame:
    """Vuelve a leer todos los comunicados ya registrados (tras un cambio en el lector)."""
    urls = LEIDOS.read_text(encoding="utf-8").split() if LEIDOS.exists() else []
    eventos = []
    for u in urls:
        try:
            eventos += leer_comunicado(_get(BASE + u), u)
        except Exception:
            pass
        time.sleep(0.2)
    df = pd.DataFrame(eventos, columns=COLUMNAS).astype(str).drop_duplicates().sort_values(["fecha", "evento", "clave"])
    df.to_csv(EVENTOS, index=False)
    return df


@lru_cache(maxsize=None)
def _tabla() -> pd.DataFrame:
    return stock_diario(actualizar())


# Entre agosto de 2022 y octubre de 2024 el Tesoro canjeó letras y bonos en pesos y dólar linked por
# bonos duales en dólares en operaciones con formatos muy distintos entre sí; con los comunicados no se
# puede reconstruir el stock de esos meses con certeza, así que no se publican (no se estiman).
HUECO = ("2022-08-01", "2024-10-01")


def serie(campo: str) -> pd.Series:
    """campo: 'total' (dl + dual), 'dl' o 'dual'. Stock a fin de cada mes, en millones de US$; fecha: primer día del mes."""
    t = _tabla()
    s = t.sum(axis=1) if campo == "total" else t[campo]
    s = s.resample("ME").last()
    s.index = s.index.to_period("M").to_timestamp()
    s = s[(s.index < HUECO[0]) | (s.index > HUECO[1])]
    return s.round(1)
