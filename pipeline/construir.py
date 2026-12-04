"""Orquestador: baja las series, procesa y escribe los archivos para el sitio.

Uso:
    python -m pipeline.construir            # descarga todo y regenera
    python -m pipeline.construir --offline  # usa los datos crudos guardados (sin red)
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import yaml

from . import calidad, diseno, distribucion, encuestas, mapas, poblacion, transformar, rubros, tablas, vistas, datos_informe
from .fuentes import extraer

RAIZ = Path(__file__).resolve().parents[1]
CRUDOS = RAIZ / "data" / "crudos"
PROCESADOS = RAIZ / "data" / "procesados"
SALIDA = RAIZ / "sitio" / "public" / "datos"


def cargar_config() -> dict:
    with open(RAIZ / "indicadores.yaml", encoding="utf-8") as f:
        return yaml.safe_load(f)


def leer_crudo(nombre: str) -> pd.Series | None:
    ruta = CRUDOS / f"{nombre}.csv"
    if not ruta.exists():
        return None
    df = pd.read_csv(ruta, parse_dates=["fecha"])
    return pd.Series(df["valor"].values, index=df["fecha"], dtype=float)


def guardar_crudo(nombre: str, s: pd.Series) -> None:
    CRUDOS.mkdir(parents=True, exist_ok=True)
    pd.DataFrame({"fecha": s.index.strftime("%Y-%m-%d"), "valor": s.values}).to_csv(CRUDOS / f"{nombre}.csv", index=False)


def combinar_con_anterior(nombre: str, nueva: pd.Series, anterior: pd.Series | None) -> tuple[pd.Series, str | None]:
    """Si la fuente devuelve mucho menos historia que la guardada (p. ej. solo el último dato), no se
    pisa la serie: se completa con los datos anteriores y se avisa en el informe."""
    if anterior is None or anterior.empty:
        return nueva, None
    corta = len(nueva) < 0.5 * len(anterior) and nueva.index.min() > anterior.index.min() + pd.DateOffset(years=2)
    if not corta:
        return nueva, None
    combinada = nueva.combine_first(anterior).sort_index()
    return combinada, (f"{nombre}: la fuente devolvió solo {len(nueva)} datos (desde {nueva.index.min():%Y-%m}); "
                       f"se conservó la historia anterior ({len(anterior)} datos)")


def descargar(config: dict, offline: bool, solo_fuentes: set | None = None) -> tuple[dict, list[str]]:
    """solo_fuentes: en la actualización diaria se bajan solo esas fuentes (cotizaciones y riesgo país);
    el resto se toma de los datos crudos guardados."""
    crudas, alertas = {}, []
    for nombre, definicion in config["series"].items():
        anterior = leer_crudo(nombre)
        if offline or (solo_fuentes is not None and definicion.get("fuente") not in solo_fuentes and not definicion.get("diaria")):
            if anterior is None:
                alertas.append(f"{nombre}: sin datos guardados")
                continue
            crudas[nombre] = anterior
            continue
        try:
            nueva = extraer(definicion)
            if nueva.empty:
                raise RuntimeError("respuesta vacía")
            nueva, aviso = combinar_con_anterior(nombre, nueva, anterior)
            if aviso:
                alertas.append(aviso)
        except Exception as e:  # una fuente caída no frena el resto
            alertas.append(f"{nombre}: error al descargar ({e}); se conserva el dato anterior")
            if anterior is not None:
                crudas[nombre] = anterior
            continue
        alertas += calidad.revisar(nombre, transformar.a_mensual(nueva, definicion.get("agregacion", "promedio")),
                                   transformar.a_mensual(anterior, definicion.get("agregacion", "promedio")) if anterior is not None else None,
                                   solo_historia=bool(definicion.get("solo_historia")))
        guardar_crudo(nombre, nueva)
        crudas[nombre] = nueva
    return crudas, alertas


def procesar(config: dict, crudas: dict) -> tuple[dict[str, pd.Series], list[str]]:
    """Lleva todo a mensual y arma empalmes y cálculos. Si falta un insumo, el derivado
    se omite con una alerta en lugar de frenar la actualización."""
    alertas = []
    mensuales = {n: transformar.a_mensual(s, config["series"][n].get("agregacion", "promedio"))
                 for n, s in crudas.items()}
    for n, s in mensuales.items():  # series publicadas con rezago: se asigna cada dato a su mes de referencia
        if config["series"][n].get("desplazar_meses"):
            mensuales[n] = s.set_axis(s.index + pd.DateOffset(months=int(config["series"][n]["desplazar_meses"])))
    # Datos con fecha futura (p. ej. aumentos del salario mínimo ya fijados por resolución): se guardan
    # en crudos pero no se publican hasta que llega su mes (tampoco habría IPC para deflactarlos).
    mes_actual = pd.Timestamp.today().to_period("M").to_timestamp()
    for n, s in list(mensuales.items()):
        if config["series"][n].get("admite_futuros"):  # p. ej. expectativas de inflación del REM
            continue
        futuros = s[s.index > mes_actual]
        if len(futuros):
            mensuales[n] = s[s.index <= mes_actual]
            alertas.append(f"{n}: {len(futuros)} datos con fecha futura (hasta {futuros.index[-1]:%Y-%m}) quedan guardados y se publican al llegar su mes")
    for nombre, tramos in config.get("empalmes", {}).items():
        faltan = [t["serie"] for t in tramos if t["serie"] not in mensuales]
        if faltan:
            alertas.append(f"{nombre}: falta {', '.join(faltan)}, no se arma el empalme")
            continue
        mensuales[nombre] = transformar.empalmar([(mensuales[t["serie"]], t.get("hasta")) for t in tramos])
    for nombre, c in config.get("calculos", {}).items():
        if c["operacion"] == "suma_desde_inicio":  # suma; antes del primer dato de una serie, esa serie vale 0
            faltan = [x for x in c["series"] if x not in mensuales]
            if faltan:
                alertas.append(f"{nombre}: falta {', '.join(faltan)}, no se calcula")
                continue
            partes = pd.concat([mensuales[x] for x in c["series"]], axis=1)
            hasta = min(mensuales[x].index.max() for x in c["series"])  # hasta el último mes con todas las partes
            for col in partes.columns:  # antes del primer dato la serie vale 0; un hueco en el medio queda sin dato
                partes.loc[partes.index < partes[col].first_valid_index(), col] = 0.0
            mensuales[nombre] = partes.dropna().sum(axis=1)[lambda x: x.index <= hasta]
            continue
        if c["operacion"] == "tcr_bilateral":
            faltan = [c[k] for k in ("tc", "ipc", "cpi") if c[k] not in mensuales]
            if faltan:
                alertas.append(f"{nombre}: falta {', '.join(faltan)}, no se calcula")
                continue
            mensuales[nombre], aviso = transformar.tcr_bilateral(mensuales[c["tc"]], mensuales[c["ipc"]], mensuales[c["cpi"]],
                                                                 mensuales.get(c.get("esperada")), c["base"])
            if aviso:
                alertas.append(f"{nombre}: {aviso}")
            continue
        if c["operacion"] == "combinacion":  # suma ponderada: {serie: coeficiente, ...}
            faltan = [x for x in c["terminos"] if x not in mensuales]
            if faltan:
                alertas.append(f"{nombre}: falta {', '.join(faltan)}, no se calcula")
                continue
            partes = pd.concat([mensuales[x] * k for x, k in c["terminos"].items()], axis=1, join="inner")
            mensuales[nombre] = partes.sum(axis=1)
            continue
        if c["operacion"] == "promedio":  # promedio simple de varias series (p. ej. deciles de un estrato)
            faltan = [x for x in c["series"] if x not in mensuales]
            if faltan:
                alertas.append(f"{nombre}: falta {', '.join(faltan)}, no se calcula")
                continue
            mensuales[nombre] = pd.concat([mensuales[x] for x in c["series"]], axis=1, join="inner").mean(axis=1)
            continue
        if c["operacion"] == "indice_equiponderado":
            presentes = [x for x in c["series"] if x in mensuales]
            if len(presentes) < 3:
                alertas.append(f"{nombre}: muy pocas series disponibles, no se calcula")
                continue
            if len(presentes) < len(c["series"]):
                alertas.append(f"{nombre}: faltan {', '.join(x for x in c['series'] if x not in mensuales)}")
            mensuales[nombre] = transformar.indice_equiponderado([mensuales[x] for x in presentes])
            continue
        if c["operacion"] == "presion_anual":
            faltan = [c[k] for k in ("nacional", "provincial", "pib") if c[k] not in mensuales]
            if faltan:
                alertas.append(f"{nombre}: falta {', '.join(faltan)}, no se calcula")
                continue
            mensuales.update(transformar.presion_anual(mensuales[c["nacional"]], mensuales[c["provincial"]],
                                                       mensuales[c["pib"]], mensuales.get(c.get("informalidad"))))
            continue
        if c["operacion"] == "reservas_netas":
            claves = ["reservas", "encajes", "depositos_usd", "swap_yuan", "cny", "organismos", "pases", "pase_2016", "swap_eeuu"]
            faltan = [c[k] for k in claves if c[k] not in mensuales]
            if faltan:
                alertas.append(f"{nombre}: falta {', '.join(faltan)}, no se calcula")
                continue
            m = {k: mensuales[c[k]] for k in claves}
            usd = lambda s: (s / mensuales[c["tc_balance"]]).dropna() / 1000  # miles de pesos -> millones de US$
            mensuales.update(transformar.reservas_netas(
                m["reservas"], usd(m["encajes"]), m["depositos_usd"], m["swap_yuan"], m["cny"],
                usd(m["organismos"]), usd(m["pases"]), m["pase_2016"], m["swap_eeuu"]))
            continue
        if c["operacion"] == "indice_ponderado":  # índice de pesos fijos, cada componente con base 100 en c["base"]
            faltan = [x for x in c["series"] if x not in mensuales]
            if faltan:
                alertas.append(f"{nombre}: falta {', '.join(faltan)}, no se calcula")
                continue
            mensuales[nombre] = transformar.indice_ponderado([mensuales[x] for x in c["series"]], c["pesos"], c["base"])
            continue
        if c["operacion"] == "stock_sobre_flujo_anual":  # saldo / flujo anual (4 trimestres anualizados), en %
            faltan = [x for x in (c["a"], c["b"]) if x not in mensuales]
            if faltan:
                alertas.append(f"{nombre}: falta {', '.join(faltan)}, no se calcula")
                continue
            mensuales[nombre] = transformar.stock_sobre_flujo_anual(mensuales[c["a"]], mensuales[c["b"]], c.get("factor", 1),
                                                                    mensuales.get(c.get("multiplicar")))
            continue
        if c["operacion"] == "porcentaje_de":  # (a × multiplicar) / (b / divisor_b) en %, trimestral
            insumos = [c["a"], c["b"]] + ([c["multiplicar"]] if c.get("multiplicar") else [])
            faltan = [x for x in insumos if x not in mensuales]
            if faltan:
                alertas.append(f"{nombre}: falta {', '.join(faltan)}, no se calcula")
                continue
            mensuales[nombre] = transformar.porcentaje_de(mensuales[c["a"]], mensuales[c["b"]],
                                                          mensuales.get(c.get("multiplicar")), c.get("divisor_b", 1), c.get("acumular", 1))
            continue
        if c["operacion"] == "porcentaje_pib":  # flujo mensual de 12 meses / PIB nominal de 4 trimestres, en %
            faltan = [x for x in (c["a"], c["b"]) if x not in mensuales]
            if faltan:
                alertas.append(f"{nombre}: falta {', '.join(faltan)}, no se calcula")
                continue
            mensuales[nombre] = transformar.porcentaje_pib(mensuales[c["a"]], mensuales[c["b"]])
            continue
        faltan = [x for x in (c["a"], c["b"]) if x not in mensuales]
        if faltan:
            alertas.append(f"{nombre}: falta {', '.join(faltan)}, no se calcula")
            continue
        mensuales[nombre] = transformar.calcular(c["operacion"], mensuales[c["a"]], mensuales[c["b"]])
    return mensuales, alertas


FUENTES_ARCHIVO = {"oede": "Secretaría de Trabajo (OEDE)", "escribanos": "Colegio de Escribanos de la Ciudad de Buenos Aires", "indec": "INDEC", "bcra": "BCRA", "finanzas": "Secretaría de Finanzas", "hacienda": "Secretaría de Hacienda", "economia": "Ministerio de Economía", "arca": "ARCA (ex AFIP)", "provincias": "Dirección Nacional de Recursos Provinciales (direcciones de rentas provinciales)", "mineria": "Secretaría de Minería (informe mensual Origen provincial de las exportaciones mineras, con datos de Aduana)"}


def nombre_fuente(definicion: dict) -> str:
    """Clave de fuente para el sitio; en las planillas se toma el organismo del lector (indec_..., finanzas_...)."""
    if not definicion:
        return "cálculo propio"
    if definicion.get("fuente") == "archivo":
        return FUENTES_ARCHIVO.get(definicion.get("lector", "").split("_")[0], "archivo")
    return definicion.get("fuente", "cálculo propio")


def preparar(nombre: str, ind: dict, mensuales: dict, deflactores: dict) -> pd.Series | None:
    """Serie lista para publicar: escala, moneda constante, acumulado de 12 meses y sin fechas futuras."""
    s = mensuales.get(nombre)
    if s is None or s.empty:
        return None
    if ind.get("escala"):
        s = s * ind["escala"]
    moneda = ind.get("moneda")
    if moneda:
        if deflactores.get(moneda) is None:
            return None
        s = transformar.a_moneda_constante(s, deflactores[moneda])
    if ind.get("acumulado_12m"):
        s = transformar.acumulado_12m(s)
    # algunas fuentes publican valores ya anunciados para meses futuros (p. ej. el salario mínimo)
    s = s[s.index <= pd.Timestamp.today().normalize()]
    return None if s.empty else s


def construir_indicadores(config: dict, mensuales: dict) -> tuple[list[dict], list[str]]:
    params, gestiones = config["parametros"], config["gestiones"]
    deflactores = {"ARS": mensuales.get("ipc"), "USD": mensuales.get("cpi_eeuu")}
    inicio = pd.Timestamp(params["inicio_historico"]) - pd.DateOffset(months=1)
    base = pd.Timestamp(params["base_gestion_actual"])
    fichas, alertas = [], []

    def una(ind):
        s = preparar(ind["serie"], ind, mensuales, deflactores)
        if s is None:
            alertas.append(f"{ind['id']}: sin datos, no se publica")
            return None
        try:
            calc = vistas.calcular_vistas(s, ind["tipo_valor"], params, gestiones, ind.get("vista_historica", "nivel"))
        except Exception as e:  # un indicador con problemas no frena el resto
            alertas.append(f"{ind['id']}: error al calcular las vistas ({e}), no se publica")
            return None
        ficha = {
            "id": ind["id"], "nombre": ind["nombre"], "seccion": ind["seccion"], "unidad": ind["unidad"],
            "tipo_valor": ind["tipo_valor"], "frecuencia": ind.get("frecuencia", "M"),
            "fuente": ind.get("fuente") or nombre_fuente(config["series"].get(ind["serie"], {})),
            "nota": ind.get("nota", ""), "portada": bool(ind.get("portada")), "grupo": ind.get("grupo"),
            **({"compuesto": ind["compuesto"]} if ind.get("compuesto") else {}),
            **({"vista_inicial": ind["vista_inicial"]} if ind.get("vista_inicial") else {}),
            "ultimo": {"fecha": s.index[-1].strftime("%Y-%m-%d"), "valor": round(float(s.iloc[-1]), 4)},
            **calc,
            "_serie": vistas.como_lista(s[s.index >= inicio]),
        }
        # Serie desestacionalizada: la variación mensual se toma de ella y se dibuja junto a la original
        if ind.get("desestacionalizada"):
            d = preparar(ind["desestacionalizada"], ind, mensuales, deflactores)
            if d is None:
                alertas.append(f"{ind['id']}: falta la serie desestacionalizada")
            else:
                ficha["desest"] = {
                    "intermensual": vistas._finito(vistas.intermensual(d, ind["tipo_valor"])),
                    "fecha": d.index[-1].strftime("%Y-%m-%d"),
                    "gestion_actual": vistas.como_lista(d[d.index > base]),
                    "desde_2003": vistas.como_lista(d[d.index >= inicio]),
                }
        return ficha

    for ind in config["indicadores"]:
        ficha = una(ind)
        if ficha is None:
            continue
        fichas.append(ficha)
        # Variantes (p. ej. una provincia): mismo indicador con otra serie, elegible desde un menú
        # de la ficha. Se publican como archivos aparte pero no ocupan lugar en la grilla.
        if ind.get("variantes"):
            menu = [{"id": ind["id"], "nombre": ind.get("variante_principal", "Total")}]
            for serie, etiqueta in ind["variantes"].items():
                # cada variante puede tener su propia fuente (p. ej. otro instituto de estadística)
                v = una({**ind, "id": serie, "serie": serie, "portada": False, "variantes": None,
                         "fuente": (ind.get("fuentes_variantes") or {}).get(serie),
                         "nombre": ind.get("nombre_variante", "{}").format(etiqueta)})
                if v is not None:
                    v["variante_de"] = ind["id"]
                    fichas.append(v)
                    menu.append({"id": serie, "nombre": etiqueta})
            for f in fichas:
                if f["id"] == ind["id"] or f.get("variante_de") == ind["id"]:
                    f["variantes"] = menu
    return fichas, alertas


def ultimo_dia(series: list[str]) -> str | None:
    """Último día con dato de las series diarias que alimentan un gráfico (el mes en curso es un promedio parcial)."""
    dias = [s.index.max() for s in (leer_crudo(n) for n in series) if s is not None and not s.empty]
    return min(dias).strftime("%Y-%m-%d") if dias else None


def escribir(fichas: list[dict], mensuales: dict, alertas: list[str], config: dict | None = None) -> None:
    SALIDA.mkdir(parents=True, exist_ok=True)
    PROCESADOS.mkdir(parents=True, exist_ok=True)
    ahora = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    for f in fichas:
        f["actualizado"] = ahora
        serie = f.pop("_serie")
        (SALIDA / f"{f['id']}.json").write_text(json.dumps(f, ensure_ascii=False, allow_nan=False), encoding="utf-8")
        # el CSV de descarga es la serie en nivel (moneda constante cuando corresponde), desde 2003
        pd.DataFrame(serie, columns=["fecha", "valor"]).to_csv(SALIDA / f"{f['id']}.csv", index=False)
    portada = [{k: f[k] for k in ("id", "nombre", "unidad", "ultimo", "intermensual", "interanual_ultimo")}
               for f in fichas if f["portada"] and not f.get("variante_de")]
    # Los indicadores que forman parte de un grupo (p. ej. el EMAE por sector) se muestran
    # dentro de una sola ficha: el índice lleva la entrada del grupo en el lugar del primero.
    grupos = {g["id"]: g for g in (config or {}).get("grupos", [])}
    compuestos = {c["id"]: c for c in (config or {}).get("compuestos", [])}
    publicadas = {f["id"] for f in fichas}
    indice, vistos = [], set()
    for f in fichas:
        g = f.get("grupo")
        if f.get("variante_de"):
            continue
        k = f.get("compuesto")
        if k:  # gráfico de varias series (áreas apiladas o dos ejes): va en el lugar de su primer miembro
            if k not in vistos and k in compuestos:
                vistos.add(k)
                c = compuestos[k]
                miembros = [m for m in c["miembros"] if m in publicadas]
                if len(miembros) == len(c["miembros"]):
                    indice.append({"id": k, "tipo": "compuesto", **{x: c[x] for x in c if x != "id"},
                                   "ultimo_dia": ultimo_dia(c.get("dias", []))})
            continue
        if not g:
            indice.append({k: f[k] for k in ("id", "nombre", "seccion")})
        elif g not in vistos and g in grupos:
            vistos.add(g)
            miembros = [x["id"] for x in fichas if x.get("grupo") == g]
            indice.append({"id": g, "nombre": grupos[g]["nombre"], "seccion": grupos[g]["seccion"], "tipo": "grupo",
                           "nota": grupos[g].get("nota", ""), "ranking": grupos[g].get("ranking", "variacion"),
                           "unidad_ranking": grupos[g].get("unidad_ranking", ""), "escala_ranking": grupos[g].get("escala_ranking", 1),
                           "sufijo_ranking": grupos[g].get("sufijo_ranking", " mil"), "fecha_comun": bool(grupos[g].get("fecha_comun")),
                           "miembros": miembros})
    (SALIDA / "portada.json").write_text(json.dumps(portada, ensure_ascii=False), encoding="utf-8")
    (SALIDA / "indice.json").write_text(json.dumps(indice, ensure_ascii=False), encoding="utf-8")
    largo = pd.concat([pd.DataFrame({"serie": n, "fecha": s.index, "valor": s.values}) for n, s in mensuales.items()])
    largo.to_parquet(PROCESADOS / "series.parquet", index=False)
    informe = [f"# Informe de actualización {ahora}", "", f"Indicadores publicados: {len(fichas)}", ""]
    informe += ["## Alertas", ""] + ([f"- {a}" for a in alertas] or ["- Sin alertas"])
    (RAIZ / "data" / "informe.md").write_text("\n".join(informe) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true", help="usar datos crudos guardados")
    parser.add_argument("--diario", action="store_true",
                        help="actualización diaria: baja solo las series del BCRA y ArgentinaDatos (cotizaciones, riesgo país) y las marcadas 'diaria'; el resto, de los datos guardados")
    args = parser.parse_args()
    config = cargar_config()
    crudas, alertas = descargar(config, args.offline, {"bcra", "argentinadatos"} if args.diario else None)
    args.offline = args.offline or args.diario  # mapas y calendario no se rehacen en la corrida diaria
    mensuales, alertas_proc = procesar(config, crudas)
    alertas += alertas_proc
    fichas, alertas_ind = construir_indicadores(config, mensuales)
    alertas_mapas = [] if args.offline else mapas.construir(mensuales, config["parametros"], SALIDA) + distribucion.construir(SALIDA) + encuestas.construir(SALIDA) + poblacion.construir(SALIDA) + diseno.huecos(config, {f['id'] for f in fichas})
    alertas_mapas += tablas.construir(SALIDA)
    alertas_mapas += rubros.construir(config, fichas, SALIDA)
    try:  # archivo para la web de informes de Plexum; si falla no frena la publicación
        alertas_mapas += datos_informe.construir(fichas, SALIDA / "mapas", offline=args.offline)
    except Exception as e:
        alertas_mapas.append(f"datos-informe.json: no se pudo generar ({e})")
    escribir(fichas, mensuales, alertas + alertas_ind + alertas_mapas, config)
    print(f"Listo: {len(fichas)} indicadores, {len(alertas + alertas_ind + alertas_mapas)} alertas (ver data/informe.md)")


if __name__ == "__main__":
    main()
