"use strict";

/* ---------- Configuración ---------- */

const DATOS = "datos/";
const GESTIONES = [
  { nombre: "Néstor Kirchner", corto: "Kirchner", desde: "2003-05-25", hasta: "2007-12-10" },
  { nombre: "Cristina Fernández de Kirchner I", corto: "CFK I", desde: "2007-12-10", hasta: "2011-12-10" },
  { nombre: "Cristina Fernández de Kirchner II", corto: "CFK II", desde: "2011-12-10", hasta: "2015-12-10" },
  { nombre: "Mauricio Macri", corto: "Macri", desde: "2015-12-10", hasta: "2019-12-10" },
  { nombre: "Alberto Fernández", corto: "Fernández", desde: "2019-12-10", hasta: "2023-12-10" },
  { nombre: "Javier Milei", corto: "Milei", desde: "2023-12-10", hasta: null },
];
const COLORES = ["--s1", "--s2", "--s3", "--s4", "--s5", "--s6"];
const ORDEN_SECCIONES = ["Precios", "Actividad", "Consumo", "Empleo e ingresos", "Pobreza y programas sociales", "Población",
  "Santa Fe, Córdoba y AMBA", "Sector externo e inversión", "Estado y fiscal", "Deuda pública", "Dólar y finanzas", "Crédito y alquileres", "Seguridad", "Opinión pública"];
const FUENTES = {
  datosgobar: "INDEC y organismos nacionales (datos.gob.ar)",
  bcra: "BCRA",
  argentinadatos: "ArgentinaDatos",
  fred: "FRED",
  encuestas: "Encuestadoras (carga manual con fuente)",
  yahoo: "Yahoo Finance",
  "cálculo propio": "Cálculo propio",
  indec_api: "INDEC (API de datos)",
};
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MESES_LARGO = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
  "septiembre", "octubre", "noviembre", "diciembre"];

const nf = (dec) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const fmt = (v, dec = 1) => (v == null || !isFinite(v) ? "s/d" : nf(dec).format(v));
const signo = (v, dec = 1) => (v == null || !isFinite(v) ? "s/d" : (v > 0 ? "+" : v < 0 ? "−" : "") + nf(dec).format(Math.abs(v)));
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const el = (tag, attrs = {}, ...hijos) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const h of hijos) if (h != null) e.append(h);
  return e;
};
const slug = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
const fecha = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d || 1); };

function periodo(f, frecuencia) {
  const d = fecha(f);
  if (frecuencia === "T") return `${["I", "II", "III", "IV"][Math.floor(d.getMonth() / 3)]} trim. ${d.getFullYear()}`;
  if (frecuencia === "S") return `${d.getMonth() < 6 ? "1.er" : "2.º"} sem. ${d.getFullYear()}`;
  if (frecuencia === "A") return String(d.getFullYear());
  return `${MESES_LARGO[d.getMonth()]} ${d.getFullYear()}`;
}

/* ---------- Unidades y formato ---------- */

// Para montos "millones de ...": elige la magnitud según el valor más grande.
function magnitud(unidad, maxAbs) {
  const m = unidad.match(/^millones de (.*)$/);
  if (!m) return { div: 1, unidad };
  if (maxAbs >= 1e6) return { div: 1e6, unidad: `billones de ${m[1]}` };
  if (maxAbs >= 1e3) return { div: 1e3, unidad: `miles de millones de ${m[1]}` };
  return { div: 1, unidad };
}
function decimales(v) {
  const a = Math.abs(v);
  return a >= 100 ? 0 : a >= 10 ? 1 : 2;
}
function valorConUnidad(v, unidad) {
  if (/^pesos de hoy/.test(unidad)) return { num: "$ " + fmt(v, 0), resto: unidad.replace(/^pesos de hoy/, "de hoy") };
  const mg = magnitud(unidad, Math.abs(v));
  const x = v / mg.div;
  if (unidad === "% de la PEA" || unidad === "%" || unidad === "% TNA") return { num: fmt(x, 1) + "%", resto: unidad.replace(/^%\s*/, "") };
  return { num: fmt(x, decimales(x)), resto: mg.unidad };
}
// Sufijo para diferencias (tipos tasa y saldo)
function sufijoDiferencia(f) {
  if (/%/.test(f.unidad)) return " pp";
  if (f.unidad === "puntos básicos") return " pb";
  return "";
}
const esDiferencia = (f) => f.tipo_valor === "tasa" || f.tipo_valor === "saldo";
// Índices y valores a precios de un año base: se destaca la variación, no el nivel
const esIndice = (f) => (/índice/.test(f.unidad) || /de 2004/.test(f.unidad)) && f.tipo_valor !== "tasa";

function cifraPrincipal(f) {
  // Con serie desestacionalizada, la variación mensual se toma de ella (convención de INDEC)
  if (f.desest && f.desest.intermensual != null && !esDiferencia(f)) {
    const base = esIndice(f) ? { grande: signo(f.interanual_ultimo) + "%", etiqueta: "interanual" }
      : (() => { const vu = valorConUnidad(f.ultimo.valor, f.unidad); return { grande: vu.num, etiqueta: vu.resto }; })();
    return { ...base, chica: `${signo(f.desest.intermensual)}% vs. mes anterior (desest.)` };
  }
  const variacionMensual = esDiferencia(f)
    ? (f.tipo_valor === "saldo" ? signoMonto(f.intermensual, f.unidad) : signo(f.intermensual, decimales(f.intermensual || 0)) + sufijoDiferencia(f))
    : signo(f.intermensual) + "%";
  const contra = f.frecuencia === "T" ? "vs. trimestre anterior" : f.frecuencia === "S" ? "vs. semestre anterior" : f.frecuencia === "A" ? "vs. año anterior" : "vs. mes anterior";
  if (f.vista_historica === "mensual") {
    return { grande: fmt(f.intermensual) + "%", etiqueta: "mensual", chica: `interanual ${fmt(f.interanual_ultimo)}%` };
  }
  if (esIndice(f)) {
    return { grande: signo(f.interanual_ultimo) + "%", etiqueta: "interanual", chica: `${variacionMensual} ${contra}` };
  }
  const vu = valorConUnidad(f.ultimo.valor, f.unidad);
  // series anuales: además, el cambio desde el último año antes del gobierno actual (2023)
  const g = (f.vistas && f.vistas.gestion_actual) || [];
  const extra = f.frecuencia === "A" && !esDiferencia(f) && g.length >= 3 && g[0][1]
    ? ` · ${signo((g[g.length - 1][1] / g[0][1] - 1) * 100)}% vs. ${g[0][0].slice(0, 4)}` : "";
  return { grande: vu.num, etiqueta: vu.resto, chica: `${variacionMensual} ${contra}${extra}` };
}
function signoMonto(v, unidad) {
  const mg = magnitud(unidad, Math.abs(v));
  const corto = mg.unidad.replace(/^miles de millones.*/, "mil millones").replace(/^billones.*/, "billones").replace(/^millones.*/, "millones");
  return signo(v / mg.div, decimales(v / mg.div)) + " " + corto;
}

/* ---------- Vistas ---------- */

const VISTAS = [
  { id: "interanual", texto: "Interanual" },
  { id: "gestion_actual", texto: "Gestión actual" },
  { id: "desde_2003", texto: "Desde 2003" },
  { id: "comparativa", texto: "Por gestión" },
];

function describirVista(f, vista) {
  const dif = esDiferencia(f);
  switch (vista) {
    case "interanual":
      return dif ? "Diferencia contra el mismo período del año anterior." : "Variación % contra el mismo período del año anterior.";
    case "gestion_actual":
      if (f.vista_historica === "mensual") return "Variación % mensual desde diciembre de 2023.";
      if (f.frecuencia === "A") return "Serie en su unidad desde 2023, el último año antes de asumir el gobierno actual.";
      if (f.frecuencia === "T") return "Serie en su unidad desde el cuarto trimestre de 2023, el último antes de asumir el gobierno actual.";
      return "Serie en su unidad desde diciembre de 2023.";
    case "desde_2003":
      return f.vista_historica === "mensual" ? "Variación % mensual desde 2003." : "Serie en su unidad desde 2003 o desde el primer dato disponible.";
    case "comparativa":
      return dif ? "Diferencia interanual de cada mes, por meses de mandato." : "Variación % interanual de cada mes, por meses de mandato."
  }
}

// Devuelve { series, tipoX, formatoY, referencia, unidadEje, bandas }
function prepararVista(f, vista) {
  const v = f.vistas[vista];
  const dif = esDiferencia(f);
  const puntos = (lista) => lista.map(([x, y]) => [typeof x === "string" ? fecha(x) : x, y]);
  if (vista === "comparativa") {
    const series = GESTIONES.map((g, i) => ({ nombre: g.corto, color: css(COLORES[i]), puntos: v[g.nombre] ? puntos(v[g.nombre]) : null, grueso: i === GESTIONES.length - 1 }))
      .filter((s) => s.puntos && s.puntos.length);
    return { series, tipoX: "meses", ...formatoY(f, vista, series), referencia: 0, bandas: false };
  }
  const conDesest = f.desest && (vista === "gestion_actual" || vista === "desde_2003") && f.vista_historica !== "mensual";
  const series = conDesest
    ? [{ nombre: "Original", color: css("--tinta-3"), puntos: puntos(v), grueso: false },
       { nombre: "Desestacionalizada", color: css("--s1"), puntos: puntos(f.desest[vista]), grueso: true }]
    : [{ nombre: f.nombre, color: css("--s1"), puntos: puntos(v), grueso: true }];
  const ref = vista === "interanual" ? 0 : (f.vista_historica === "mensual" || f.tipo_valor === "saldo" ? 0 : null);
  return { series, tipoX: "fecha", ...formatoY(f, vista, series), referencia: ref, bandas: vista !== "gestion_actual" };
}

function formatoY(f, vista, series) {
  const maxAbs = Math.max(...series.flatMap((s) => s.puntos.map((p) => Math.abs(p[1]))), 0);
  const dif = esDiferencia(f);
  const enNivel = vista === "desde_2003" || vista === "gestion_actual";
  const porcentaje = ((vista === "interanual" || vista === "comparativa") && !dif) || (enNivel && f.vista_historica === "mensual");
  if (porcentaje) return { eje: (y) => fmt(y, decimales(maxAbs) > 1 ? 1 : 0) + "%", tip: (y) => fmt(y, 1) + "%", unidadEje: "" };
  const mg = magnitud(f.unidad, maxAbs);
  const suf = dif && !enNivel ? sufijoDiferencia(f) : "";
  const dec = decimales(maxAbs / mg.div);
  return {
    eje: (y) => fmt(y / mg.div, Math.max(0, dec - 1)) + suf,
    tip: (y) => (dif && !enNivel ? signo(y / mg.div, dec) : fmt(y / mg.div, dec)) + suf,
    unidadEje: enNivel || f.tipo_valor === "saldo" ? mg.unidad : "",
  };
}

/* ---------- Gráfico de líneas (SVG) ---------- */

function ticksLindos(min, max, n = 5) {
  if (min === max) { min -= 1; max += 1; }
  const paso0 = (max - min) / n;
  const pot = Math.pow(10, Math.floor(Math.log10(paso0)));
  const paso = [1, 2, 2.5, 5, 10].map((m) => m * pot).find((p) => p >= paso0);
  const ini = Math.floor(min / paso) * paso, fin = Math.ceil(max / paso) * paso;
  const t = [];
  for (let v = ini; v <= fin + paso / 2; v += paso) t.push(+v.toFixed(10));
  return t;
}

const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

