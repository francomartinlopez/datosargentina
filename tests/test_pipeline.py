import json
from pathlib import Path
import pandas as pd
import pytest

from pipeline import transformar, vistas
from pipeline.fuentes import argentinadatos, bcra, datosgobar, fred


def mensual(valores, inicio="2020-01-01"):
    return pd.Series(valores, index=pd.date_range(inicio, periods=len(valores), freq="MS"), dtype=float)


# ---------- extractores: parseo de respuestas ----------

def test_parsear_datosgobar():
    s = datosgobar.parsear({"data": [["2026-07-01", 100.0], ["2026-08-01", None], ["2026-09-01", 102.5]]})
    assert list(s.values) == [100.0, 102.5]


def test_parsear_bcra_v4_y_v3():
    v4 = {"results": [{"idVariable": 1, "detalle": [{"fecha": "2026-10-20", "valor": 50153}, {"fecha": "2026-10-19", "valor": 50244}]}]}
    v3 = {"results": [{"idVariable": 1, "fecha": "2026-10-20", "valor": 50153}]}
    assert bcra.parsear(v4).index[0] == pd.Timestamp("2026-10-19")
    assert bcra.parsear(v3).iloc[0] == 50153


def test_parsear_argentinadatos_y_fred():
    s = argentinadatos.parsear([{"fecha": "2026-10-21", "valor": 674}], "valor")
    assert s.iloc[0] == 674
    f = fred.parsear("observation_date,CPIAUCSL\n2026-08-01,330.1\n2026-09-01,331.0\n", "CPIAUCSL")
    assert f.iloc[-1] == 331.0


# ---------- transformaciones ----------

def test_a_mensual_promedio_y_cierre():
    diaria = pd.Series([1.0, 3.0, 10.0], index=pd.to_datetime(["2026-01-05", "2026-01-20", "2026-02-02"]))
    assert transformar.a_mensual(diaria, "promedio").iloc[0] == 2.0
    assert transformar.a_mensual(diaria, "cierre").iloc[0] == 3.0


def test_empalme_respeta_variaciones_de_cada_tramo():
    viejo = mensual([100, 110, 121, 999, 999], "2020-01-01")       # 10% mensual hasta mar-2020
    nuevo = mensual([50, 51, 52.02, 53.0604, 54.1216], "2020-01-01")  # 2% mensual
    e = transformar.empalmar([(viejo, "2020-03-01"), (nuevo, None)])
    var = e.pct_change().dropna()
    assert var.loc["2020-02-01"] == pytest.approx(0.10)
    assert var.loc["2020-03-01"] == pytest.approx(0.10)
    assert var.loc["2020-04-01"] == pytest.approx(0.02)
    assert e.iloc[-1] == pytest.approx(nuevo.iloc[-1])  # nivel de la fuente vigente intacto


def test_empalme_detecta_huecos():
    a = mensual([100, 101], "2020-01-01")
    b = mensual([200, 202], "2020-06-01")
    with pytest.raises(ValueError):
        transformar.empalmar([(a, "2020-02-01"), (b, None)])


def test_moneda_constante():
    nominal = mensual([100, 200])
    ipc = mensual([1.0, 2.0])
    real = transformar.a_moneda_constante(nominal, ipc)
    assert list(real.values) == [200.0, 200.0]  # todo expresado en precios del último mes


def test_calculos():
    a, b = mensual([110, 120]), mensual([100, 100])
    assert list(transformar.calcular("brecha", a, b).round(6)) == [10.0, 20.0]
    assert list(transformar.calcular("resta", a, b)) == [10.0, 20.0]


# ---------- vistas ----------