function dibujar(contenedor, cfg) {
  contenedor.innerHTML = "";
  const W = contenedor.clientWidth || 400, H = contenedor.clientHeight || 240;
  const m = { t: cfg.unidadEje ? 26 : 14, r: 10, b: 24, l: 46 };
  const xs = cfg.series.flatMap((s) => s.puntos.map((p) => +p[0]));
  const ys = cfg.series.flatMap((s) => s.puntos.map((p) => p[1]));
  if (cfg.referencia != null) ys.push(cfg.referencia);
  const ty = ticksLindos(Math.min(...ys), Math.max(...ys));
  const y0 = ty[0], y1 = ty[ty.length - 1];
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const X = (x) => m.l + ((+x - x0) / (x1 - x0 || 1)) * (W - m.l - m.r);
  const Y = (y) => m.t + (1 - (y - y0) / (y1 - y0 || 1)) * (H - m.t - m.b);
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": cfg.titulo });

  // Bandas de gestión (vistas en el tiempo)
  if (cfg.bandas && cfg.tipoX === "fecha") {
    GESTIONES.forEach((g, i) => {
      const a = Math.max(+fecha(g.desde), x0), b = Math.min(g.hasta ? +fecha(g.hasta) : x1, x1);
      if (b <= a) return;
      if (i % 2 === 0) svg.append(svgEl("rect", { class: "banda", x: X(a), y: m.t, width: X(b) - X(a), height: H - m.t - m.b }));
      if (X(b) - X(a) > 34) {
        const t = svgEl("text", { class: "banda-txt", x: X(a) + 4, y: m.t + 11 });
        t.textContent = g.corto;
        svg.append(t);
      }
    });
  }
  // Grilla y eje Y
  for (const t of ty) {
    svg.append(svgEl("line", { class: "grilla-h", x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t) }));
    const tx = svgEl("text", { x: m.l - 6, y: Y(t) + 4, "text-anchor": "end" });
    tx.textContent = cfg.eje(t);
    svg.append(tx);
  }
  if (cfg.unidadEje) {
    const u = svgEl("text", { x: m.l - 40, y: 12 });
    u.textContent = cfg.unidadEje;
    svg.append(u);
  }
  if (cfg.referencia != null && cfg.referencia >= y0 && cfg.referencia <= y1) {
    svg.append(svgEl("line", { class: "ref", x1: m.l, x2: W - m.r, y1: Y(cfg.referencia), y2: Y(cfg.referencia) }));
  }
  // Eje X
  const ticksX = [];
  if (cfg.tipoX === "fecha") {
    const a0 = new Date(x0).getFullYear(), a1 = new Date(x1).getFullYear();
    const span = a1 - a0;
    const paso = span > 16 ? 4 : span > 8 ? 2 : 1;
    if (span < 3) {
      for (let d = new Date(new Date(x0).getFullYear(), new Date(x0).getMonth(), 1); +d <= x1; d.setMonth(d.getMonth() + 1)) {
        if (d.getMonth() % 6 === 0) ticksX.push([+d, `${MESES[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`]);
      }
    } else {
      for (let a = Math.ceil(a0 / paso) * paso; a <= a1; a += paso) { const d = +new Date(a, 0, 1); if (d >= x0) ticksX.push([d, String(a)]); }
    }
  } else {
    for (let mth = 12; mth <= x1; mth += 12) ticksX.push([mth, `año ${mth / 12}`]);
    if (x0 <= 1) ticksX.unshift([x0, "mes 1"]);
  }
  for (const [x, lab] of ticksX) {
    const t = svgEl("text", { x: X(x), y: H - 6, "text-anchor": "middle" });
    t.textContent = lab;
    svg.append(t);
  }
  // Líneas
  for (const s of cfg.series) {
    // donde falta un tramo de datos (más del doble del paso habitual) la línea se corta en vez de unir los puntos
    const pasos = s.puntos.slice(1).map((p, i) => +p[0] - +s.puntos[i][0]).sort((a, b) => a - b);
    const paso = pasos.length ? pasos[Math.floor(pasos.length / 2)] : 0;
    const d = s.puntos.map((p, i) => `${i && +p[0] - +s.puntos[i - 1][0] <= paso * 2.2 ? "L" : "M"}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join("");
    svg.append(svgEl("path", { d, fill: "none", stroke: s.color, "stroke-width": s.grueso ? 2 : 1.5, "stroke-linejoin": "round", "stroke-linecap": "round", opacity: s.grueso || cfg.series.length === 1 ? 1 : 0.85 }));
  }
  // Interacción: cruz y tooltip
  const cruz = svgEl("line", { class: "cruz", y1: m.t, y2: H - m.b, visibility: "hidden" });
  const puntosHover = cfg.series.map((s) => { const c = svgEl("circle", { r: 4, fill: s.color, stroke: css("--superficie"), "stroke-width": 2, visibility: "hidden" }); svg.append(c); return c; });
  svg.append(cruz);
  const capa = svgEl("rect", { x: m.l, y: 0, width: W - m.l - m.r, height: H, fill: "transparent" });
  svg.append(capa);
  const tip = document.getElementById("tooltip");
  const mover = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) * (W / r.width);
    const xv = x0 + ((px - m.l) / (W - m.l - m.r)) * (x1 - x0);
    let filas = [], xRef = null;
    cfg.series.forEach((s, i) => {
      let mejor = null;
      for (const p of s.puntos) if (!mejor || Math.abs(+p[0] - xv) < Math.abs(+mejor[0] - xv)) mejor = p;
      const lejos = cfg.tipoX === "meses" ? Math.abs(+mejor[0] - xv) > 1.5 : Math.abs(+mejor[0] - xv) > 1000 * 3600 * 24 * 100;
      if (!mejor || lejos) { puntosHover[i].setAttribute("visibility", "hidden"); return; }
      if (xRef == null) xRef = mejor[0];
      puntosHover[i].setAttribute("cx", X(mejor[0])); puntosHover[i].setAttribute("cy", Y(mejor[1]));
      puntosHover[i].setAttribute("visibility", "visible");
      filas.push([s, mejor[1], mejor[0]]);
    });
    if (!filas.length) return salir();
    cruz.setAttribute("x1", X(xRef)); cruz.setAttribute("x2", X(xRef)); cruz.setAttribute("visibility", "visible");
    const cab = cfg.tipoX === "fecha"
      ? periodo(`${new Date(xRef).getFullYear()}-${String(new Date(xRef).getMonth() + 1).padStart(2, "0")}-01`, cfg.frecuencia)
      : `Mes ${xRef} de mandato`;
    tip.innerHTML = "";
    tip.append(el("div", { class: "t-fecha", text: cab }));
    filas.sort((a, b) => b[1] - a[1]).forEach(([s, y]) => {
      const nom = el("span", {}, cfg.series.length > 1 ? el("i", { style: `background:${s.color}` }) : null, cfg.series.length > 1 ? s.nombre : "Valor");
      tip.append(el("div", { class: "t-fila" }, nom, el("span", { text: cfg.tip(y) })));
    });
    tip.hidden = false;
    const cx = ev.touches ? ev.touches[0].clientX : ev.clientX, cy = ev.touches ? ev.touches[0].clientY : ev.clientY;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.min(window.innerWidth - tw - 8, cx + 14) + "px";
    tip.style.top = Math.max(8, cy - th - 12) + "px";
  };
  const salir = () => { tip.hidden = true; cruz.setAttribute("visibility", "hidden"); puntosHover.forEach((c) => c.setAttribute("visibility", "hidden")); };
  capa.addEventListener("mousemove", mover);
  capa.addEventListener("touchmove", mover, { passive: true });
  capa.addEventListener("mouseleave", salir);
  capa.addEventListener("touchend", salir);
  contenedor.append(svg);
}

/* ---------- Gráficos de varias series: áreas apiladas o dos ejes ---------- */

// Promedio de cada gobierno de una serie mensual [[fecha, valor], ...]; solo gobiernos con al menos 6 meses
// de datos. Con `comunes`, solo los meses en que todas las series tienen dato (para que las barras apiladas sumen).
function promedioPorGestion(lista, comunes = null) {
  return GESTIONES.map((g) => {
    const a = +fecha(g.desde), b = g.hasta ? +fecha(g.hasta) : Infinity;
    const v = lista.filter(([f, y]) => +fecha(f) >= a && +fecha(f) < b && (!comunes || comunes.has(f)) && y != null && isFinite(y)).map(([, y]) => y);
    return v.length >= 6 ? v.reduce((x, y) => x + y, 0) / v.length : null;
  });
}
function mesesPorGestion(fechas) {
  return GESTIONES.map((g) => { const a = +fecha(g.desde), b = g.hasta ? +fecha(g.hasta) : Infinity; return fechas.filter((f) => +fecha(f) >= a && +fecha(f) < b).length; });
}

function describirCompuesto(c, vista) {
  if (c.forma === "apilado") {
    return { interanual: "Diferencia contra el mismo mes del año anterior, en millones de US$ de hoy.",
      gestion_actual: "Stock a fin de cada mes desde diciembre de 2023.",
      desde_2003: "Stock a fin de cada mes desde el primer dato (noviembre de 2011).",
      comparativa: "Promedio mensual de cada gobierno, en los meses con dato de los dos vendedores (desde noviembre de 2011; sin agosto de 2022 a octubre de 2024)." }[vista];
  }
  return { interanual: "Riesgo país: diferencia en puntos básicos contra un año antes (eje izquierdo). Tipo de cambio real: variación % interanual (eje derecho).",
    gestion_actual: "Promedios mensuales desde diciembre de 2023.",
    desde_2003: "Promedios mensuales desde 2013, el primer año con cotización diaria del CCL.",
    comparativa: "Promedio mensual de cada gobierno." }[vista];
}

function prepararCompuesto(c, vista) {
  const m = Object.fromEntries(c.miembros.map((x) => [x.id, x]));
  const pts = (lista) => (lista || []).map(([x, y]) => [fecha(x), y]);
  const colores = [css("--s1"), css("--s2"), css("--tinta")];
  if (c.forma === "apilado") {
    const unidad = m[c.total].unidad;
    const dif = vista === "interanual";
    const fmtY = (y) => { const mg = magnitud(unidad, Math.abs(y)); return (dif ? signo(y / mg.div, 1) : fmt(y / mg.div, 1)) + (mg.div === 1e3 ? " mil M" : " M"); };
    if (vista === "comparativa") {
      const listas = c.apilar.map((id) => m[id].vistas.desde_2003 || []);
      const comunes = new Set(listas[0].map(([f]) => f).filter((f) => listas.every((l) => l.some(([g]) => g === f))));
      const capas = c.apilar.map((id, i) => ({ nombre: m[id].nombre, color: colores[i], valores: promedioPorGestion(listas[i], comunes) }));
      return { tipoX: "categorias", categorias: GESTIONES.map((g) => g.corto), barras: capas, apilar: true, meses: mesesPorGestion([...comunes]),
        ejeIzq: { fmt: fmtY, unidad: "millones de US$ de hoy" } };
    }
    const capas = c.apilar.map((id, i) => ({ nombre: m[id].nombre, color: colores[i], puntos: pts(m[id].vistas[vista]), tipo: dif ? "linea" : "area" }));
    capas.push({ nombre: m[c.total].nombre, color: colores[2], puntos: pts(m[c.total].vistas[vista]), tipo: "linea", grueso: true, dash: dif ? null : "5 3" });
    return { tipoX: "fecha", capas, apilar: !dif, referencia: 0, bandas: vista !== "gestion_actual", ejeIzq: { fmt: fmtY, unidad: dif ? "" : "millones de US$ de hoy" } };
  }
  // dos ejes
  const L = m[c.izquierda], R = m[c.derecha];
  const ejeDe = (f, enPct) => ({
    fmt: (y) => enPct ? signo(y, 0) + "%" : (esDiferencia(f) && vista === "interanual" ? signo(y, 0) + sufijoDiferencia(f) : fmt(y, decimales(Math.abs(y)) > 1 ? 1 : 0)),
    tip: (y) => enPct ? signo(y, 1) + "%" : (esDiferencia(f) && vista === "interanual" ? signo(y, 0) + sufijoDiferencia(f) : fmt(y, decimales(Math.abs(y)))),
    unidad: vista === "interanual" ? "" : f.unidad,
  });
  const izq = ejeDe(L, vista === "interanual" && !esDiferencia(L)), der = ejeDe(R, vista === "interanual" && !esDiferencia(R));
  if (vista === "comparativa") {
    return { tipoX: "categorias", categorias: GESTIONES.map((g) => g.corto),
      barras: [{ nombre: L.nombre, color: colores[0], valores: promedioPorGestion(L.vistas.desde_2003 || []), eje: "izq" },
               { nombre: R.nombre, color: colores[1], valores: promedioPorGestion(R.vistas.desde_2003 || []), eje: "der" }],
      apilar: false, ejeIzq: { ...izq, unidad: L.unidad }, ejeDer: { ...der, unidad: R.unidad } };
  }
  // la serie de la izquierda arranca donde arranca la de la derecha (el riesgo país tiene datos desde 1999)
  const pR = pts(R.vistas[vista]), desde = pR.length ? +pR[0][0] : -Infinity;
  return { tipoX: "fecha", bandas: vista !== "gestion_actual", referencia: vista === "interanual" ? 0 : null, ejeIzq: izq, ejeDer: der,
    capas: [{ nombre: L.nombre, color: colores[0], puntos: pts(L.vistas[vista]).filter(([x]) => +x >= desde), tipo: "linea", grueso: true, eje: "izq" },
            { nombre: R.nombre, color: colores[1], puntos: pR, tipo: "linea", grueso: true, eje: "der", dash: "6 4" }] };
}

function dibujarCompuesto(contenedor, cfg) {
  contenedor.innerHTML = "";
  const W = contenedor.clientWidth || 400, H = contenedor.clientHeight || 240;
  const m = { t: 26, r: cfg.ejeDer ? 46 : 10, b: 24, l: 50 };
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": cfg.titulo });
  const tip = document.getElementById("tooltip");
  const escala = (vals, ref) => { if (ref != null) vals.push(ref); const t = ticksLindos(Math.min(...vals), Math.max(...vals)); return { t, y0: t[0], y1: t[t.length - 1] }; };
  const Yde = (e) => (y) => m.t + (1 - (y - e.y0) / (e.y1 - e.y0 || 1)) * (H - m.t - m.b);
  const ejeTexto = (txt, x, y, anchor, color) => { const t = svgEl("text", { x, y, "text-anchor": anchor }); if (color) t.setAttribute("fill", color); t.textContent = txt; svg.append(t); };
  const unidades = () => {
    if (cfg.ejeIzq.unidad) ejeTexto(cfg.ejeIzq.unidad, m.l - 44, 12, "start");
    if (cfg.ejeDer && cfg.ejeDer.unidad) ejeTexto(cfg.ejeDer.unidad, W - 2, 12, "end");
  };

  if (cfg.tipoX === "categorias") {
    // barras por gobierno (solo los que tienen datos)
    const idx = cfg.categorias.map((_, i) => i).filter((i) => cfg.barras.some((b) => b.valores[i] != null));
    const n = idx.length || 1, ancho = (W - m.l - m.r) / n;
    const ejes = {};
    const valoresDe = (eje) => cfg.barras.filter((b) => (b.eje || "izq") === eje);
    for (const eje of ["izq", "der"]) {
      const bs = valoresDe(eje);
      if (!bs.length) continue;
      const vals = cfg.apilar ? idx.flatMap((i) => [bs.reduce((s, b) => s + Math.max(b.valores[i] || 0, 0), 0), bs.reduce((s, b) => s + Math.min(b.valores[i] || 0, 0), 0)])
        : idx.flatMap((i) => bs.map((b) => b.valores[i] ?? 0));
      ejes[eje] = escala(vals, 0);
    }
    const Yi = Yde(ejes.izq);
    for (const t of ejes.izq.t) {
      svg.append(svgEl("line", { class: "grilla-h", x1: m.l, x2: W - m.r, y1: Yi(t), y2: Yi(t) }));
      ejeTexto(cfg.ejeIzq.fmt(t), m.l - 6, Yi(t) + 4, "end", cfg.ejeDer ? cfg.barras[0].color : null);
    }
    if (ejes.der) { const Yd = Yde(ejes.der); for (const t of ejes.der.t) ejeTexto(cfg.ejeDer.fmt(t), W - m.r + 6, Yd(t) + 4, "start", cfg.barras[1].color); }
    unidades();
    svg.append(svgEl("line", { class: "ref", x1: m.l, x2: W - m.r, y1: Yi(0), y2: Yi(0) }));
    idx.forEach((i, k) => {
      const x0 = m.l + k * ancho;
      ejeTexto(cfg.categorias[i], x0 + ancho / 2, H - 6, "middle");
      if (cfg.apilar) {
        let pos = 0, neg = 0;
        const bw = Math.min(28, ancho * 0.5);
        cfg.barras.forEach((b) => {
          const v = b.valores[i] || 0, base = v >= 0 ? pos : neg;
          const ya = Yi(base), yb = Yi(base + v);
          svg.append(svgEl("rect", { x: x0 + (ancho - bw) / 2, y: Math.min(ya, yb), width: bw, height: Math.max(Math.abs(yb - ya), v ? 1 : 0), fill: b.color }));
          if (v >= 0) pos += v; else neg += v;
        });
      } else {
        const bw = Math.min(20, ancho * 0.3);
        cfg.barras.forEach((b, j) => {
          const v = b.valores[i]; if (v == null) return;
          const Y = Yde(ejes[b.eje || "izq"]);
          const x = x0 + ancho / 2 + (j - cfg.barras.length / 2) * (bw + 3);
          svg.append(svgEl("rect", { x, y: Math.min(Y(0), Y(v)), width: bw, height: Math.abs(Y(v) - Y(0)), fill: b.color }));
        });
      }
      const capa = svgEl("rect", { x: x0, y: m.t, width: ancho, height: H - m.t - m.b, fill: "transparent" });
      const mostrar = (ev) => {
        tip.innerHTML = "";
        tip.append(el("div", { class: "t-fecha", text: GESTIONES[i].nombre + (cfg.meses ? ` (promedio de ${cfg.meses[i]} meses con datos)` : "") }));
        cfg.barras.forEach((b) => { if (b.valores[i] == null) return; const f = (b.eje === "der" ? cfg.ejeDer : cfg.ejeIzq); tip.append(el("div", { class: "t-fila" }, el("span", {}, el("i", { style: `background:${b.color}` }), b.nombre), el("span", { text: (f.tip || f.fmt)(b.valores[i]) }))); });
        if (cfg.apilar) tip.append(el("div", { class: "t-fila" }, el("span", { text: "Total" }), el("span", { text: cfg.ejeIzq.fmt(cfg.barras.reduce((s, b) => s + (b.valores[i] || 0), 0)) })));
        tip.hidden = false;
        const cx = ev.touches ? ev.touches[0].clientX : ev.clientX, cy = ev.touches ? ev.touches[0].clientY : ev.clientY;
        tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 8, cx + 14) + "px";
        tip.style.top = Math.max(8, cy - tip.offsetHeight - 12) + "px";
      };
      capa.addEventListener("mousemove", mostrar); capa.addEventListener("touchmove", mostrar, { passive: true });
      capa.addEventListener("mouseleave", () => { tip.hidden = true; }); capa.addEventListener("touchend", () => { tip.hidden = true; });
      svg.append(capa);
    });
    contenedor.append(svg);
    return;
  }

  // ---- eje de fechas ----
  const fechas = [...new Set(cfg.capas.flatMap((c) => c.puntos.map((p) => +p[0])))].sort((a, b) => a - b);
  if (!fechas.length) { contenedor.append(svg); return; }
  const x0 = fechas[0], x1 = fechas[fechas.length - 1];
  const X = (x) => m.l + ((+x - x0) / (x1 - x0 || 1)) * (W - m.l - m.r);
  // apilado: base acumulada por fecha (positivos y negativos por separado)
  const apiladas = cfg.capas.filter((c) => cfg.apilar && c.tipo === "area");
  const tramos = new Map(); // capa -> [[fecha, desde, hasta], ...]
  if (apiladas.length) {
    const pos = new Map(), neg = new Map();
    for (const c of apiladas) {
      const mapa = new Map(c.puntos.map((p) => [+p[0], p[1]]));
      tramos.set(c, fechas.filter((f) => mapa.has(f)).map((f) => {
        const v = mapa.get(f) || 0, b = v >= 0 ? (pos.get(f) || 0) : (neg.get(f) || 0);
        if (v >= 0) pos.set(f, b + v); else neg.set(f, b + v);
        return [f, b, b + v];
      }));
    }
  }
  const valsIzq = cfg.capas.filter((c) => (c.eje || "izq") === "izq").flatMap((c) => tramos.has(c) ? tramos.get(c).flatMap((t) => [t[1], t[2]]) : c.puntos.map((p) => p[1]));
  const eI = escala(valsIzq, cfg.referencia), Yi = Yde(eI);
  const derecha = cfg.capas.filter((c) => c.eje === "der");
  const eD = derecha.length ? escala(derecha.flatMap((c) => c.puntos.map((p) => p[1])), cfg.referencia) : null, Yd = eD ? Yde(eD) : null;
  const Ycapa = (c) => (c.eje === "der" ? Yd : Yi);
  if (cfg.bandas) {
    GESTIONES.forEach((g, i) => {
      const a = Math.max(+fecha(g.desde), x0), b = Math.min(g.hasta ? +fecha(g.hasta) : x1, x1);
      if (b <= a) return;
      if (i % 2 === 0) svg.append(svgEl("rect", { class: "banda", x: X(a), y: m.t, width: X(b) - X(a), height: H - m.t - m.b }));
      if (X(b) - X(a) > 34) ejeTexto(g.corto, X(a) + 4, m.t + 11, "start");
    });
  }
  for (const t of eI.t) {
    svg.append(svgEl("line", { class: "grilla-h", x1: m.l, x2: W - m.r, y1: Yi(t), y2: Yi(t) }));
    ejeTexto(cfg.ejeIzq.fmt(t), m.l - 6, Yi(t) + 4, "end", eD ? cfg.capas[0].color : null);
  }
  if (eD) for (const t of eD.t) ejeTexto(cfg.ejeDer.fmt(t), W - m.r + 6, Yd(t) + 4, "start", derecha[0].color);
  unidades();
  if (cfg.referencia != null && cfg.referencia >= eI.y0 && cfg.referencia <= eI.y1) svg.append(svgEl("line", { class: "ref", x1: m.l, x2: W - m.r, y1: Yi(cfg.referencia), y2: Yi(cfg.referencia) }));
  // eje X
  const a0 = new Date(x0).getFullYear(), a1 = new Date(x1).getFullYear(), span = a1 - a0;
  if (span < 3) {
    for (let d = new Date(new Date(x0).getFullYear(), new Date(x0).getMonth(), 1); +d <= x1; d.setMonth(d.getMonth() + 1))
      if (d.getMonth() % 6 === 0) ejeTexto(`${MESES[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`, X(+d), H - 6, "middle");
  } else {
    const paso = span > 16 ? 4 : span > 8 ? 2 : 1;
    for (let a = Math.ceil(a0 / paso) * paso; a <= a1; a += paso) { const d = +new Date(a, 0, 1); if (d >= x0) ejeTexto(String(a), X(d), H - 6, "middle"); }
  }
  // donde falta un tramo de datos (más de dos meses) la línea o el área se corta en vez de unir los puntos
  const cortes = (lista) => {
    const out = [];
    lista.forEach((p, i) => { if (!i || +p[0] - +lista[i - 1][0] > 1000 * 3600 * 24 * 70) out.push([]); out[out.length - 1].push(p); });
    return out;
  };
  // áreas apiladas
  for (const c of apiladas) {
    for (const t of cortes(tramos.get(c))) {
      const arriba = t.map(([f, , h]) => `${X(f).toFixed(1)},${Yi(h).toFixed(1)}`);
      const abajo = t.slice().reverse().map(([f, b]) => `${X(f).toFixed(1)},${Yi(b).toFixed(1)}`);
      svg.append(svgEl("path", { d: `M${arriba.join("L")}L${abajo.join("L")}Z`, fill: c.color, "fill-opacity": 0.55, stroke: c.color, "stroke-width": 1 }));
    }
  }
  // líneas
  for (const c of cfg.capas.filter((x) => !tramos.has(x))) {
    const Y = Ycapa(c);
    const d = cortes(c.puntos).map((tr) => tr.map((p, i) => `${i ? "L" : "M"}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join("")).join("");
    svg.append(svgEl("path", { d, fill: "none", stroke: c.color, "stroke-width": c.grueso ? 2 : 1.5, "stroke-linejoin": "round", "stroke-linecap": "round", ...(c.dash ? { "stroke-dasharray": c.dash } : {}) }));
  }
  // interacción
  const cruz = svgEl("line", { class: "cruz", y1: m.t, y2: H - m.b, visibility: "hidden" });
  svg.append(cruz);
  const capa = svgEl("rect", { x: m.l, y: 0, width: W - m.l - m.r, height: H, fill: "transparent" });
  svg.append(capa);
  const mover = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) * (W / r.width);
    const xv = x0 + ((px - m.l) / (W - m.l - m.r)) * (x1 - x0);
    const f = fechas.reduce((a, b) => (Math.abs(b - xv) < Math.abs(a - xv) ? b : a), fechas[0]);
    cruz.setAttribute("x1", X(f)); cruz.setAttribute("x2", X(f)); cruz.setAttribute("visibility", "visible");
    tip.innerHTML = "";
    const d = new Date(f);
    tip.append(el("div", { class: "t-fecha", text: periodo(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`, "M") }));
    cfg.capas.forEach((c) => {
      const p = c.puntos.find((q) => +q[0] === f);
      if (!p) return;
      const e = c.eje === "der" ? cfg.ejeDer : cfg.ejeIzq;
      tip.append(el("div", { class: "t-fila" }, el("span", {}, el("i", { style: `background:${c.color}` }), c.nombre), el("span", { text: (e.tip || e.fmt)(p[1]) })));
    });
    tip.hidden = false;
    const cx = ev.touches ? ev.touches[0].clientX : ev.clientX, cy = ev.touches ? ev.touches[0].clientY : ev.clientY;
    tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 8, cx + 14) + "px";
    tip.style.top = Math.max(8, cy - tip.offsetHeight - 12) + "px";
  };
  const salir = () => { tip.hidden = true; cruz.setAttribute("visibility", "hidden"); };
  capa.addEventListener("mousemove", mover); capa.addEventListener("touchmove", mover, { passive: true });
  capa.addEventListener("mouseleave", salir); capa.addEventListener("touchend", salir);
  contenedor.append(svg);
}

function fichaCompuesta(c) {
  const m = Object.fromEntries(c.miembros.map((x) => [x.id, x]));
  const grafico = el("div", { class: "grafico" });
  const leyendaVista = el("p", { class: "leyenda-vista" });
  const leyenda = el("ul", { class: "leyenda" });
  const disponibles = VISTAS.filter((v) => v.id === "comparativa" || c.miembros.every((x) => (x.vistas[v.id] || []).length));
  let actual = disponibles.find((v) => v.id === "desde_2003") ? "desde_2003" : disponibles[0]?.id;
  const botones = disponibles.map((v) => el("button", { type: "button", "aria-pressed": String(v.id === actual), text: v.texto, onclick: () => { actual = v.id; render(); } }));
  function render() {
    botones.forEach((b, i) => b.setAttribute("aria-pressed", String(disponibles[i].id === actual)));
    leyendaVista.textContent = describirCompuesto(c, actual);
    const cfg = { ...prepararCompuesto(c, actual), titulo: `${c.nombre}: ${describirCompuesto(c, actual)}` };
    leyenda.innerHTML = "";
    (cfg.capas || cfg.barras).forEach((s) => leyenda.append(el("li", {}, el("i", { style: `background:${s.color}` }),
      s.nombre + (cfg.ejeDer ? (s.eje === "der" ? " (eje derecho)" : " (eje izquierdo)") : ""))));
    dibujarCompuesto(grafico, cfg);
  }
  let grande, etiqueta, chica, ultimo;
  if (c.forma === "apilado") {
    const t = m[c.total], vu = valorConUnidad(t.ultimo.valor, t.unidad);
    grande = vu.num; etiqueta = `${vu.resto}, compran los privados`;
    // lo que vende cada uno en el mismo mes del total
    const en = (id) => ((m[id].vistas.desde_2003 || []).find(([f]) => f === t.ultimo.fecha) || [null, 0])[1];
    chica = "Venden: " + c.apilar.map((id) => { const v = en(id), mg = magnitud(m[id].unidad, Math.abs(v)); return `${m[id].nombre.replace(/^Vende: /, "").replace(/ \(.*\)$/, "")} ${fmt(v / mg.div, mg.div > 1 ? 1 : 0)} ${mg.div > 1 ? "mil M" : "M"}`; }).join(" · ");
    ultimo = `Último dato: ${periodo(t.ultimo.fecha, "M")}`;
  } else {
    const L = m[c.izquierda], R = m[c.derecha];
    grande = fmt(L.ultimo.valor, 0); etiqueta = "puntos básicos de riesgo país";
    chica = `${R.nombre}: ${fmt(R.ultimo.valor, 1)}`;
    ultimo = c.ultimo_dia ? `Datos hasta el ${fechaCorta(c.ultimo_dia)} (el último mes es un promedio parcial)` : `Último dato: ${periodo(L.ultimo.fecha, "M")}`;
  }
  const art = el("article", { class: "ficha ancha", id: c.id },
    el("div", { class: "ficha-cab" },
      el("div", {}, el("h3", { text: c.nombre }), el("p", { class: "unidad", text: ultimo })),
      el("div", { class: "cifra" }, el("span", { class: "grande" }, grande), el("span", { class: "chica", text: etiqueta }), el("span", { class: "chica", text: chica }))),
    el("div", { class: "vistas", role: "group", "aria-label": "Vista del gráfico" }, ...botones),
    leyendaVista, grafico, leyenda,
    c.nota ? el("p", { class: "nota", text: c.nota }) : null,
    el("div", { class: "ficha-pie" },
      el("span", { text: `Fuente: ${c.fuente || ""}` }),
      el("span", {}, ...c.miembros.flatMap((x, i) => [i ? " · " : "", el("a", { href: `${DATOS}${x.id}.csv`, download: `${x.id}.csv`, text: `CSV ${x.nombre.replace(/^(Vende|Compran): /, "")}` })]))));
  new ResizeObserver(() => render()).observe(grafico);
  return art;
}

/* ---------- Fichas de indicadores ---------- */

function ficha(f, { anidada = false } = {}) {
  const c = cifraPrincipal(f);
  const grafico = el("div", { class: "grafico" });
  const leyendaVista = el("p", { class: "leyenda-vista" });
  const leyenda = el("ul", { class: "leyenda", hidden: true });
  const vistasDisponibles = VISTAS.filter((v) => (v.id === "comparativa" ? Object.keys(f.vistas.comparativa || {}).length : (f.vistas[v.id] || []).length));
  // Para saldos (pueden ser negativos) la vista inicial es la serie en su unidad
  // Con desestacionalizada se abre en "Desde 2003", donde se ven las dos líneas
  const inicial = f.vista_inicial || (f.tipo_valor === "saldo" || f.desest ? "desde_2003" : "interanual");
  let actual = vistasDisponibles.find((v) => v.id === inicial) ? inicial : vistasDisponibles[0]?.id;
  const botones = vistasDisponibles.map((v) => el("button", { type: "button", "aria-pressed": String(v.id === actual), text: v.texto, onclick: () => { actual = v.id; render(); } }));
  function render() {
    botones.forEach((b, i) => b.setAttribute("aria-pressed", String(vistasDisponibles[i].id === actual)));
    leyendaVista.textContent = describirVista(f, actual);
    const cfg = { ...prepararVista(f, actual), titulo: `${f.nombre}: ${describirVista(f, actual)}`, frecuencia: f.frecuencia };
    leyenda.innerHTML = "";
    leyenda.hidden = cfg.series.length < 2;
    if (cfg.series.length > 1) cfg.series.forEach((s) => leyenda.append(el("li", {}, el("i", { style: `background:${s.color}` }), s.nombre)));
    dibujar(grafico, cfg);
  }
  const art = el("article", { class: anidada ? "ficha anidada" : "ficha", id: anidada ? null : (f.variante_de || f.id) },
    el("div", { class: "ficha-cab" },
      el("div", {}, el("h3", { text: f.nombre }), el("p", { class: "unidad", text: `Último dato: ${periodo(f.ultimo.fecha, f.frecuencia)}` })),
      el("div", { class: "cifra" },
        el("span", { class: "grande" }, c.grande, ["mensual", "interanual"].includes(c.etiqueta) ? el("small", { text: " " + c.etiqueta }) : null),
        ["mensual", "interanual"].includes(c.etiqueta) ? null : el("span", { class: "chica", text: c.etiqueta }),
        el("span", { class: "chica", text: c.chica }))),
    f.variantes ? selectorVariante(f, () => art) : null,
    el("div", { class: "vistas", role: "group", "aria-label": "Vista del gráfico" }, ...botones),
    leyendaVista, grafico, leyenda,
    f.nota ? el("p", { class: "nota", text: f.nota }) : null,
    el("div", { class: "ficha-pie" },
      el("span", { text: `Fuente: ${FUENTES[f.fuente] || f.fuente}` }),
      el("a", { href: `${DATOS}${f.id}.csv`, download: `${f.id}.csv`, text: "Descargar CSV" })));
  new ResizeObserver(() => render()).observe(grafico);
  return art;
}

// Menú para cambiar la serie de la ficha (p. ej. una provincia): baja el JSON de la variante
// y redibuja la ficha en el mismo lugar, con las mismas vistas.
function selectorVariante(f, ficha_) {
  const id = `sel-${f.variante_de || f.id}`;
  const sel = el("select", { id, onchange: async () => {
    sel.disabled = true;
    try {
      const nueva = await (await fetch(`${DATOS}${sel.value}.json`, { cache: "no-cache" })).json();
      const art = ficha(nueva);
      ficha_().replaceWith(art);
      art.querySelector("select")?.focus();
    } catch {
      sel.disabled = false;
    }
  } }, ...f.variantes.map((v) => el("option", { value: v.id, text: v.nombre, selected: v.id === f.id })));
  return el("div", { class: "selector-variante" }, el("label", { for: id, text: "Ver:" }), sel);
}

function tarjeta(f) {
  const c = cifraPrincipal(f);
  const corta = c.etiqueta.length <= 12;
  const valor = el("p", { class: "valor" }, c.grande, corta ? " " : null, corta ? el("small", { text: c.etiqueta }) : null);
  return el("a", { class: "tarjeta", href: `#${f.id}` },
    el("p", { class: "nombre", text: f.nombre }), valor, corta ? null : el("p", { class: "unidad-t", text: c.etiqueta }),
    el("p", { class: "detalle", text: `${c.chica} · ${periodo(f.ultimo.fecha, f.frecuencia)}` }));
}

/* ---------- Grupos (p. ej. EMAE por sector) ---------- */

function diferenciaNivel(m, desde) {
  // Diferencia en la unidad de la serie entre el último dato y una fecha (o 12 meses antes)
  const lista = m.vistas.desde_2003;
  if (!lista || !lista.length) return null;
  const [fu, vu] = lista[lista.length - 1];
  let objetivo = desde;
  if (!objetivo) { const d = fecha(fu); objetivo = `${d.getFullYear() - 1}-${String(d.getMonth() + 1).padStart(2, "0")}-01`; }
  const previo = lista.find(([f]) => f === objetivo);
  return previo ? vu - previo[1] : null;
}

// Períodos para comparar en los rankings: hace un año o el mes previo a cada asunción
const PERIODOS_RANKING = [
  { id: "anio", texto: "Hace un año" },
  ...[...GESTIONES].reverse().map((g) => ({ id: g.nombre, texto: `Inicio de ${g.corto}`, base: basePrevia(g.desde) })),
];
function basePrevia(desde) {
  const d = fecha(desde); d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}
function promedio12(lista, hastaIdx) {
  if (hastaIdx < 11) return null;
  let s = 0; for (let k = hastaIdx - 11; k <= hastaIdx; k++) s += lista[k][1];
  return s / 12;
}
// Variación de un miembro contra el período elegido.
//  - porcentaje (EMAE por sector, series originales): último año = interanual del último mes;
//    contra una asunción = promedio de los últimos 12 meses vs. los 12 meses previos a asumir.
//  - diferencia (empleo, mayormente desestacionalizado): último dato menos el del mes base.
function compararMiembro(m, periodo, porDiferencia) {
  const lista = m.vistas.desde_2003;
  if (!lista || lista.length < 2) return null;
  const n = lista.length - 1, [fu, vu] = lista[n];
  const idx = (f) => lista.findIndex(([x]) => x === f);
  if (periodo.id === "anio") {
    if (!porDiferencia) return m.interanual_ultimo;
    const d = fecha(fu); const k = idx(`${d.getFullYear() - 1}-${String(d.getMonth() + 1).padStart(2, "0")}-01`);
    return k >= 0 ? vu - lista[k][1] : null;
  }
  const k = idx(periodo.base);
  if (k < 0) return null;
  if (porDiferencia) return vu - lista[k][1];
  const a = promedio12(lista, n), b = promedio12(lista, k);
  return a != null && b ? (a / b - 1) * 100 : null;
}

function filaNivel(nombre, v, max, texto, attrs = {}) {
  const ancho = max ? (Math.max(v, 0) / max) * 88 : 0;
  return el(attrs.onclick ? "button" : "div", { class: "rank-fila nivel", role: "listitem", ...(attrs.onclick ? { type: "button" } : {}), ...attrs },
    el("span", { class: "rank-nombre", text: nombre }),
    el("span", { class: "rank-pista" },
      el("span", { class: "rank-barra pos", style: `left:0;width:${ancho}%` }),
      el("span", { class: "rank-num" + (ancho > 60 ? " dentro" : ""), style: ancho > 60 ? `left:${ancho - 1}%;transform:translateX(-100%)` : `left:${ancho}%`, text: texto })));
}

function fichaGrupoNivel(g) {
  // ranking del último valor publicado (p. ej. gasto por función en % del PIB)
  const ordenados = g.miembros.filter((m) => m.ultimo && m.ultimo.valor != null).sort((a, b) => b.ultimo.valor - a.ultimo.valor);
  const max = Math.max(...ordenados.map((m) => m.ultimo.valor), 1e-9);
  let elegido = ordenados[0] && ordenados[0].id;
  const barras = el("div", { class: "ranking", role: "list" });
  const detalle = el("div", { class: "grupo-detalle" });
  const ref = ordenados[0] ? periodo(ordenados[0].ultimo.fecha, ordenados[0].frecuencia) : "";
  const pintar = () => {
    barras.innerHTML = "";
    ordenados.forEach((m) => barras.append(filaNivel(m.nombre, m.ultimo.valor, max, fmt(m.ultimo.valor, 1) + (g.sufijo_ranking ?? ""),
      { "aria-pressed": String(m.id === elegido), onclick: () => { elegido = m.id; pintar(); } })));
    detalle.innerHTML = "";
    const m = g.miembros.find((x) => x.id === elegido);
    if (m) detalle.append(ficha(m, { anidada: true }));
  };
  pintar();
  return el("article", { class: "ficha ancha", id: g.id },
    el("div", { class: "ficha-cab" }, el("div", {}, el("h3", { text: g.nombre }),
      el("p", { class: "unidad", text: `${g.unidad_ranking || ""} · último dato: ${ref}. Tocá una fila para ver su serie.` }))),
    barras, detalle, g.nota ? el("p", { class: "nota", text: g.nota }) : null);
}

/* ---------- Cuadros de valores (datos sin serie completa) ---------- */

function fichaTabla(d) {
  const celda = (v, c) => {
    if (v == null || v === "") return el("td", { class: c.tipo === "texto" ? "" : "num", text: v == null ? "—" : "" });
    if (c.tipo === "texto") return el("td", { text: String(v) });
    const n = Number(v);
    const txt = c.tipo === "porcentaje" ? (c.signo ? signo(n, c.decimales ?? 1) : fmt(n, c.decimales ?? 1)) + "%" : fmt(n, c.decimales ?? 0);
    return el("td", { class: "num" + (c.signo && n < 0 ? " negativo" : ""), text: txt });
  };
  const t = el("table", { class: "tabla cuadro" });
  t.append(el("thead", {}, el("tr", {}, el("th", { scope: "col", text: "" }), ...d.columnas.map((c) => el("th", { scope: "col", text: c.nombre })))));
  const tb = el("tbody");
  d.filas.forEach((f) => tb.append(el("tr", { class: f.nivel ? "sub" : "total" },
    el("th", { scope: "row", text: f.concepto }), ...f.celdas.map((v, i) => celda(v, d.columnas[i])))));
  t.append(tb);
  return el("article", { class: "ficha ancha", id: d.id },
    el("div", { class: "ficha-cab" }, el("div", {}, el("h3", { text: d.nombre }),
      el("p", { class: "unidad", text: `${d.unidad} · ${d.periodo} · actualizado el ${fechaCorta(d.fecha)}` }))),
    el("div", { class: "tabla-envoltura" }, t),
    d.nota ? el("p", { class: "nota", text: d.nota }) : null,
    el("div", { class: "ficha-pie" }, el("span", {}, "Fuente: ", d.fuente_url ? el("a", { href: d.fuente_url, target: "_blank", rel: "noopener", text: d.fuente }) : d.fuente)));
}

/* ---------- Población según condición de actividad (EPH) ---------- */

function fichaPoblacion(d) {
  let n = d.trimestres.length - 1;
  const etiquetaT = (t) => `${t.slice(-1)}° trim. ${t.slice(0, 4)}`;
  const opcionesPara = (k) => {
    const o = [];
    const anioAntes = d.trimestres.indexOf(`${+d.trimestres[k].slice(0, 4) - 1}${d.trimestres[k].slice(4)}`);
    if (anioAntes >= 0) o.push({ texto: `Un año antes (${etiquetaT(d.trimestres[anioAntes])})`, i: anioAntes });
    [["2023-T4", "Antes del gobierno actual (4° trim. 2023)"], ["2019-T4", "Antes del gobierno anterior (4° trim. 2019)"]].forEach(([t, txt]) => {
      const i = d.trimestres.indexOf(t); if (i >= 0 && i < k) o.push({ texto: txt, i });
    });
    return o;
  };
  let opciones = opcionesPara(n), comp = opciones[0];
  const millones = (v) => fmt(v / 1e6, 2) + " M";
  const miles = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + fmt(Math.abs(v) / 1e3, 0) + " mil";
  const cuerpo = el("div");
  const selector = el("select", { class: "selector", "aria-label": "Comparar contra", onchange: (e) => { comp = opciones[e.target.selectedIndex]; pintar(); } });
  const llenarSelector = () => { selector.innerHTML = ""; opciones.forEach((o) => selector.append(el("option", { text: o.texto }))); };
  llenarSelector();
  const selTrim = el("select", { class: "selector", "aria-label": "Trimestre", onchange: (e) => {
    n = d.trimestres.length - 1 - e.target.selectedIndex; opciones = opcionesPara(n); comp = opciones[0]; llenarSelector(); pintar(); subt.textContent = textoSub(); } },
    ...[...d.trimestres].reverse().map((t) => el("option", { text: etiquetaT(t) })));
  const textoSub = () => `Millones de personas en los 31 aglomerados urbanos de la EPH · ${etiquetaT(d.trimestres[n])}`;
  const subt = el("p", { class: "unidad", text: textoSub() });
  const pintar = () => {
    cuerpo.innerHTML = "";
    const tot = d.total[n];
    d.grupos.forEach((g0, gi) => {
      // trimestres sin motivo de inactividad (desde 2026): los motivos se reemplazan por el total de inactivos
      let g = g0;
      if (g0.categorias.some((c) => c.valores[n] == null)) {
        const sinDetalle = { clave: "inactivos_total", nombre: "Inactivos de 10 años o más (sin detalle de motivo)", valores: d.inactivos_total };
        g = { ...g0, categorias: [...g0.categorias.filter((c) => c.valores.every((v) => v != null)), sinDetalle] };
      }
      const sumaG = g.categorias.reduce((a, c) => a + c.valores[n], 0);
      const barra = el("div", { class: "pob-barra", role: "img", "aria-label": g.nombre });
      g.categorias.forEach((c, ci) => { const w = (c.valores[n] / sumaG) * 100; if (w > 0) barra.append(el("span", { class: `pob-seg pob-c${gi}-${ci}`, style: `width:${w}%`, title: `${c.nombre}: ${fmt(w, 1)}%` })); });
      const tabla = el("table", { class: "tabla pob-tabla" },
        el("thead", {}, el("tr", {}, ...["", "Personas", "% del grupo", "% de la población", "Cambio en personas"].map((h) => el("th", { scope: "col", text: h })))));
      const tb = el("tbody");
      g.categorias.forEach((c, ci) => {
        const v = c.valores[n], va = comp && c.valores[comp.i] != null ? c.valores[comp.i] : null;
        tb.append(el("tr", {},
          el("td", {}, el("span", { class: `pob-punto pob-c${gi}-${ci}` }), c.nombre),
          el("td", { class: "num", text: millones(v) }), el("td", { class: "num", text: fmt((v / sumaG) * 100, 1) + "%" }),
          el("td", { class: "num", text: fmt((v / tot) * 100, 1) + "%" }), el("td", { class: "num", text: va != null ? miles(v - va) : "s/d" })));
      });
      const sa = comp ? g.categorias.reduce((a, c) => a + c.valores[comp.i], 0) : null;
      tb.append(el("tr", { class: "pob-total" }, el("td", { text: "Total" }), el("td", { class: "num", text: millones(sumaG) }), el("td", { class: "num", text: "100%" }),
        el("td", { class: "num", text: fmt((sumaG / tot) * 100, 1) + "%" }), el("td", { class: "num", text: sa != null ? miles(sumaG - sa) : "s/d" })));
      tabla.append(tb);
      cuerpo.append(el("h4", { class: "subtitulo-ficha", text: `${g.nombre}: ${millones(sumaG)} de personas` }), barra, el("div", { class: "tabla-envoltura" }, tabla));
    });
    // tasas clave
    const pea = d.grupos[0].categorias, val = (k) => pea.find((c) => c.clave === k).valores[n];
    const activos = pea.reduce((a, c) => a + c.valores[n], 0), ocup = activos - val("pob_desocupados");
    const informales = val("pob_ocupados_asal_no_registrados");
    tasas.innerHTML = "";
    [["Tasa de actividad", (activos / tot) * 100], ["Desocupación", (val("pob_desocupados") / activos) * 100],
     ["Asalariados sin aportes", (informales / (informales + val("pob_ocupados_asal_registrados"))) * 100],
     ["Trabajan por cuenta propia", (val("pob_ocupados_cuenta_propia") / ocup) * 100]].forEach(([k, v]) =>
      tasas.append(el("div", { class: "estrato" }, el("p", { class: "estrato-nombre", text: k }), el("p", { class: "estrato-valor", text: fmt(v, 1) + "%" }))));
  };
  const tasas = el("div", { class: "estratos" });
  pintar();
  return el("article", { class: "ficha ancha", id: d.id },
    el("div", { class: "ficha-cab" }, el("div", {}, el("h3", { text: d.nombre }),
      subt)),
    tasas,
    el("div", { class: "pob-selectores" }, el("label", { class: "etiqueta-selector" }, "Trimestre ", selTrim), el("label", { class: "etiqueta-selector" }, "Comparar contra ", selector)),
    cuerpo,
    el("p", { class: "nota", text: d.nota + " Tasa de actividad: activos sobre población total; desocupación: desocupados sobre activos; asalariados sin aportes: sobre el total de asalariados; cuenta propia: sobre el total de ocupados." }),
    el("div", { class: "ficha-pie" }, el("span", { text: "Fuente: INDEC, Encuesta Permanente de Hogares (microdatos). Cálculo propio." })));
}

/* ---------- Principales problemas (encuestas, varias líneas) ---------- */

function fichaProblemas(d) {
  const grafico = el("div", { class: "grafico" });
  const leyenda = el("ul", { class: "leyenda" });
  const series = d.series.map((s, i) => ({ nombre: s.nombre, color: css(COLORES[i % COLORES.length]), puntos: s.puntos.map(([x, y]) => [fecha(x), y]), grueso: true }));
  series.forEach((s) => { const u = s.puntos[s.puntos.length - 1]; leyenda.append(el("li", {}, el("i", { style: `background:${s.color}` }), `${s.nombre} (${fmt(u[1], 0)}%)`)); });
  const cfg = { series, tipoX: "fecha", eje: (y) => fmt(y, 0) + "%", tip: (y) => fmt(y, 0) + "%", unidadEje: "", referencia: null, bandas: true,
                titulo: d.nombre, frecuencia: "M" };
  const ultima = d.series.flatMap((s) => s.puntos.map((p) => p[0])).sort().pop();
  const art = el("article", { class: "ficha ancha", id: d.id },
    el("div", { class: "ficha-cab" }, el("div", {}, el("h3", { text: d.nombre }), el("p", { class: "unidad", text: `${d.unidad} · último dato: ${periodo(ultima, "M")}` }))),
    grafico, leyenda,
    el("p", { class: "nota", text: d.nota }),
    el("div", { class: "ficha-pie" }, el("span", {}, "Fuente: ", el("a", { href: d.fuente_url, target: "_blank", rel: "noopener", text: d.fuente }))));
  new ResizeObserver(() => dibujar(grafico, cfg)).observe(grafico);
  return art;
}

/* ---------- Imagen de dirigentes (encuestas) ---------- */

function fichaImagen(d) {
  const pct = (v) => fmt(v, 0) + "%";
  const lista = el("div", { class: "imagen-lista", role: "list" });
  const fila = (f) => {
    const detalle = f.mediciones.map((m) => `${m.encuestadora} (${fechaCorta(m.fecha)}): ${pct(m.positiva)} positiva, ${pct(m.negativa)} negativa`).join("\n");
    return el("div", { class: "imagen-fila", role: "listitem", title: detalle },
      el("span", { class: "imagen-nombre" }, f.figura, el("small", { text: f.n === 1 ? ` · 1 encuestadora (${f.mediciones[0].encuestadora})` : ` · ${f.n} encuestadoras` })),
      el("span", { class: "imagen-pista", "aria-label": `${pct(f.positiva)} positiva, ${pct(f.negativa)} negativa` },
        el("span", { class: "imagen-barra pos", style: `width:${f.positiva}%`, text: pct(f.positiva) }),
        el("span", { class: "imagen-barra neg", style: `width:${f.negativa}%`, text: pct(f.negativa) })),
      el("span", { class: "imagen-dif " + (Math.round(f.diferencial) >= 0 ? "pos" : "neg"), text: (Math.round(f.diferencial) > 0 ? "+" : "") + fmt(Math.round(f.diferencial), 0) }));
  };
  const varias = d.figuras.filter((f) => f.n >= 2), una = d.figuras.filter((f) => f.n < 2);
  varias.forEach((f) => lista.append(fila(f)));
  const resto = el("details", { class: "imagen-resto" }, el("summary", { text: `Ver ${una.length} dirigentes medidos por una sola encuestadora` }));
  const lista2 = el("div", { class: "imagen-lista", role: "list" });
  una.forEach((f) => lista2.append(fila(f)));
  resto.append(lista2);
  const fuentes = [...new Map(d.figuras.flatMap((f) => f.mediciones).map((m) => [m.encuestadora, m.fuente])).entries()];
  return el("article", { class: "ficha ancha", id: d.id },
    el("div", { class: "ficha-cab" }, el("div", {}, el("h3", { text: d.nombre }),
      el("p", { class: "unidad", text: `Imagen positiva y negativa, % de los encuestados · promedio de ${d.encuestadoras.join(", ")} · encuestas hasta ${fechaCorta(d.hasta)}` }))),
    el("div", { class: "imagen-leyenda" }, el("span", { class: "imagen-chip pos", text: "Positiva" }), el("span", { class: "imagen-chip neg", text: "Negativa" }), el("span", { class: "imagen-chip dif", text: "Diferencial (puntos)" })),
    lista, una.length ? resto : null,
    el("p", { class: "nota", text: d.nota + " Pasá el cursor sobre un dirigente para ver cada medición." }),
    el("div", { class: "ficha-pie" }, el("span", {}, "Fuentes: ", ...fuentes.flatMap(([n, u], i) => [i ? ", " : "", el("a", { href: u, target: "_blank", rel: "noopener", text: n })]))));
}

function recortarMiembro(m, hasta) {
  // copia del miembro con la serie cortada en una fecha, para comparar todos al mismo mes
  const lista = (m.vistas.desde_2003 || []).filter(([f]) => f <= hasta);
  if (!lista.length) return null;
  const [fu, vu] = lista[lista.length - 1];
  const d = fecha(fu), previo = lista.find(([f]) => f === `${d.getFullYear() - 1}-${String(d.getMonth() + 1).padStart(2, "0")}-01`);
  return { ...m, ultimo: { fecha: fu, valor: vu }, interanual_ultimo: previo && previo[1] ? (vu / previo[1] - 1) * 100 : null,
           vistas: { ...m.vistas, desde_2003: lista } };
}

function fichaGrupo(g) {
  if (g.ranking === "nivel") return fichaGrupoNivel(g);
  if (g.fecha_comun) {  // todos los miembros comparados al último mes que tienen en común
    const comun = g.miembros.map((m) => m.ultimo.fecha).sort()[0];
    const completos = g.miembros;
    g = { ...g, miembros: g.miembros.map((m) => recortarMiembro(m, comun)).filter(Boolean), completos };
  }
  const porDiferencia = g.ranking === "diferencia";
  let per = PERIODOS_RANKING[0];
  const esc = g.escala_ranking || 1, suf = g.sufijo_ranking ?? " mil";
  const decRank = (x) => (Math.abs(x) < 1 ? 2 : Math.abs(x) < 10 ? 1 : 0);
  const fmtRank = (v) => (porDiferencia ? signo(v * esc, decRank(v * esc)) + suf : signo(v) + "%");
  const detalle = el("div", { class: "grupo-detalle" });
  let elegido = null;
  const barras = el("div", { class: "ranking", role: "list" });
  const selector = el("select", { class: "selector", "aria-label": "Comparar contra", onchange: (e) => { per = PERIODOS_RANKING[e.target.selectedIndex]; pintar(); } },
    ...PERIODOS_RANKING.map((pr) => el("option", { text: pr.texto })));
  const subtitulo = el("p", { class: "unidad" });
  const pintar = () => {
    const ordenados = g.miembros.map((m) => [m, compararMiembro(m, per, porDiferencia)]).filter(([, v]) => v != null && isFinite(v)).sort((a, b) => b[1] - a[1]);
    const maxAbs = Math.max(...ordenados.map(([, v]) => Math.abs(v)), 1e-9);
    if (!elegido && ordenados[0]) elegido = ordenados[0][0].id;
    const ref = ordenados[0] ? periodo(ordenados[0][0].ultimo.fecha, ordenados[0][0].frecuencia) : "";
    const que = per.id === "anio" ? "contra un año antes"
      : porDiferencia ? `contra ${periodo(per.base, "M")}, el mes previo a la asunción`
      : `promedio de los últimos 12 meses contra los 12 meses previos a la asunción (hasta ${periodo(per.base, "M")})`;
    subtitulo.textContent = `${porDiferencia ? `Variación en ${g.unidad_ranking || "unidades"}` : "Variación %"} ${que} · último dato: ${ref}. Tocá una fila para ver su serie.`;
    barras.innerHTML = "";
    if (!ordenados.length) barras.append(el("p", { class: "vacio", text: "No hay datos para ese período." }));
    ordenados.forEach(([m, v]) => {
      const ancho = (Math.abs(v) / maxAbs) * 45;
      const fila = el("button", { type: "button", class: "rank-fila", "aria-pressed": String(m.id === elegido), role: "listitem",
        onclick: () => { elegido = m.id; pintar(); } },
        el("span", { class: "rank-nombre", text: m.nombre }),
        el("span", { class: "rank-pista" },
          el("span", { class: "rank-barra " + (v < 0 ? "neg" : "pos"), style: v < 0 ? `right:50%;width:${ancho}%` : `left:50%;width:${ancho}%` }),
          // barras largas: el número va adentro para no salirse de la ficha
          el("span", { class: "rank-num" + (ancho > 30 ? " dentro" : ""), style: ancho > 30 ? (v < 0 ? `right:${50 + ancho - 1}%;transform:translateX(100%)` : `left:${50 + ancho - 1}%;transform:translateX(-100%)`) : (v < 0 ? `right:${50 + ancho}%` : `left:${50 + ancho}%`), text: fmtRank(v) })));
      barras.append(fila);
    });
    if (detalle.dataset.id !== elegido) {
      detalle.innerHTML = "";
      detalle.dataset.id = elegido || "";
      const m = (g.completos || g.miembros).find((x) => x.id === elegido);
      if (m) detalle.append(ficha(m, { anidada: true }));
    }
  };
  pintar();
  return el("article", { class: "ficha ancha", id: g.id },
    el("div", { class: "ficha-cab" }, el("div", {}, el("h3", { text: g.nombre }), subtitulo)),
    el("label", { class: "etiqueta-selector" }, "Comparar contra ", selector),
    barras, detalle, g.nota ? el("p", { class: "nota", text: g.nota }) : null);
}

/* ---------- Pirámide de ingresos ---------- */

function fichaPiramide(d) {
  let lectura = "hogares";
  const colores = { Bajo: css("--s1"), Medio: css("--s2"), Alto: css("--s3") };
  const estratoDe = (dec) => (dec <= 4 ? "Bajo" : dec <= 8 ? "Medio" : "Alto");
  const cuerpo = el("div", { class: "piramide" });
  const resumen = el("div", { class: "estratos" });
  const botones = ["hogares", "personas"].map((k) => el("button", { type: "button", "aria-pressed": String(k === lectura), text: k === "hogares" ? "Hogares" : "Personas",
    onclick: () => { lectura = k; render(); } }));
  const pesos = (v) => "$ " + fmt(v, 0);
  function render() {
    botones.forEach((b) => b.setAttribute("aria-pressed", String(b.textContent.toLowerCase() === lectura)));
    const datos = d[lectura];
    const max = Math.max(...datos.deciles.map((x) => x.ingreso_medio));
    cuerpo.innerHTML = "";
    cuerpo.append(el("div", { class: "pir-fila pir-cab" }, el("span", { text: "Decil" }), el("span", { text: "Ingreso per cápita medio" }),
      el("span", { text: lectura === "hogares" ? "Hogares" : "Personas" })));
    [...datos.deciles].sort((a, b) => b.decil - a.decil).forEach((x) => {
      const e = estratoDe(x.decil);
      const cant = lectura === "hogares" ? x.hogares_miles : x.poblacion_miles;
      const rango = x.decil === 10 ? `más de ${pesos(x.desde)}` : `${pesos(x.desde)} a ${pesos(x.hasta)}`;
      cuerpo.append(el("div", { class: "pir-fila" },
        el("span", { class: "pir-decil" }, el("strong", { text: String(x.decil) }), el("small", { text: rango })),
        el("span", { class: "pir-pista" }, el("span", { class: "pir-barra", style: `width:${(x.ingreso_medio / max) * 100}%;background:${colores[e]}` }),
          // barras cortas: el monto va afuera, en tinta normal
          el("span", { class: "pir-num" + ((x.ingreso_medio / max) < 0.14 ? " afuera" : ""), style: (x.ingreso_medio / max) < 0.14 ? `left:calc(${(x.ingreso_medio / max) * 100}% + 6px)` : "", text: pesos(x.ingreso_medio) })),
        el("span", { class: "pir-cant", text: fmt(cant / 1000, 2) + " M" })));
    });
    resumen.innerHTML = "";
    datos.estratos.forEach((s) => resumen.append(el("div", { class: "estrato" },
      el("p", { class: "estrato-nombre" }, el("i", { style: `background:${colores[s.estrato]}` }), `Estrato ${s.estrato.toLowerCase()} (deciles ${s.deciles})`),
      el("p", { class: "estrato-valor", text: pesos(s.ingreso_medio) }),
      el("p", { class: "estrato-detalle", text: `ingreso per cápita medio · ${fmt(s.cantidad_miles / 1000, 2)} millones de ${lectura} · ${fmt(s.porcentaje_ingreso, 1)}% del ingreso total` }),
      el("p", { class: "estrato-detalle", text: `de ${pesos(s.desde)} a ${s.estrato === "Alto" ? "más" : pesos(s.hasta)} por persona` }))));
  }
  render();
  return el("article", { class: "ficha ancha", id: d.id },
    el("div", { class: "ficha-cab" }, el("div", {}, el("h3", { text: d.nombre }),
      el("p", { class: "unidad", text: `Ingreso per cápita familiar por decil, en pesos corrientes por mes · ${d.periodo}` }))),
    el("div", { class: "vistas", role: "group", "aria-label": "Lectura" }, ...botones),
    el("p", { class: "leyenda-vista", text: "Cada decil reúne al 10% de los " + "hogares o de las personas, ordenados por ingreso per cápita." }),
    resumen, cuerpo,
    el("p", { class: "nota", text: d.nota }),
    el("div", { class: "ficha-pie" }, el("span", { text: `Fuente: ${d.fuente}` })));
}

/* ---------- Mapas por provincia ---------- */

const VISTAS_MAPA = [
  { id: "intermensual", texto: "Mensual", desc: "Variación % contra el mes anterior." },
  { id: "interanual", texto: "Interanual", desc: "Variación % contra el mismo mes del año anterior." },
  { id: "desde_gestion", texto: "Gestión actual", desc: "Variación % acumulada desde noviembre de 2023." },
];

function proyectar(geo, W, H, pad = 8) {
  // Equirrectangular con corrección por latitud media: suficiente para un país
  let x0 = 180, x1 = -180, y0 = 90, y1 = -90;
  const recorrer = (c, fn) => (typeof c[0] === "number" ? fn(c) : c.forEach((d) => recorrer(d, fn)));
  geo.features.forEach((f) => recorrer(f.geometry.coordinates, ([x, y]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }));
  const k = Math.cos(((y0 + y1) / 2) * Math.PI / 180);
  const esc = Math.min((W - 2 * pad) / ((x1 - x0) * k), (H - 2 * pad) / (y1 - y0));
  const ox = (W - (x1 - x0) * k * esc) / 2, oy = (H - (y1 - y0) * esc) / 2;
  const P = ([x, y]) => [ox + (x - x0) * k * esc, oy + (y1 - y) * esc];
  const anillo = (r) => r.map((c, i) => (i ? "L" : "M") + P(c).map((v) => v.toFixed(1)).join(",")).join("") + "Z";
  return (g) => (g.type === "Polygon" ? g.coordinates.map(anillo).join("") : g.coordinates.map((pol) => pol.map(anillo).join("")).join(""));
}

function colorDivergente(v, max) {
  // azul (positivo) – gris (cero) – rojo (negativo), en 5 pasos por lado
  if (v == null) return css("--grilla");
  const azules = ["#cde2fb", "#9ec5f4", "#6da7ec", "#3987e5", "#256abf"];
  const rojos = ["#fbd5d2", "#f5aaa4", "#ec7d76", "#e34948", "#b8302f"];
  const paso = Math.min(4, Math.floor((Math.abs(v) / (max || 1)) * 5));
  if (Math.abs(v) < max * 0.02) return css("--insignia");
  return v > 0 ? azules[paso] : rojos[paso];
}

function colorSecuencial(v, max) {
  const azules = ["#cde2fb", "#9ec5f4", "#6da7ec", "#3987e5", "#256abf", "#184f95"];
  if (v == null) return css("--grilla");
  return azules[Math.min(5, Math.floor((v / (max || 1)) * 6))];
}

// Mapa con series por provincia: las vistas se calculan acá, con el mismo criterio que los gráficos.
function fichaMapaSerie(m, geo) {
  const anual = m.frecuencia === "A";
  const esIndiceM = m.tipo_valor === "indice";
  const TOTAL = "Total del país";
  const nombres = Object.keys(m.provincias);
  // provincia -> clave de serie (las regiones del IPC agrupan provincias)
  const claveDe = {};
  if (m.regiones) Object.entries(m.regiones).forEach(([r, ps]) => ps.forEach((p) => (claveDe[p] = r)));
  const serieDe = (n) => m.provincias[claveDe[n] || n];
  const idx = (lista, f) => { const k = lista.findIndex(([x]) => (anual ? x.slice(0, 4) === f.slice(0, 4) : x === f)); return k; };
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  const mover = (f, meses) => { const d = fecha(f); d.setMonth(d.getMonth() + meses); return iso(d); };
  const pct = (a, b) => (a == null || b == null || !b ? null : (a / b - 1) * 100);
  // fecha de inicio común (la más tardía entre los primeros datos), para que "desde" compare lo mismo
  // "desde": el primer dato del total del país (las provincias que empiezan después muestran s/d)
  const inicioComun = (m.provincias[TOTAL] || m.provincias[nombres[0]])[0][0];
  const anioInicio = inicioComun.slice(0, 4);
  const gestionesDisp = GESTIONES.filter((g) => (g.hasta || "9999") > inicioComun);
  let gestion = gestionesDisp[gestionesDisp.length - 1];
  const VISTAS_S = [
    esIndiceM ? { id: "mensual", texto: "Mensual", desc: "Variación % del último mes contra el anterior." }
              : { id: "actual", texto: "Valor actual", desc: `${m.unidad_actual} (último dato).`, nivel: true },
    { id: "interanual", texto: "Interanual", desc: anual ? "Variación % contra el año anterior." : "Variación % contra el mismo mes del año anterior." },
    { id: "gestion_actual", texto: "Gestión actual", desc: anual ? `Variación % desde ${m.base.slice(0, 4)}, el último año antes del gobierno actual.` : `Variación % ${esIndiceM ? "acumulada " : ""}desde ${periodo(m.base, "M")}, el mes previo a asumir el gobierno actual.` },
    { id: "desde", texto: `Desde ${anioInicio}`, desc: `Variación % ${esIndiceM ? "acumulada " : ""}desde ${anual ? anioInicio : periodo(inicioComun, "M")}, el primer dato de la serie (s/d: la provincia no tiene dato de ese momento).` },
    { id: "gestion", texto: "Por gestión", desc: "" },
  ];
  let vista = "interanual";
  function valor(n, v) {
    const s = serieDe(n);
    if (!s || !s.length) return null;
    const k = s.length - 1, [fu, vu] = s[k];
    if (v === "actual") return m.actual ? m.actual[n] ?? null : vu;
    if (v === "mensual") return k ? pct(vu, s[k - 1][1]) : null;
    if (v === "interanual") { const j = idx(s, anual ? `${+fu.slice(0, 4) - 1}-01-01` : mover(fu, -12)); return j < 0 ? null : pct(vu, s[j][1]); }
    if (v === "gestion_actual") { const j = idx(s, m.base); return j < 0 ? null : pct(vu, s[j][1]); }
    if (v === "desde") { const j = idx(s, inicioComun); return j < 0 ? null : pct(vu, s[j][1]); }
    if (v === "gestion") {
      const ini = anual ? `${fecha(gestion.desde).getFullYear() - (fecha(gestion.desde).getMonth() >= 6 ? 0 : 1)}-01-01` : basePrevia(gestion.desde);
      const j = idx(s, ini);
      if (j < 0) return null;
      let fin = k;
      if (gestion.hasta) { const h = idx(s, anual ? `${fecha(gestion.hasta).getFullYear() - 1}-01-01` : basePrevia(gestion.hasta)); if (h >= 0) fin = h; else if (s[k][0] > gestion.hasta) return null; }
      return pct(s[fin][1], s[j][1]);
    }
    return null;
  }
  let elegida = TOTAL in m.provincias ? TOTAL : nombres[0];
  const H = 420;
  const cont = el("div", { class: "mapa" });
  const leyenda = el("div", { class: "mapa-leyenda" });
  const tabla = el("ol", { class: "mapa-lista" });
  const desc = el("p", { class: "leyenda-vista" });
  const grafico = el("div", { class: "grafico" });
  const tituloGraf = el("p", { class: "leyenda-vista" });
  const leyendaGraf = el("ul", { class: "leyenda" });
  const selGestion = el("select", { class: "selector", "aria-label": "Gestión", onchange: (e) => { gestion = gestionesDisp[e.target.selectedIndex]; render(); } },
    ...gestionesDisp.map((g) => el("option", { text: g.nombre, selected: g === gestion })));
  const cajaGestion = el("label", { class: "etiqueta-selector", style: "display:none" }, "Gestión: ", selGestion);
  const botones = VISTAS_S.map((v) => el("button", { type: "button", "aria-pressed": String(v.id === vista), text: v.texto, onclick: () => { vista = v.id; render(); } }));
  const tip = document.getElementById("tooltip");
  const corto = (n) => n.replace(", Antártida e Islas del Atlántico Sur", "");
  const fmtActual = (v) => (v == null ? "s/d" : fmt(v / (m.escala_actual || 1), m.dec_actual ?? 1));
  function render() {
    botones.forEach((b, i) => b.setAttribute("aria-pressed", String(VISTAS_S[i].id === vista)));
    const vv = VISTAS_S.find((v) => v.id === vista);
    cajaGestion.style.display = vista === "gestion" ? "" : "none";
    desc.textContent = vista === "gestion"
      ? `Variación % ${esIndiceM ? "acumulada " : ""}durante la gestión de ${gestion.nombre}${gestion.hasta ? "" : " (hasta el último dato)"}.`
      : vv.desc;
    const fmtV = (v) => (vv.nivel ? fmtActual(v) : v == null ? "s/d" : signo(v) + "%");
    const claves = m.regiones ? Object.keys(m.regiones) : nombres.filter((n) => n !== TOTAL);
    const vals = claves.map((n) => [n, valor(m.regiones ? m.regiones[n][0] : n, vista)]);
    const conDato = vals.map(([, v]) => v).filter((v) => v != null);
    const secuencial = vv.nivel || (conDato.length && Math.min(...conDato) >= 0);
    const max = Math.max(...conDato.map(Math.abs), 1e-9);
    // en variaciones todas positivas (p. ej. inflación), la escala va del mínimo al máximo para que se vean las diferencias
    const piso = secuencial && !vv.nivel && conDato.length > 1 ? Math.min(...conDato) : 0;
    const colorDe = (v) => (secuencial ? colorSecuencial(v == null ? null : v - piso, max - piso || 1e-9) : colorDivergente(v, max));
    const W = Math.min(cont.clientWidth || 300, 340);
    const path = proyectar(geo, W, H);
    cont.innerHTML = "";
    const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": `${m.nombre}: ${desc.textContent}` });
    geo.features.forEach((f) => {
      const n = f.properties.nombre, v = valor(n, vista);
      const sel = (claveDe[n] || n) === (claveDe[elegida] || elegida);
      const p = svgEl("path", { d: path(f.geometry), fill: colorDe(v), stroke: sel ? css("--tinta") : css("--superficie"), "stroke-width": sel ? 1.6 : 0.8, style: "cursor:pointer" });
      const mostrar = (ev) => {
        tip.innerHTML = "";
        tip.append(el("div", { class: "t-fecha", text: corto(n) + (claveDe[n] ? ` (región ${claveDe[n]})` : "") }), el("div", { class: "t-fila" }, el("span", { text: vista === "gestion" ? gestion.nombre.split(" ").pop() : vv.texto }), el("span", { text: fmtV(v) })));
        tip.hidden = false;
        tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 8, ev.clientX + 14) + "px";
        tip.style.top = Math.max(8, ev.clientY - tip.offsetHeight - 12) + "px";
      };
      p.addEventListener("mousemove", mostrar);
      p.addEventListener("mouseleave", () => { tip.hidden = true; });
      p.addEventListener("click", () => { elegida = claveDe[n] ? m.regiones[claveDe[n]][0] : n; tip.hidden = true; render(); });
      svg.append(p);
    });
    cont.append(svg);
    leyenda.innerHTML = "";
    const escala = secuencial ? [piso, piso + (max - piso) / 3, piso + (2 * (max - piso)) / 3, max] : [-max, -max / 2, 0, max / 2, max];
    leyenda.append(...escala.map((v) => el("span", {}, el("i", { style: `background:${colorDe(v === 0 ? 0 : v - (v - piso) * 0.001)}` }), vv.nivel ? fmtActual(v) : signo(v, max < 10 ? 1 : 0) + "%")));
    tabla.innerHTML = "";
    const total = valor(TOTAL, vista);
    [...vals].sort((a, b) => (b[1] ?? -1e18) - (a[1] ?? -1e18)).forEach(([n, v]) => {
      const clave = m.regiones ? m.regiones[n][0] : n;
      tabla.append(el("li", { class: (claveDe[clave] || clave) === (claveDe[elegida] || elegida) ? "elegida" : "" },
        el("button", { type: "button", class: "mapa-fila", onclick: () => { elegida = clave; render(); } }, el("span", { text: corto(n) }), el("span", { text: fmtV(v) }))));
    });
    if (total != null) tabla.append(el("li", { class: "total" + (elegida === TOTAL ? " elegida" : "") },
      el("button", { type: "button", class: "mapa-fila", onclick: () => { elegida = TOTAL; render(); } }, el("span", { text: TOTAL }), el("span", { text: fmtV(total) }))));
    dibujarEvolucion();
  }
  function dibujarEvolucion() {
    const nombreSel = claveDe[elegida] ? `región ${claveDe[elegida]}` : corto(elegida);
    const enVariacion = esIndiceM || vista === "interanual" || vista === "mensual";
    const prep = (s) => {
      const pts = s.map(([f, v]) => [fecha(f), v]);
      if (!enVariacion) return pts;
      const salto = anual ? 1 : 12;
      return pts.slice(salto).map(([f, v], i) => [f, (v / pts[i][1] - 1) * 100]);
    };
    const lineas = [];
    const sel = serieDe(elegida);
    if (sel) lineas.push({ nombre: claveDe[elegida] ? claveDe[elegida] : corto(elegida), color: css("--s1"), puntos: prep(sel), grueso: true });
    // en variación se compara contra el total del país; en nivel, el total tiene otra escala y no se muestra
    if (enVariacion && elegida !== TOTAL && m.provincias[TOTAL]) lineas.push({ nombre: TOTAL, color: css("--tinta-3"), puntos: prep(m.provincias[TOTAL]), grueso: false });
    if (m.proyeccion && !enVariacion && sel && m.proyeccion[elegida]) {
      lineas.push({ nombre: "Proyección del INDEC", color: css("--s2"), puntos: prep(m.proyeccion[elegida].filter(([f]) => f >= sel[sel.length - 1][0])), grueso: false });
    }
    const usadas = lineas.filter((l) => l.puntos.length > 1);
    if (!usadas.length) { grafico.innerHTML = ""; tituloGraf.textContent = ""; return; }
    tituloGraf.textContent = enVariacion
      ? `Evolución: variación % ${anual ? "anual" : "interanual"} de ${nombreSel}${elegida !== TOTAL ? " y del total del país" : ""}. Tocá una provincia en el mapa o en la lista para cambiarla.`
      : `Evolución de ${nombreSel}. Tocá una provincia en el mapa o en la lista para cambiarla.`;
    const maxAbs = Math.max(...usadas.flatMap((l) => l.puntos.map((p) => Math.abs(p[1]))), 0);
    const cfg = enVariacion
      ? { eje: (y) => fmt(y, maxAbs < 10 ? 1 : 0) + "%", tip: (y) => fmt(y, 1) + "%", unidadEje: "", referencia: 0 }
      : (() => { const mg = magnitud(m.unidad, maxAbs); const dec = decimales(maxAbs / mg.div);
          return { eje: (y) => fmt(y / mg.div, Math.max(0, dec - 1)), tip: (y) => fmt(y / mg.div, dec), unidadEje: mg.unidad, referencia: null }; })();
    leyendaGraf.innerHTML = "";
    leyendaGraf.hidden = usadas.length < 2;
    usadas.forEach((l) => leyendaGraf.append(el("li", {}, el("i", { style: `background:${l.color}` }), l.nombre)));
    dibujar(grafico, { ...cfg, series: usadas, tipoX: "fecha", bandas: true, titulo: tituloGraf.textContent, frecuencia: anual ? "A" : "M" });
  }
  const t = valor(TOTAL, "interanual");
  const art = el("article", { class: "ficha ancha", id: m.id },
    el("div", { class: "ficha-cab" },
      el("div", {}, el("h3", { text: m.nombre }), el("p", { class: "unidad", text: `Último dato: ${anual ? m.fecha.slice(0, 4) : periodo(m.fecha, "M")}` })),
      t != null ? el("div", { class: "cifra" }, el("span", { class: "grande" }, signo(t) + "%", el("small", { text: anual ? " anual" : " interanual" })), el("span", { class: "chica", text: "total del país" })) : null),
    el("div", { class: "vistas", role: "group", "aria-label": "Vista del mapa" }, ...botones), cajaGestion, desc,
    el("div", { class: "mapa-cuerpo" }, el("div", {}, cont, leyenda), tabla),
    tituloGraf, grafico, leyendaGraf,
    m.nota ? el("p", { class: "nota", text: m.nota }) : null,
    el("div", { class: "ficha-pie" }, el("span", { text: `Fuente: ${m.fuente}` })));
  new ResizeObserver(() => render()).observe(cont);
  return art;
}

function fichaMapa(m, geo) {
  if (m.tipo === "serie") return fichaMapaSerie(m, geo);
  const VISTAS = m.vistas || VISTAS_MAPA.map((v) => ({ ...v, sufijo: "%" }));
  let vista = VISTAS.find((v) => v.id === "interanual") ? "interanual" : VISTAS[0].id;
  const H = 420;
  const cont = el("div", { class: "mapa" });
  const leyenda = el("div", { class: "mapa-leyenda" });
  const tabla = el("ol", { class: "mapa-lista" });
  const desc = el("p", { class: "leyenda-vista" });
  const botones = VISTAS.map((v) => el("button", { type: "button", "aria-pressed": String(v.id === vista), text: v.texto, onclick: () => { vista = v.id; render(); } }));
  const tip = document.getElementById("tooltip");
  function render() {
    botones.forEach((b, i) => b.setAttribute("aria-pressed", String(VISTAS[i].id === vista)));
    const vv = VISTAS.find((v) => v.id === vista);
    const suf = vv.sufijo || "%";
    const fmtV = (v) => (v == null ? "s/d" : (vv.secuencial ? fmt(v, 1) : signo(v)) + suf);
    const colorDe = (v, max) => (vv.secuencial ? colorSecuencial(v, max) : colorDivergente(v, max));
    desc.textContent = vv.desc;
    const vals = Object.entries(m.provincias).filter(([n]) => n !== "Total del país").map(([n, x]) => [n, x[vista]]);
    const max = Math.max(...vals.map(([, v]) => Math.abs(v ?? 0)), 0.1);
    const W = Math.min(cont.clientWidth || 300, 340);
    const path = proyectar(geo, W, H);
    cont.innerHTML = "";
    const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": `${m.nombre}: ${desc.textContent}` });
    geo.features.forEach((f) => {
      const n = f.properties.nombre, v = m.provincias[n]?.[vista];
      const p = svgEl("path", { d: path(f.geometry), fill: colorDe(v, max), stroke: css("--superficie"), "stroke-width": 0.8 });
      const mostrar = (ev) => {
        tip.innerHTML = "";
        tip.append(el("div", { class: "t-fecha", text: n.replace(", Antártida e Islas del Atlántico Sur", "") }), el("div", { class: "t-fila" }, el("span", { text: vv.texto }), el("span", { text: fmtV(v) })));
        tip.hidden = false;
        tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 8, ev.clientX + 14) + "px";
        tip.style.top = Math.max(8, ev.clientY - tip.offsetHeight - 12) + "px";
        p.setAttribute("stroke", css("--tinta")); p.setAttribute("stroke-width", 1.5);
      };
      p.addEventListener("mousemove", mostrar);
      p.addEventListener("mouseleave", () => { tip.hidden = true; p.setAttribute("stroke", css("--superficie")); p.setAttribute("stroke-width", 0.8); });
      svg.append(p);
    });
    cont.append(svg);
    leyenda.innerHTML = "";
    const escala = vv.secuencial ? [0, max / 3, (2 * max) / 3, max] : [-max, -max / 2, 0, max / 2, max];
    leyenda.append(...escala.map((v) => el("span", {}, el("i", { style: `background:${colorDe(v === 0 ? 0 : v * 0.999, max)}` }), (vv.secuencial ? fmt(v, 0) : signo(v, max < 10 ? 1 : 0)) + suf)));
    tabla.innerHTML = "";
    [...vals].sort((a, b) => (b[1] ?? -1e9) - (a[1] ?? -1e9)).forEach(([n, v]) =>
      tabla.append(el("li", {}, el("span", { text: n.replace(", Antártida e Islas del Atlántico Sur", "") }), el("span", { text: fmtV(v) }))));
  }
  const total = m.provincias["Total del país"];
  const art = el("article", { class: "ficha ancha", id: m.id },
    el("div", { class: "ficha-cab" },
      el("div", {}, el("h3", { text: m.nombre }), el("p", { class: "unidad", text: `${m.unidad} · ${m.periodo || periodo(m.fecha, "M")}` })),
      total ? el("div", { class: "cifra" }, el("span", { class: "grande" }, signo(total[VISTAS[m.vistas ? 0 : 1].id]) + (VISTAS[m.vistas ? 0 : 1].sufijo || "%"), el("small", { text: " " + VISTAS[m.vistas ? 0 : 1].texto.toLowerCase() })), el("span", { class: "chica", text: "total del país" })) : null),
    el("div", { class: "vistas", role: "group", "aria-label": "Vista del mapa" }, ...botones), desc,
    el("div", { class: "mapa-cuerpo" }, el("div", {}, cont, leyenda), tabla),
    m.nota ? el("p", { class: "nota", text: m.nota }) : null,
    el("div", { class: "ficha-pie" }, el("span", { text: `Fuente: ${m.fuente}` })));
  new ResizeObserver(() => render()).observe(cont);
  return art;
}

/* ---------- Gobierno (registros con nombre) ---------- */

function parseCSV(texto) {
  const filas = []; let fila = [], campo = "", q = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (q) {
      if (ch === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (ch === '"') q = false;
      else campo += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { fila.push(campo); campo = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && texto[i + 1] === "\n") i++;
      fila.push(campo); campo = "";
      if (fila.some((c) => c !== "")) filas.push(fila);
      fila = [];
    } else campo += ch;
  }
  if (campo !== "" || fila.length) { fila.push(campo); filas.push(fila); }
  const [cab, ...resto] = filas;
  return resto.map((r) => Object.fromEntries(cab.map((c, i) => [c, (r[i] || "").trim()])));
}
async function csv(nombre) {
  try {
    const r = await fetch(`${DATOS}politica/${nombre}.csv`, { cache: "no-cache" });
    if (!r.ok) return null;
    return parseCSV(await r.text());
  } catch { return null; }
}

function correspondeGestion(valor, gestion) {
  if (!valor) return false;
  if (valor === gestion.nombre) return true;
  if (valor.includes("/")) {
    const base = gestion.nombre.replace(/ I+$/, "");
    return valor.split("/").map((s) => s.trim()).includes(base);
  }
  return false;
}

function fuentes(texto) {
  const urls = (texto || "").split(/[;|\s]+/).filter((u) => /^https?:\/\//.test(u));
  if (!urls.length) return null;
  return el("p", { class: "fuentes" }, ...urls.map((u) => {
    let host = u; try { host = new URL(u).hostname.replace(/^www\d?\./, ""); } catch {}
    return el("a", { href: u, target: "_blank", rel: "noopener", text: host });
  }));
}

function fechaCorta(s) {
  if (!s) return "";
  const m = s.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (!m) return s;
  return `${m[3] ? Number(m[3]) + " " : ""}${MESES[Number(m[2]) - 1]} ${m[1]}`;
}

/* Estados con color: rojo = condena / incumplida / vetada; naranja = intermedio desfavorable;
   ámbar = en curso; violeta = procesado; azul = investigación o avance; verde = cumplida / vigente / sobreseído */
const TONOS = {
  "Condena firme": "rojo", "Condena en primera instancia": "naranja", "En juicio": "ambar", "Elevada a juicio": "ambar",
  "Procesado": "violeta", "En investigación": "azul", "Sobreseído": "verde", "Sin causa judicial": "gris",
  "Sancionada": "verde", "Vigente": "verde", "Veto superado": "azul", "Vetada": "rojo", "Rechazada": "gris", "Pendiente": "ambar",
  "Cumplida": "verde", "Incumplida": "rojo", "Incumplida con avances": "naranja", "En proceso, adelantada": "azul", "En proceso, demorada": "ambar",
};
const tono = (estado) => TONOS[estado] || "gris";

function resumenEstados(filas, campo, orden) {
  const cuentas = {};
  filas.forEach((r) => { const e = r[campo]; if (e) cuentas[e] = (cuentas[e] || 0) + 1; });
  const claves = Object.keys(cuentas).sort((a, b) => (orden.indexOf(a) + 99) % 99 - (orden.indexOf(b) + 99) % 99);
  return el("div", { class: "estados-resumen" }, ...claves.map((k) =>
    el("span", { class: "estado-chip tono-" + tono(k) }, el("strong", { text: String(cuentas[k]) }), " " + k)));
}

function bloqueLista(titulo, intro, filas, item, { porGestion = true, estado = null, orden = [] } = {}) {
  const lista = el("div", { class: "lista" });
  const caja = el("div", { class: "bloque", id: slug(titulo) }, el("h3", { text: titulo }), el("p", { class: "intro", text: intro }));
  const resumen = el("div");
  let filtro = null, todos = false;
  const MAX = 8;
  const pintar = () => {
    lista.innerHTML = "";
    const sel = filtro ? filas.filter((r) => correspondeGestion(r.gestion, filtro)) : filas;
    if (estado) { resumen.innerHTML = ""; resumen.append(resumenEstados(sel, estado, orden)); }
    if (!sel.length) lista.append(el("p", { class: "vacio", text: "Sin registros para esta gestión." }));
    (todos ? sel : sel.slice(0, MAX)).forEach((r) => lista.append(item(r)));
    if (sel.length > MAX) lista.append(el("button", { type: "button", class: "ver-mas", text: todos ? "Ver menos" : `Ver los ${sel.length}`,
      onclick: () => { todos = !todos; pintar(); } }));
  };
  if (porGestion) {
    const opciones = [null, ...GESTIONES.filter((g) => filas.some((r) => correspondeGestion(r.gestion, g)))];
    const botones = opciones.map((g) => el("button", { type: "button", "aria-pressed": String(g === null), text: g ? g.corto : "Todas",
      onclick: () => { filtro = g; todos = false; botones.forEach((b, i) => b.setAttribute("aria-pressed", String(opciones[i] === g))); pintar(); } }));
    caja.append(el("div", { class: "filtro", role: "group", "aria-label": "Filtrar por gestión" }, ...botones));
  }
  caja.append(resumen, lista);
  pintar();
  return caja;
}

function itemDetalle({ insignia, fuerte, estado, titulo, meta, resumen, cita, campos, fuentesTexto }) {
  const dl = el("dl");
  for (const [k, v] of campos) if (v) dl.append(el("dt", { text: k }), el("dd", { text: v }));
  return el("details", { class: "item" + (estado ? " con-estado tono-" + tono(estado) : "") },
    el("summary", {},
      estado ? el("span", { class: "estado tono-" + tono(estado), text: estado }) : null,
      el("div", { class: "item-cab" },
        insignia ? el("span", { class: "insignia" + (fuerte ? " fuerte" : ""), text: insignia }) : null,
        el("span", { class: "item-titulo", text: titulo }),
        meta ? el("span", { class: "item-meta", text: meta }) : null),
      resumen ? el("p", { class: "item-resumen", text: resumen }) : null,
      cita ? el("p", { class: "cita", text: cita }) : null),
    dl, fuentes(fuentesTexto));
}

const cortoGestion = (g) => (g || "").split("/").map((s) => (GESTIONES.find((x) => x.nombre === s.trim()) || { corto: s.trim().replace("Cristina Fernández de Kirchner", "CFK") }).corto).join(" / ");

async function gobierno() {
  const [promesas, causas, leyes, dichos, altos, ministros] = await Promise.all(
    ["promesas", "causas", "leyes", "dichos", "gabinete_altos_funcionarios", "gabinete_ministros"].map(csv));
  const cont = document.getElementById("gobierno-bloques");
  let alguno = false;

  if (promesas) {
    alguno = true;
    cont.append(bloqueLista("Promesas y hechos",
      "Promesas de campaña y de asunción con su veredicto al cierre del mandato (o al último balance). Macri, Fernández y Milei: relevamiento de Chequeado, salvo dos promesas de Milei (dolarizar y cerrar el Banco Central) que el sitio califica como incumplidas a la fecha porque el resultado prometido no existe; cada una lo indica en su metodología. Kirchner y CFK: relevamiento propio con el mismo criterio, a partir del discurso de asunción y anuncios formales.",
      promesas.filter((r) => r.veredicto), (r) => itemDetalle({
        estado: r.veredicto, titulo: r.promesa, meta: cortoGestion(r.gestion),
        resumen: r.dato_clave, campos: [["Veredicto al", fechaCorta(r.fecha_veredicto)], ["Metodología", r.metodologia]], fuentesTexto: r.fuente }),
      { estado: "veredicto", orden: ["Cumplida", "En proceso, adelantada", "En proceso, demorada", "Incumplida con avances", "Incumplida"] }));
  }
  if (causas) {
    alguno = true;
    cont.append(bloqueLista("Causas judiciales e investigaciones",
      "Casos con causa judicial y cobertura de medios de distintas líneas editoriales, con su estado procesal a la fecha indicada. Aparte, investigaciones administrativas o periodísticas sin causa judicial. Ser investigado no implica culpabilidad.",
      causas, (r) => itemDetalle({
        estado: r.estado_resumen, insignia: r.tipo && r.tipo.startsWith("Causa") ? (r.materia || "Causa judicial") : "Investigación administrativa", titulo: r.caso, meta: cortoGestion(r.gestion),
        resumen: r.estado_judicial,
        campos: [["Qué se investiga", r.que_se_investiga], ["Principales acusados", r.principales_acusados], ["Tribunal u organismo", r.tribunal], ["Estado al", fechaCorta(r.fecha_estado)]],
        fuentesTexto: r.fuentes }),
      { estado: "estado_resumen", orden: ["Condena firme", "Condena en primera instancia", "En juicio", "Elevada a juicio", "Procesado", "En investigación", "Sobreseído", "Sin causa judicial"] }));
  }
  if (leyes) {
    alguno = true;
    cont.append(bloqueLista("Leyes y decretos discutidos",
      "Normas propuestas desde diciembre de 2023 por el Gobierno, sus aliados o la oposición: recorrido, resultado, cambios en el trámite y judicialización.",
      leyes, (r) => itemDetalle({
        estado: r.estado_resumen, titulo: r.norma, meta: r.impulsor, resumen: r.que_proponia,
        campos: [["Resultado", r.resultado], ["Recorrido", r.recorrido], ["Cómo votó el oficialismo", r.voto_oficialismo], ["Cambios en el trámite", r.cambios_en_el_tramite], ["Judicialización o aplicación", r.judicializacion_o_aplicacion], ["Estado al", fechaCorta(r.fecha_estado)]],
        fuentesTexto: r.fuentes }),
      { porGestion: false, estado: "estado_resumen", orden: ["Sancionada", "Vigente", "Veto superado", "Pendiente", "Vetada", "Rechazada"] }));
  }
  if (dichos) {
    alguno = true;
    cont.append(bloqueLista("Dichos, prensa y redes",
      "Dichos de funcionarios en ejercicio, agresiones o presiones a periodistas y medios, y conducta en redes, con cita textual y fuente. No incluye a particulares.",
      dichos, (r) => itemDetalle({
        insignia: r.tipo, titulo: `${r.protagonista} — ${fechaCorta(r.fecha)}`, meta: r.cargo, resumen: r.hecho,
        cita: r.cita_textual ? `“${r.cita_textual.replace(/^"|"$/g, "")}”` : null,
        campos: [["Desenlace", r.desenlace]], fuentesTexto: r.fuentes })));
  }
  if (altos || ministros) {
    alguno = true;
    const caja = el("div", { class: "bloque", id: "gabinete" }, el("h3", { text: "Rotación de funcionarios" }));
    if (altos) {
      caja.append(el("p", { class: "intro", text: "Renuncias de altos funcionarios políticos por gestión, según el recuento del politólogo Pablo Salinas (no publica su metodología)." }));
      const max = Math.max(...altos.map((r) => Number(r.renuncias_altos_funcionarios) || 0));
      const barras = el("div", { class: "barras" });
      altos.forEach((r) => {
        const n = Number(r.renuncias_altos_funcionarios);
        const g = GESTIONES.find((x) => x.nombre === r.gestion);
        const pista = el("div", { class: "pista" });
        if (n) {
          const pct = (n / max) * 100;
          pista.append(el("div", { class: "relleno", style: `width:${pct}%` }), el("span", { class: "num" + (pct > 70 ? " dentro" : ""), style: `left:${pct}%`, text: fmt(n, 0) + (r.nota && r.nota.startsWith("En curso") ? " (en curso)" : "") }));
        } else pista.append(el("span", { class: "sin-dato", text: r.nota || "Sin dato publicado" }));
        barras.append(el("div", { class: "barra" }, el("span", { text: g ? g.corto : r.gestion }), pista));
      });
      caja.append(barras, fuentes(altos.map((r) => r.fuente).filter((v, i, a) => a.indexOf(v) === i).join(";")));
    }
    if (ministros) {
      caja.append(el("p", { class: "intro", style: "margin-top:20px", text: "Ministros y jefes de Gabinete. Reemplazo: otra persona asume la misma cartera. Reestructuración: la cartera se elimina, fusiona o cambia de nombre. Traslado: la misma persona pasa a otra cartera." }));
      const t = el("table", { class: "tabla" });
      t.append(el("thead", {}, el("tr", {}, ...["Gestión", "Ministros", "Reemplazos", "Por año", "Traslados", "Reestructuraciones", "Permanencia media (meses)"].map((h) => el("th", { scope: "col", text: h })))));
      const tb = el("tbody");
      ministros.forEach((r) => tb.append(el("tr", {}, el("td", { text: cortoGestion(r.gestion) + (r.gestion === "Javier Milei" ? " (en curso)" : "") }),
        ...[r.ministros, r.reemplazos, fmt(Number(r.reemplazos_por_anio), 1), r.traslados, r.reestructuraciones, fmt(Number(r.permanencia_promedio_meses), 1)].map((v) => el("td", { text: v })))));
      t.append(tb);
      caja.append(el("div", { class: "tabla-envoltura" }, t));
    }
    cont.append(caja);
  }
  if (alguno) {
    document.getElementById("gobierno").hidden = false;
    document.getElementById("nav-secciones").append(el("a", { href: "#gobierno", text: "Gobierno" }));
  }
}

/* ---------- Diagnóstico ---------- */

async function diagnostico() {
  let d;
  try { d = await (await fetch(`${DATOS}politica/diagnostico.json`, { cache: "no-cache" })).json(); } catch { return; }
  const cont = document.getElementById("diagnostico-cuerpo");
  cont.append(el("p", { class: "intro", text: `${d.intro} Elaborado el ${fechaCorta(d.elaborado)}.` }));
  d.bloques.forEach((b) => {
    const lista = el("ul", { class: "diag-lista" }, ...b.items.map((t) => el("li", { text: t })));
    cont.append(el("div", { class: "bloque" }, el("h3", { text: b.titulo }), lista));
  });
  const fuentes = el("ul", { class: "diag-fuentes" }, ...d.fuentes.map(([t, u]) => el("li", {}, el("a", { href: u, text: t, target: "_blank", rel: "noopener" }))));
  cont.append(el("div", { class: "bloque" }, el("h3", { text: "Fuentes" }), fuentes));
  document.getElementById("diagnostico").hidden = false;
  document.getElementById("nav-secciones").append(el("a", { href: "#diagnostico", text: "Diagnóstico" }));
}


/* ---------- Buscador ---------- */

const normalizar = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Arma el índice a partir de lo que quedó dibujado en la página: fichas, mapas, grupos (con sus
// miembros), variantes de un menú (p. ej. provincias) y los bloques de Gobierno y Diagnóstico.
function indiceBusqueda(extras) {
  const items = [];
  document.querySelectorAll("#secciones .seccion").forEach((sec) => {
    const seccion = sec.querySelector("h2")?.textContent || "";
    sec.querySelectorAll(":scope .grilla > article").forEach((art) => {
      const titulo = art.querySelector("h3")?.textContent || "";
      const nota = art.querySelector(":scope > .nota")?.textContent || "";
      items.push({ titulo, seccion, destino: art.id, texto: nota });
      // miembros de un ranking: cada fila es buscable y al elegirla se abre su serie
      art.querySelectorAll(":scope > .ranking .rank-nombre").forEach((n) =>
        items.push({ titulo: `${n.textContent} · ${titulo}`, seccion, destino: art.id, fila: n.textContent, texto: "" }));
      // provincias de los mapas
      art.querySelectorAll(":scope .mapa-lista .mapa-fila span:first-child").forEach((n) => {
        if (n.textContent !== "Total del país") items.push({ titulo: `${n.textContent} · ${titulo}`, seccion, destino: art.id, provincia: n.textContent, texto: "", menor: true });
      });
      // opciones de un menú (variantes, p. ej. Ingresos Brutos por provincia)
      art.querySelectorAll(":scope > .selector-variante option").forEach((o, i) => {
        if (i) items.push({ titulo: `${titulo.split(":")[0]}: ${o.textContent}`, seccion, destino: art.id, variante: o.value, texto: "" });
      });
    });
  });
  document.querySelectorAll("#gobierno .bloque, #diagnostico .bloque").forEach((b) => {
    const sec = b.closest("section");
    if (!sec || sec.hidden) return;
    if (!b.id) b.id = "b-" + slug(b.querySelector("h3")?.textContent || Math.random().toString(36).slice(2));
    items.push({ titulo: b.querySelector("h3")?.textContent || "", seccion: sec.querySelector("h2")?.textContent || "", destino: b.id,
      texto: (b.querySelector(".intro")?.textContent || "") + " " + (sec.id === "diagnostico" ? b.textContent.slice(0, 400) : "") });
  });
  (extras || []).forEach((x) => items.push(x));
  items.forEach((it) => { it._t = normalizar(it.titulo); it._s = normalizar(it.seccion); it._x = normalizar(it.texto); });
  return items;
}

function buscar(items, consulta) {
  const palabras = normalizar(consulta).split(/\s+/).filter((p) => p.length >= 2);
  if (!palabras.length) return [];
  const res = [];
  for (const it of items) {
    let puntos = 0, ok = true;
    for (const p of palabras) {
      if (it._t.includes(p)) puntos += it._t.startsWith(p) || it._t.includes(" " + p) ? 6 : 4;
      else if (it._s.includes(p)) puntos += 2;
      else if (it._x.includes(p)) puntos += 1;
      else { ok = false; break; }
    }
    if (ok) res.push([puntos - (it.menor ? 1 : 0) - it.titulo.length / 400, it]);
  }
  return res.sort((a, b) => b[0] - a[0]).map(([, it]) => it).slice(0, 12);
}

async function irA(it) {
  let destino = document.getElementById(it.destino);
  if (!destino) return;
  if (it.variante) {
    const sel = destino.querySelector(":scope > .selector-variante select");
    if (sel && sel.value !== it.variante) {
      sel.value = it.variante;
      sel.dispatchEvent(new Event("change"));
      for (let k = 0; k < 20 && document.getElementById(it.destino)?.querySelector("select")?.value !== it.variante; k++) await new Promise((r) => setTimeout(r, 100));
      destino = document.getElementById(it.destino);
    }
  }
  if (it.fila) [...destino.querySelectorAll(":scope > .ranking .rank-fila")].find((b) => b.querySelector(".rank-nombre")?.textContent === it.fila)?.click();
  if (it.provincia) [...destino.querySelectorAll(".mapa-fila")].find((b) => b.firstChild?.textContent === it.provincia)?.click();
  destino.scrollIntoView({ behavior: "smooth", block: "start" });
  destino.classList.remove("resaltada"); void destino.offsetWidth; destino.classList.add("resaltada");
  history.replaceState(null, "", "#" + it.destino);
}

function iniciarBuscador() {
  const input = document.getElementById("buscar"), lista = document.getElementById("buscar-resultados");
  if (!input) return;
  let items = null, resultados = [], activo = -1;
  const cerrar = () => { lista.hidden = true; input.setAttribute("aria-expanded", "false"); activo = -1; };
  const pintar = () => {
    lista.innerHTML = "";
    if (!input.value.trim()) return cerrar();
    if (!resultados.length) lista.append(el("li", { class: "sin-resultados", text: "No hay datos con esas palabras." }));
    resultados.forEach((it, i) => lista.append(el("li", { role: "option", id: `res-${i}`, "aria-selected": String(i === activo),
      onmousedown: (e) => { e.preventDefault(); elegir(i); } }, el("span", { class: "res-titulo", text: it.titulo }), el("span", { class: "res-seccion", text: it.seccion }))));
    lista.hidden = false;
    input.setAttribute("aria-expanded", "true");
    if (activo >= 0) input.setAttribute("aria-activedescendant", `res-${activo}`); else input.removeAttribute("aria-activedescendant");
  };
  const elegir = (i) => { const it = resultados[i]; if (!it) return; cerrar(); input.blur(); irA(it); };
  input.addEventListener("input", () => { items = items || indiceBusqueda(); resultados = buscar(items, input.value); activo = resultados.length ? 0 : -1; pintar(); });
  input.addEventListener("focus", () => { items = null; if (input.value.trim()) input.dispatchEvent(new Event("input")); });
  input.addEventListener("blur", () => setTimeout(cerrar, 150));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); activo = Math.min(resultados.length - 1, activo + 1); pintar(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); activo = Math.max(0, activo - 1); pintar(); }
    else if (e.key === "Enter") { e.preventDefault(); elegir(Math.max(0, activo)); }
    else if (e.key === "Escape") { input.value = ""; cerrar(); }
  });
  // "/" enfoca el buscador desde cualquier parte de la página
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || "")) { e.preventDefault(); input.focus(); }
  });
}