def test_vistas_indice():
    s = mensual([100 * 1.01 ** i for i in range(60)], "2020-01-01")
    params = {"inicio_historico": "2020-06-01", "base_gestion_actual": "2023-11-01"}
    gestiones = [{"nombre": "A", "base": "2021-01-01"}, {"nombre": "B", "base": "2023-11-01"}]
    v = vistas.calcular_vistas(s, "indice", params, gestiones)
    assert v["intermensual"] == pytest.approx(1.0)
    assert v["interanual_ultimo"] == pytest.approx((1.01 ** 12 - 1) * 100)
    # gestión actual: la serie mes a mes desde el primer mes de gobierno
    assert v["vistas"]["gestion_actual"][0] == ["2023-12-01", round(100 * 1.01 ** 47, 4)]
    # por gestión: interanual de cada mes, desde el primer mes de mandato
    assert v["vistas"]["comparativa"]["A"][0] == [1, round((1.01 ** 12 - 1) * 100, 4)]
    assert v["vistas"]["comparativa"]["A"][-1][0] == 34   # termina en el mes base de B


def test_vistas_tasa_en_puntos():
    s = mensual([7.0, 7.5, 8.0] + [8.0] * 9 + [6.0], "2022-12-01")
    params = {"inicio_historico": "2003-05-01", "base_gestion_actual": "2023-11-01"}
    v = vistas.calcular_vistas(s, "tasa", params, [])
    assert v["intermensual"] == pytest.approx(-2.0)
    assert v["interanual_ultimo"] == pytest.approx(-1.0)


def test_interanual_trimestral():
    s = pd.Series([10.0, 9.0, 8.0, 7.0, 6.0], index=pd.to_datetime(["2025-01-01", "2025-04-01", "2025-07-01", "2025-10-01", "2026-01-01"]))
    ia = vistas.interanual(s, "tasa")
    assert ia.loc["2026-01-01"] == pytest.approx(-4.0)


def test_deflactor_se_extiende_y_acumulado():
    nominal = mensual([100, 100, 100])
    ipc = mensual([1.0, 2.0])
    real = transformar.a_moneda_constante(nominal, ipc)
    assert list(real.values) == [200.0, 100.0, 100.0]
    acum = transformar.acumulado_12m(mensual([1.0] * 14))
    assert len(acum) == 3 and acum.iloc[-1] == 12.0


def test_saldo_usa_diferencias():
    idx = pd.date_range("2022-01-01", periods=13, freq="MS")
    s = pd.Series([-10.0] * 12 + [5.0], index=idx)
    assert vistas.interanual(s, "saldo").iloc[-1] == 15.0
    assert vistas.intermensual(s, "saldo") == 15.0


def test_vista_historica_mensual():
    idx = pd.date_range("2003-01-01", periods=6, freq="MS")
    s = pd.Series([100, 110, 121, 121, 121, 121], index=idx, dtype=float)
    params = {"inicio_historico": "2003-01-01", "base_gestion_actual": "2003-02-01"}
    v = vistas.calcular_vistas(s, "indice", params, [], "mensual")
    assert v["vista_historica"] == "mensual"
    assert v["vistas"]["desde_2003"][0] == ["2003-02-01", 10.0]


def test_acumulado_12m_trimestral():
    idx = pd.date_range("2024-01-01", periods=6, freq="QS")
    s = pd.Series([1.0, 2, 3, 4, 5, 6], index=idx)
    a = transformar.acumulado_12m(s)
    assert a.iloc[0] == 10 and a.iloc[-1] == 18


def test_variacion_contra_cero_no_rompe_json():
    import json
    idx = pd.date_range("2022-01-01", periods=14, freq="MS")
    s = pd.Series([0.0] * 2 + [5.0] * 12, index=idx)
    params = {"inicio_historico": "2022-01-01", "base_gestion_actual": "2022-06-01"}
    v = vistas.calcular_vistas(s, "flujo", params, [])
    json.dumps(v, allow_nan=False)


def test_sin_fichas_solas_en_la_grilla():
    """Cada tramo de fichas comunes entre fichas anchas debe ser par (ver pipeline/diseno.py)."""
    import yaml
    from pipeline import diseno
    config = yaml.safe_load(open(Path(__file__).resolve().parents[1] / "indicadores.yaml", encoding="utf-8"))
    assert diseno.huecos(config) == []


def test_leer_politica_ingresos():
    from pipeline.fuentes import archivos
    csv = b"indice_tiempo,jubilaciones_pensiones_otros_regimenes_nacionales,total_politica_ingresos\n2026-08-01,300072.5,6907491.9\n2026-09-01,700462.3,8239244.9\n"
    df = archivos.leer_politica_ingresos(csv)
    assert df.loc["2026-09-01", "jubilaciones_pensiones_otros_regimenes_nacionales"] == 700462.3
    assert list(df.index.strftime("%Y-%m")) == ["2026-08", "2026-09"]


def test_meses_y_jurisdicciones():
    from pipeline.fuentes import archivos as a
    assert a.numero_mes("SETIEMBRE") == 8 and a.numero_mes("Septiembre ") == 8 and a.numero_mes("Total") is None
    assert a.slug_jurisdiccion("CORRIENTES (1)") == "corrientes"
    assert a.slug_jurisdiccion("Chubut (*)") == "chubut" and a.slug_jurisdiccion("C.A.B.A.") == "caba"


def test_completar_huecos_solo_cortos():
    import numpy as np
    import pandas as pd
    from pipeline.fuentes import archivos as a
    i = pd.date_range("2020-01-01", periods=9, freq="MS")
    df = pd.DataFrame({"x": [1, np.nan, 3, np.nan, np.nan, np.nan, np.nan, 8, 9]}, index=i)
    r = a.completar_huecos(df)["x"].tolist()
    assert r[1] == 2 and all(pd.isna(r[3:7]))