/* ---------- Inicio ---------- */

async function iniciar() {
  const indice = await (await fetch(`${DATOS}indice.json`, { cache: "no-cache" })).json();
  // un archivo con problemas no tumba la página: ese indicador simplemente no se muestra
  const leer = async (id) => { try { return await (await fetch(`${DATOS}${id}.json`, { cache: "no-cache" })).json(); } catch { return null; } };
  const fichas = (await Promise.all(indice.map(async (i) => {
    if (i.tipo !== "grupo" && i.tipo !== "compuesto") return leer(i.id);
    const miembros = (await Promise.all(i.miembros.map(leer))).filter(Boolean);
    return miembros.length ? { ...i, miembros, actualizado: miembros[0].actualizado } : null;
  }))).filter(Boolean);
  const listaMapas = (await leer("mapas/indice")) || [];
  const mapasCargados = (await Promise.all(listaMapas.map((m) => leer(`mapas/${m}`)))).filter(Boolean);
  const geo = mapasCargados.length ? await leer("mapas/provincias") : null;
  const piramide = await leer("distribucion_ingreso");
  const imagen = await leer("encuestas_imagen");
  const poblacion = await leer("poblacion_actividad");
  const problemas = await leer("encuestas_problemas");
  const actualizado = fichas.map((f) => f.actualizado).sort().pop();
  document.getElementById("actualizado").textContent = actualizado ? `Actualizado el ${fechaCorta(actualizado)}.` : "";

  const tarjetas = document.getElementById("tarjetas");
  fichas.filter((f) => f.portada).forEach((f) => tarjetas.append(tarjeta(f)));

  const nav = document.getElementById("nav-secciones");
  const navDinamico = el("span", { class: "nav-dinamico" });
  nav.append(navDinamico);
  const secciones = document.getElementById("secciones");
  const rubros = (await leer("rubros")) || [];
  const cuadros = (await Promise.all(((await leer("tablas/indice")) || []).map((id) => leer(`tablas/${id}`)))).filter(Boolean);
  // todas las fichas por id, también las que se ven dentro de un grupo (para la vista por rubro)
  const porId = {};
  // en la vista por rubro, una ficha que viene de un grupo lleva el nombre del grupo adelante
  // ("Minas y canteras" solo no dice si es actividad o empleo)
  fichas.forEach((f) => { porId[f.id] = f; (f.miembros || []).forEach((m) => { porId[m.id] = { ...m, nombre: `${f.nombre}: ${m.nombre}` }; }); });
  const especiales = (s) => [
    ...(geo ? mapasCargados.filter((m) => m.seccion === s).map((m) => fichaMapa(m, geo)) : []),
    piramide && piramide.seccion === s ? fichaPiramide(piramide) : null,
    problemas && problemas.seccion === s ? fichaProblemas(problemas) : null,
    imagen && imagen.seccion === s ? fichaImagen(imagen) : null,
    poblacion && poblacion.seccion === s ? fichaPoblacion(poblacion) : null,
    ...cuadros.filter((c) => c.seccion === s).map(fichaTabla)].filter(Boolean);
  const agregarSeccion = (id, titulo, intro, fichasComunes, anchas) => {
    navDinamico.append(el("a", { href: `#${id}`, text: titulo }));
    const grilla = el("div", { class: "grilla" });
    // dos fichas por fila: si quedan impares, la última ocupa la fila entera para no dejar un hueco
    fichasComunes.forEach((a, i) => { if (i === fichasComunes.length - 1 && fichasComunes.length % 2) a.classList.add("ancha"); grilla.append(a); });
    anchas.forEach((a) => grilla.append(a));
    secciones.append(el("section", { class: "seccion", id, "aria-labelledby": `t-${id}` }, el("h2", { id: `t-${id}`, text: titulo }),
      intro ? el("p", { class: "intro", text: intro }) : null, grilla));
  };
  const porTema = () => {
    const nombres = [...new Set([...fichas.map((f) => f.seccion), ...mapasCargados.map((m) => m.seccion)])].sort((a, b) => (ORDEN_SECCIONES.indexOf(a) + 99) % 99 - (ORDEN_SECCIONES.indexOf(b) + 99) % 99);
    for (const s of nombres) {
      const id = slug(s);
      navDinamico.append(el("a", { href: `#${id}`, text: s }));
      const grilla = el("div", { class: "grilla" });
      fichas.filter((f) => f.seccion === s).forEach((f) => grilla.append(f.tipo === "grupo" ? fichaGrupo(f) : f.tipo === "compuesto" ? fichaCompuesta(f) : ficha(f)));
      especiales(s).forEach((a) => grilla.append(a));
      secciones.append(el("section", { class: "seccion", id, "aria-labelledby": `t-${id}` }, el("h2", { id: `t-${id}`, text: s }), grilla));
    }
  };
  const porRubro = () => {
    for (const r of rubros) {
      const comunes = [], anchas = [];
      r.items.forEach((it) => {
        if (it.tipo === "indicador" && porId[it.id]) comunes.push(ficha(porId[it.id]));
        else if (it.tipo === "mapa" && geo) { const m = mapasCargados.find((x) => x.id === it.id); if (m) anchas.push(fichaMapa(m, geo)); }
        else if (it.tipo === "tabla") { const c = cuadros.find((x) => x.id === it.id); if (c) anchas.push(fichaTabla(c)); }
      });
      agregarSeccion("rubro-" + r.id, r.nombre, r.intro, comunes, anchas);
    }
  };
  let vista = new URLSearchParams(location.search).get("vista") === "rubro" ? "rubro" : "tema";
  try { if (!location.search.includes("vista=")) vista = localStorage.getItem("vista") === "rubro" ? "rubro" : vista; } catch { /* sin almacenamiento */ }
  const botones = {};
  const pintarVista = (v) => {
    vista = rubros.length ? v : "tema";
    secciones.innerHTML = ""; navDinamico.innerHTML = "";
    (vista === "rubro" ? porRubro : porTema)();
    Object.entries(botones).forEach(([k, b]) => b.setAttribute("aria-pressed", String(k === vista)));
    try { localStorage.setItem("vista", vista); } catch { /* sin almacenamiento */ }
  };
  if (rubros.length) {
    const sw = el("div", { class: "vista-switch", role: "group", "aria-label": "Organizar los datos" }, el("span", { text: "Ver por" }));
    [["tema", "Tema"], ["rubro", "Rubro productivo"]].forEach(([k, txt]) => {
      botones[k] = el("button", { type: "button", text: txt, onclick: () => { if (vista !== k) { pintarVista(k); document.getElementById("secciones").scrollIntoView({ behavior: "smooth" }); } } });
      sw.append(botones[k]);
    });
    nav.prepend(sw);
  }
  pintarVista(vista);
  await gobierno();
  await diagnostico();
  iniciarBuscador();
}

iniciar().catch((e) => {
  document.getElementById("secciones").append(el("p", { class: "vacio", text: "No se pudieron cargar los datos. " + e.message }));
});