def test_meses_con_erratas_y_total_empalmado():
    import numpy as np
    import pandas as pd
    from pipeline.fuentes import archivos as a
    fila = pd.DataFrame([[None, "CONCEPTO", "ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "kUNIO", "kULIO", "AGOSTO", "SETIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE", "TOTAL"]])
    assert a.columnas_de_meses(fila, 0, 1) == {j: j - 2 for j in range(2, 14)}
    i = pd.date_range("2020-01-01", periods=36, freq="MS")
    cols = {k: np.full(36, 10.0) for k in a.JURISDICCIONES}
    cols["corrientes"][:24] = np.nan  # informa recién el tercer año
    t = a.total_empalmado(pd.DataFrame(cols, index=i))
    assert len(t) == 36 and abs(t.iloc[0] - 240) < 1e-9 and abs(t.iloc[-1] - 240) < 1e-9


def test_total_empalmado_con_meses_finales_incompletos():
    import numpy as np
    import pandas as pd
    from pipeline.fuentes import archivos as a
    i = pd.date_range("2020-01-01", periods=36, freq="MS")
    cols = {k: np.full(36, 10.0) for k in a.JURISDICCIONES}
    cols["corrientes"][:24] = np.nan
    cols["santa_fe"][-1] = np.nan  # último mes todavía sin informar
    t = a.total_empalmado(pd.DataFrame(cols, index=i))
    assert t.index[0] == i[0] and t.index[-1] == i[-2]


def test_indec_api_bloques_y_resto():
    import pandas as pd
    from pipeline.fuentes import indec_api as a
    i = pd.date_range("2025-01-01", periods=2, freq="MS")
    df = pd.DataFrame({"CN": [1e6, 2e6], "ES": [1e6, 1e6], "FR": [2e6, 0.0], "AR": [5e6, 5e6]}, index=i)
    assert list(a._por_bloque(df, "china")) == [1.0, 2.0]
    assert list(a._por_bloque(df, "union_europea")) == [3.0, 1.0]
    assert list(a._por_bloque(df, "resto")) == [5.0, 5.0]
    assert list(a._por_bloque(df, "total")) == [9.0, 8.0]


def test_mapa_serie_formato():
    import pandas as pd
    from pipeline import mapas
    i = pd.date_range("2002-11-01", periods=30, freq="MS")
    m = mapas.mapa_serie("x", "X", "Sec", {"Córdoba": pd.Series(range(30), index=i, dtype=float), "Vacía": pd.Series(dtype=float)})
    assert m["tipo"] == "serie" and list(m["provincias"]) == ["Córdoba"]
    assert m["provincias"]["Córdoba"][0][0] == "2003-01-01" and m["fecha"] == "2005-04-01"


def test_sin_claves_ni_ids_repetidos():
    """YAML acepta claves repetidas y se queda con la última: un nombre nuevo puede pisar uno viejo."""
    import collections
    import re
    from pathlib import Path
    texto = Path(__file__).resolve().parents[1].joinpath("indicadores.yaml").read_text(encoding="utf-8")
    bloques = re.split(r"^(\w+):\s*$", texto, flags=re.M)
    for i in range(1, len(bloques), 2):
        claves = re.findall(r"^  ([A-Za-z0-9_]+):", bloques[i + 1], re.M)
        repetidas = [k for k, v in collections.Counter(claves).items() if v > 1]
        assert not repetidas, f"claves repetidas en {bloques[i]}: {repetidas}"
    ids = re.findall(r"^  - \{id: ([A-Za-z0-9_]+)", texto, re.M)
    assert not [k for k, v in collections.Counter(ids).items() if v > 1]


def test_eph_panel_resumir_par():
    import pandas as pd
    from pipeline.fuentes import eph_panel as e
    def base(filas):
        df = pd.DataFrame(filas, columns=["CODUSU", "NRO_HOGAR", "COMPONENTE", "CH04", "CH06", "ESTADO", "CAT_OCUP", "PP07H", "P21", "PONDERA"])
        return e.preparar(df)
    # 12 formales: 10 siguen formales con +10%, 2 pasan a informales con -20%; uno no matchea por sexo
    t0 = [[f"H{i}", 1, 1, 1, 30, 1, 3, 1, 1000, 1] for i in range(12)] + [["X", 1, 1, 1, 30, 1, 3, 1, 1000, 1]]
    t1 = [[f"H{i}", 1, 1, 1, 31, 1, 3, 1, 1100, 1] for i in range(10)] + [[f"H{i}", 1, 1, 1, 31, 1, 3, 2, 800, 1] for i in (10, 11)] + [["X", 1, 1, 2, 31, 1, 3, 1, 1000, 1]]
    r = e.resumir_par(base(t0), base(t1))
    assert r["pares"] == 12 and r["n_F"] == 12
    assert abs(r["F>F"] - 100 * 10 / 12) < 1e-9 and abs(r["F>I"] - 100 * 2 / 12) < 1e-9
    assert abs(r["media_nom_FF"] - 1.1) < 1e-9 and abs(r["mediana_nom_FF"] - 1.1) < 1e-9
    assert "media_nom_FI" not in r  # menos de 10 casos: no se calcula


def test_yahoo_usa_el_cierre_mas_completo():
    from pipeline.fuentes import yahoo
    ts = [1704067200, 1706745600, 1709251200]  # ene, feb, mar 2024
    j = {"chart": {"result": [{"timestamp": ts, "indicators": {"adjclose": [{"adjclose": [None, None, 30.0]}],
                                                                 "quote": [{"close": [10.0, 20.0, 30.0]}]}}]}}
    assert list(yahoo.parsear(j)) == [10.0, 20.0, 30.0]


def test_no_se_pisa_la_historia_con_una_respuesta_corta():
    import pandas as pd
    from pipeline.construir import combinar_con_anterior
    i = pd.date_range("2015-01-01", periods=120, freq="MS")
    anterior = pd.Series(range(120), index=i, dtype=float)
    nueva = pd.Series([999.0], index=[pd.Timestamp("2025-01-01")])
    s, aviso = combinar_con_anterior("x", nueva, anterior)
    assert len(s) == 121 and s.iloc[-1] == 999.0 and aviso
    completa = pd.Series(range(121), index=pd.date_range("2015-01-01", periods=121, freq="MS"), dtype=float)
    s2, aviso2 = combinar_con_anterior("x", completa, anterior)
    assert s2 is completa and aviso2 is None


def test_calidad_saldos_y_trimestres():
    import pandas as pd
    from pipeline import calidad
    i = pd.date_range("2015-01-01", periods=40, freq="QS")
    saldo = pd.Series([(-1) ** k * 500.0 for k in range(39)] + [10.0], index=i)
    # pasar de -500 a 10 no es un salto inusual para un saldo que oscila ±500: no se avisa en %
    assert calidad.salto_inusual("bdp", saldo) is None
    assert calidad.etiqueta_fecha(saldo.iloc[:-2]) == "II trim. 2024"
    alertas = calidad.revisar("x", saldo, saldo, solo_historia=True)
    assert not any("sin dato nuevo" in a for a in alertas)


def test_eph_regional_tasas():
    import pandas as pd
    from pipeline.fuentes import eph_regional
    df = pd.DataFrame({"aglomerado": [4, 4, 4, 4, 32], "estado": [1, 1, 2, 3, 1], "pondera": [10, 10, 5, 25, 7]})
    t = eph_regional.tasas(df)
    assert t["desocupacion_gran_rosario"] == 20.0      # 5 / (20 + 5)
    assert t["empleo_gran_rosario"] == 40.0            # 20 / 50
    assert t["casos_caba"] == 1


def test_rubros_unicos_y_publicados(tmp_path):
    import json
    from pipeline import rubros
    config = {"rubros": [{"id": "a", "nombre": "A", "items": ["x", "y", "tabla:t"]}, {"id": "b", "nombre": "B", "items": ["x", "mapa:m"]}]}
    (tmp_path / "tablas").mkdir()
    (tmp_path / "tablas" / "t.json").write_text("{}")
    alertas = rubros.construir(config, [{"id": "x"}, {"id": "z", "variante_de": "x"}], tmp_path)
    r = json.loads((tmp_path / "rubros.json").read_text())
    assert [i["id"] for i in r[0]["items"]] == ["x", "t"]
    assert r[1]["items"] == []
    assert any("y" in a for a in alertas) and any("más de un rubro" in a for a in alertas) and any("mapa:m" in a for a in alertas)


def test_siacam_informe():
    from pipeline.fuentes import siacam
    t = ("Durante el mes de octubre de 2026 el sector minero realizó exportaciones por USD 660 millones, lo que implica una "
         "caída interanual del 1,2%. De esta manera, en los primeros 10 meses de 2026 las exportaciones mineras totalizaron "
         "USD 7.455 millones. En las provincias del NOA (Catamarca, Jujuy y Salta) las exportaciones mineras de octubre de 2026 "
         "alcanzaron los USD 277 millones. El litio explicó el 66,4% de los envíos.")
    f = siacam.leer_informe(t)
    assert f["fecha"] == "2026-10-01" and f["total"] == 660 and f["acumulado"] == 7455 and f["acumulado_meses"] == 10
    assert round(f["total_anio_anterior"]) == 668 and f["noa"] == 277 and f["noa_litio_pct"] == 66.4


def test_cuadros_validos():
    import json
    from pathlib import Path
    from pipeline import tablas
    for a in Path("data/manual/tablas").glob("*.json"):
        assert tablas.validar(json.loads(a.read_text(encoding="utf-8"))) == [], a.name


def test_siacam_mineral():
    from pipeline.fuentes import siacam
    t = ("Las exportaciones de minerales del mes de octubre de 2026 totalizaron USD 660 millones. Del total, USD 461 millones correspondieron a minerales metalíferos, destacándose la "
         "participación del oro con USD 383 millones (58% del total exportado) y la plata con USD 55 millones (8% del total). "
         "En el acumulado de los primeros 10 meses del año, los minerales metalíferos sumaron exportaciones por USD 5.443 millones. "
         "donde el oro aportó USD 4.407 millones (59% del total exportado), la plata USD 869 millones (12% del total exportado) "
         "las exportaciones de oro presentaron una caída interanual del 9,6% (41 millones menos que en 2025), "
         "en octubre se exportaron un total de USD 184 millones")
    f = siacam.leer_informe_mineral(t)
    assert f["fecha"] == "2026-10-01" and f["oro"] == 383 and f["plata"] == 55 and f["litio"] == 184
    assert f["acumulado_meses"] == 10 and f["oro_acumulado"] == 4407 and f["plata_acumulado"] == 869
    assert f["oro_anio_anterior"] == 424


def test_datos_informe(tmp_path):
    """Archivo para la web de informes: listas cerradas, fechas del dato al fin del período y faltantes."""
    from datetime import datetime
    from pipeline import datos_informe as di
    serie = [[f"2025-{m:02d}-01", 100 + m] for m in range(1, 13)] + [[f"2026-{m:02d}-01", 115 + m] for m in range(1, 11)]
    fichas = [{"id": "inflacion", "frecuencia": "M", "tipo_valor": "indice", "unidad": "índice",
               "ultimo": {"fecha": "2026-10-01", "valor": 125}, "interanual_ultimo": 13.6, "_serie": serie},
              {"id": "ucii", "frecuencia": "M", "tipo_valor": "tasa", "unidad": "% de la capacidad",
               "ultimo": {"fecha": "2026-08-01", "valor": 58.5}, "interanual_ultimo": -1.1, "_serie": serie[:20]},
              {"id": "desoc_regional", "frecuencia": "T", "tipo_valor": "tasa", "unidad": "% de la PEA",
               "ultimo": {"fecha": "2026-04-01", "valor": 11.5}, "interanual_ultimo": 3.8,
               "_serie": [[f"{a}-{m:02d}-01", 8.0] for a in (2024, 2025) for m in (1, 4, 7, 10)] + [["2026-01-01", 9.0], ["2026-04-01", 11.5]]}]
    cal = pd.DataFrame({"fecha": ["2026-12-15", "2027-03-01"], "titulo": [
        "Índice de precios al consumidor (IPC). Cobertura nacional. Noviembre de 2026",
        "Índice de precios al consumidor (IPC). Cobertura nacional. Enero de 2027"]})
    destino = tmp_path / "datos-informe.json"
    alertas = di.construir(fichas, tmp_path, ahora=datetime(2026, 11, 25, 10, tzinfo=di.ZONA), calendario=cal, destino=destino)
    doc = json.loads(destino.read_text(encoding="utf-8"))
    assert not [a for a in alertas if "inválid" in a or "repetidos" in a]
    ind = {i["id"]: i for i in doc["indicadores"]}
    assert ind["inflacion-mensual"]["fecha_dato"] == "2026-10-31" and ind["inflacion-mensual"]["periodo"] == "2026-10"
    assert ind["inflacion-mensual"]["valor"] == round((125 / 124 - 1) * 100, 1)
    assert ind["utilizacion-capacidad-industrial"]["variacion"]["unidad"] == "p. p."
    assert ind["desocupacion-gran-rosario"]["fecha_dato"] == "2026-06-30" and ind["desocupacion-gran-rosario"]["periodo"] == "2026-T2"
    assert ind["desocupacion-gran-rosario"]["alcance"] == {"nivel": "localidad", "provincia": "Santa Fe", "localidad": "Gran Rosario", "pais": "Argentina"}
    falt = {f["id"] for f in doc["faltantes"]}
    assert "emae" in falt and "tarifa-electrica-industrial" in falt and "inflacion-mensual" not in falt
    assert [a["fecha"] for a in doc["agenda"]] == ["2026-12-15"]
    assert doc["agenda"][0]["evento"] == "Inflación (IPC): dato de noviembre de 2026 (INDEC)"
    assert doc["web"] == "Datos Argentina" and doc["generado"].endswith("-03:00")
    # versión 1.3: serie que termina en el valor publicado, tipo de valor, frecuencia y comparaciones
    assert doc["version"] == "1.3"
    im = ind["inflacion-mensual"]
    assert im["tipo_valor"] == "tasa" and im["frecuencia"] == "mensual" and im["comparar"] == ["mensual", "interanual"]
    assert im["serie"][-1] == {"fecha": "2026-10-31", "valor": im["valor"]} and 13 <= len(im["serie"]) <= 25
    dr = ind["desocupacion-gran-rosario"]
    assert dr["frecuencia"] == "trimestral" and dr["comparar"] == ["interanual"]
    assert [x["fecha"] for x in dr["serie"]][-2:] == ["2026-03-31", "2026-06-30"] and dr["serie"][-1]["valor"] == 11.5
    assert all("grupo" not in i for i in doc["indicadores"])  # ningún grupo llega a 3 miembros en esta prueba


def test_bcra_futuros_planilla():
    """Ítem IV.1.b de la planilla de reservas: formato viejo (punto decimal) y nuevo (coma)."""
    from pipeline.fuentes.bcra_futuros import leer_texto
    viejo = ("Datos Corrientes en millones de USD (final del período) 30/11/15\n"
             "(b) Instrumentos financieros denominados en moneda extranjera y liquidados por otros medios (por\n"
             "ejemplo, en moneda nacional)13\n—derivados financieros (forwards, futuros y opciones) -17,486.91\n"
             "—Posiciones cortas -17,578.02\n—Posiciones largas 91.11\n—otros instrumentos\n")
    nuevo = ("Datos Corrientes en millones de USD (final del período) 30/06/19\n"
             "(b) Instrumentos financieros denominados en moneda extranjera y liquidados por otros medios\n"
             "—derivados financieros (forwards, futuros y opciones) 3.064,47\n—Posiciones cortas -1.822,55\n—Posiciones largas 4.887,02\n")
    a, b = leer_texto(viejo), leer_texto(nuevo)
    assert a == {"fecha": "2015-11", "cortas": 17578.02, "largas": 91.11, "vendida_neta": 17486.91}
    assert b["fecha"] == "2019-06" and b["vendida_neta"] == -3064.47  # el BCRA quedó comprado


def test_finanzas_dl_comunicados():
    """Licitación con VNO en circulación, conversión de una LELINK y stock por instrumento."""
    from pipeline.fuentes import finanzas_dl as f
    lic = ["Resultado de la licitación por efectivo", "26 de noviembre de 2026",
           "e) Instrumentos licitados Dólar Linked:", "TITULOS", "VNO Ofertado (*)", "VNO Adjudicado (*)",
           "Valor Efectivo Adjudicado (*)", "Precio de corte por cada VNO USD 1.000", "TIREA", "VNO Total en Circulación (*)",
           "LETRA DEL TESORO NACIONAL VINCULADA AL DÓLAR ESTADOUNIDENSE CERO CUPÓN CON VENCIMIENTO 10 DE MAYO DE 2027 (D10Y7 - reapertura)",
           "USD 684", "USD 636", "$ 998.818", "USD 975,00", "5,8%", "USD 1.239",
           "BONO DEL TESORO NACIONAL EN MONEDA DUAL TAMAR / DÓLAR LINKED CON VENCIMIENTO 31 DE ENERO DE 2028 (TMVE8 – reapertura)",
           "USD 1.307", "USD 1.047", "$ 1.546.715", "USD 918,00", "7,61%", "USD 5.241",
           "BONO DEL TESORO NACIONAL EN PESOS DUAL TASA FIJA / TAMAR CON VENCIMIENTO 15 DE MARZO DE 2027 (TTM27 - nueva)",
           "$ 100", "$ 90", "$ 90", "$ 1.000", "30%", "$ 90", "(*) Montos expresados en millones."]
    ev = f.leer_licitacion(lic, "2026-11-26", "u1")
    assert [(e["clave"], e["ticker"], e["operacion"], e["valor"]) for e in ev] == [
        ("dl:2027-05-10", "D10Y7", "fijar", 1239.0), ("dual:2028-01-31", "TMVE8", "fijar", 5241.0)]
    conv = ["Resultado de la licitación para la conversión de la LELINK D30N6 en el marco del artículo 2°", "17 de noviembre de 2026",
            "El total adjudicado representa el 60,19% del VNO en circulación de la LELINK D30N6.",
            "LETRA DEL TESORO NACIONAL VINCULADA AL DÓLAR ESTADOUNIDENSE CERO CUPÓN CON VENCIMIENTO 29 DE ENERO DE 2027 (D29E7 - nueva)",
            "USD 3.328", "USD 2.875", "USD 992,33", "USD 2.854", "(*) Montos expresados en millones."]
    ec = f.leer_conversion(conv, "2026-11-17", "u2")
    assert ("dl:2027-01-29", "sumar", 2875.0) in [(e["clave"], e["operacion"], e["valor"]) for e in ec]
    assert ("ticker:D30N6", "sumar", -2854.0) in [(e["clave"], e["operacion"], e["valor"]) for e in ec]
    # stock: dos bonos con el mismo vencimiento se cuentan por separado; la conversión saca lo rescatado
    eventos = pd.DataFrame([
        {"fecha": "2026-10-01", "evento": "licitacion", "clave": "dl:2026-11-30", "ticker": "D30N6", "vencimiento": "2026-11-30", "operacion": "fijar", "valor": 4741.651, "url": ""},
        {"fecha": "2026-10-01", "evento": "licitacion", "clave": "dl:2026-11-30", "ticker": "TV26", "vencimiento": "2026-11-30", "operacion": "fijar", "valor": 100.0, "url": ""},
        *ec]).astype(str)
    s = f.stock_diario(eventos, hasta=pd.Timestamp("2026-12-05"))
    assert round(s.loc["2026-10-15", "dl"], 1) == 4841.7
    assert round(s.loc["2026-11-20", "dl"], 1) == round(4741.651 - 2854 + 100 + 2875, 1)
    assert round(s.loc["2026-12-01", "dl"], 1) == 2875.0  # vencieron D30N6 y TV26


def test_rem_y_tcr_bilateral():
    """REM: inflación mensual esperada; el tipo de cambio real usa el REM en los meses sin IPC."""
    import io
    from openpyxl import Workbook
    from pipeline import transformar
    from pipeline.fuentes import bcra_rem
    wb = Workbook()
    h = wb.active
    h.append([None, "Relevamiento de Expectativas de Mercado (REM)"])
    h.append([None, "Precios minoristas (IPC nivel general-Nacional; INDEC)"])
    h.append([None, "Período", "Referencia", "Mediana", "Promedio"])
    h.append([None, pd.Timestamp("2026-11-30").to_pydatetime(), "var. % mensual", 2.0, 2.1])
    h.append([None, pd.Timestamp("2026-12-31").to_pydatetime(), "var. % mensual", 1.0, 1.1])
    h.append([None, "próx. 12 meses", "var. % i.a.; oct-27", 21.8, 22.0])
    h.append([None, "Precios minoristas (IPC núcleo-Nacional; INDEC)"])
    h.append([None, pd.Timestamp("2026-11-30").to_pydatetime(), "var. % mensual", 9.9, 9.9])
    buf = io.BytesIO(); wb.save(buf)
    rem = bcra_rem.leer(buf.getvalue())
    assert rem.to_dict() == {pd.Timestamp("2026-11-01"): 2.0, pd.Timestamp("2026-12-01"): 1.0}
    meses = pd.date_range("2015-12-01", "2026-12-01", freq="MS")
    tc = pd.Series(100.0, index=meses)
    ipc = pd.Series(100.0, index=meses[:-2])
    cpi = pd.Series(1.0, index=meses[:-1])
    tcr, aviso = transformar.tcr_bilateral(tc, ipc, cpi, rem, "2015-12-01")
    assert tcr.iloc[0] == 100 and round(tcr["2026-11-01"], 2) == round(100 / 1.02, 2)
    assert round(tcr["2026-12-01"], 2) == round(100 / (1.02 * 1.01), 2) and "REM" in aviso


def test_compuestos_config():
    """Cada gráfico compuesto nombra indicadores que existen; los marcados como miembros no se muestran solos."""
    import yaml
    c = yaml.safe_load(open(Path(__file__).resolve().parents[1] / "indicadores.yaml", encoding="utf-8"))
    ids = {i["id"]: i for i in c["indicadores"]}
    for k in c.get("compuestos", []):
        assert all(m in ids for m in k["miembros"]), k["id"]
        assert k["forma"] in ("apilado", "doble_eje")
        if k["forma"] == "apilado":
            assert set(k["apilar"]) | {k["total"]} <= set(k["miembros"])
        else:
            assert {k["izquierda"], k["derecha"]} <= set(k["miembros"])
    for i in ids.values():
        if i.get("compuesto"):
            assert any(i["id"] in k["miembros"] for k in c["compuestos"] if k["id"] == i["compuesto"])
