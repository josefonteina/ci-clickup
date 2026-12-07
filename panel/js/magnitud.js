// panel/js/magnitud.js
// Magnitud de las anomalias: no CUANTAS hubo (eso ya lo cuenta la pestaña Anomalias) sino CUANTO
// -- guaranies faltantes/sobrantes, incumplimientos, unidades de mercaderia, vencidos.
//
// El numero al final de cada criterio del checklist ("Faltante — Evidencia: 45000") no tiene la
// misma unidad en todas las tareas: en un arqueo son Gs, en una recepcion son unidades de
// producto, en un incumplimiento es la cantidad de casos. La unidad la declara a mano
// unidades_evidencia.py (raiz del repo) y viaja en el snapshot como `unidades_evidencia`
// ({grupos: {empresa: grupo}, unidades: {"grupo|cod|criterio normalizado": unidad}}). Sin esa
// tabla no se suma nada: sumar sin unidad es mezclar guaranies con cajas.
//
// Funciones puras, sin DOM, igual que metrics.js. Reciben filas de anomaliasDe (instancia +
// criterio + evidencia), ya recortadas por periodo y con sucursal_clave.
//
// No importa nada de metrics.js, a proposito: metrics.js importa de aca (el detector
// evidencia_atipica de Calidad) y un import en las dos direcciones es un ciclo.

// Valores imposibles para su unidad, medidos contra produccion el 2026-12-04: el maximo legitimo
// en Gs era 500.000.000 (Tarea 159, Con saldo) y los cargados por error 120.264.000.000 (Tarea
// 10) y 462.149.103.147 (Tarea 128). Un solo valor asi vuelve inutil cualquier total.
export const TOPES_ATIPICO = {
  gs: 10_000_000_000,
  cantidad: 10_000,
  unidades: 1_000_000,
  kg: 100_000,
  litros: 1_000_000,
  dias: 3_650,
};

// Ademas del tope fijo, un valor 1000 veces mayor que la mediana de su grupo (mismo cod, criterio
// y unidad) es casi seguro un error de carga -- el caso real es un Incumplimiento de la Tarea 61
// cargado como 6.022.889 (parecen Gs) con mediana 1. Con 100 veces se marcaban valores que
// parecen reales (stock negativo de 15.229 en un deposito matriz, mediana 22), por eso 1000.
// Con menos de 5 valores la mediana no es confiable y solo rige el tope.
const FACTOR_MEDIANA = 1000;
const MINIMO_PARA_MEDIANA = 5;

// En Gs la mediana no rige, solo el tope (2026-12-07). Los montos van legitimamente de miles a
// cientos de millones en la misma tarea, y los auditores cargan "1" como marca de "hubo" en vez
// del monto, asi que la mediana del grupo cae a 1 y cualquier monto real parece un error: se
// marcaban la Tarea 51 de APOLO CDE (Faltante 9.519, mediana 1) y la 159 de COTA SA (saldo de
// 500 M, mediana 160 mil), las dos correctas. Los errores reales en Gs (120 mil millones, 462 mil
// millones) los atrapa el tope. Gemelo en unidades_evidencia.py (un test compara los dos).
const UNIDADES_SIN_MEDIANA = new Set(["gs"]);

// "porcentaje" es el puntaje de una evaluacion (Tareas 66 y 97): no es una anomalia y no se suma.
const UNIDADES_NO_SUMABLES = new Set(["porcentaje"]);

const TYPOS = { discrepanacias: "discrepancias" };

// Tiene que dar exactamente lo mismo que unidades_evidencia.normalizar_criterio (Python): la
// clave de la tabla del snapshot se arma alla con esa funcion. Los dos tests usan los mismos casos.
export function normalizarCriterio(texto) {
  let t = String(texto ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "");
  t = t.replace(/\s+/g, " ").trim().toLowerCase().replace(/\.+$/, "").trim();
  t = t.replace(/\bprocedimiento\b/g, "procedimientos");
  for (const [mal, bien] of Object.entries(TYPOS)) t = t.split(mal).join(bien);
  return t;
}

function grupoDe(empresa, tabla) {
  return tabla?.grupos?.[empresa] ?? empresa;
}

export function unidadDe(fila, tabla, criterio = fila.criterio) {
  if (!tabla?.unidades) return null;
  const clave = `${grupoDe(fila.empresa, tabla)}|${Number(fila.cod)}|${normalizarCriterio(criterio)}`;
  return tabla.unidades[clave] ?? null;
}

const MERCADERIA = new Set(["faltante", "sobrante", "averiados", "invertidos"]);

// Categoria de lectura de cada medicion -- lo que agrupan los graficos. Una categoria nunca mezcla
// unidades: "incumplimiento" es solo el criterio medido en cantidad de casos (la Tarea 100 carga KG
// bajo ese mismo criterio, y sumarlos mezclaria kilos con casos).
export function categoriaDe(criterioClave, unidad) {
  if (unidad === "gs") {
    if (criterioClave === "faltante") return "gs_faltante";
    if (criterioClave === "sobrante") return "gs_sobrante";
    return "gs_otro";
  }
  if (criterioClave === "incumplimiento de procedimientos" && unidad === "cantidad") return "incumplimiento";
  if (unidad === "unidades" && criterioClave.includes("vencid")) return "vencidos";
  if (unidad === "unidades" && MERCADERIA.has(criterioClave)) return "mercaderia";
  return "otro";
}

// De donde sale un monto en Gs: un inventario/conteo de mercaderia o un arqueo de caja/valores.
// Medido el 2026-12-07 sobre produccion: los inventarios suman ~299 M Gs en el año y los arqueos
// ~8 M (37 veces menos, con medianas de 0,5-2 M contra 2-10 mil), asi que en una misma escala las
// barras de los arqueos no se veian. La vista los muestra en secciones separadas, cada una con su
// escala. Se decide por el nombre de la tarea (no por cod): una tarea nueva "Inventario de ..." o
// "Arqueo de ..." se clasifica sola. Lo que no es ni una cosa ni la otra devuelve null y NO va a
// ninguna de las dos secciones (va a "Otras mediciones"): la 82 Aparceros carga Faltante/Sobrante
// en Gs y no es ni inventario ni arqueo (aclarado por el usuario 2026-12-07). Mejor una tarea nueva
// en "Otras mediciones" que sumada en silencio a una seccion que no le corresponde.
// No cambia la categoria (gs_faltante/gs_sobrante): faltante sigue siendo faltante.
const PATRON_INVENTARIO = /\b(inventario|conteo)/i;
const PATRON_ARQUEO = /\b(arqueo|caja|cajero|tesorer|rendici)/i;

export function origenGs(m) {
  const nombre = String(m?.nombre ?? "");
  if (PATRON_INVENTARIO.test(nombre)) return "inventario";
  if (PATRON_ARQUEO.test(nombre)) return "arqueo";
  return null;
}

export const CATEGORIAS = ["gs_faltante", "gs_sobrante", "gs_otro", "incumplimiento", "mercaderia", "vencidos", "otro"];

function mediana(valores) {
  const v = [...valores].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

function claveGrupoMediana(m) {
  return `${m.cod}|${m.criterio_clave}|${m.unidad}`;
}

// Convierte filas de anomaliasDe en mediciones con unidad y categoria. Deja afuera la evidencia
// 0/null (el 0 es el default sin tocar del checklist, ver criteriosSinEvidenciaDe en metrics.js;
// eso ya lo reporta Calidad), lo que no tiene unidad declarada (lo cuenta en `sinUnidad`, para
// decirlo en pantalla) y el puntaje de las evaluaciones.
//
// `referencia` son las filas de donde salen las medianas: el universo completo (todo el año),
// no el recorte en pantalla -- si no, un mismo valor seria atipico en un mes y normal en el año.
export function medicionesDe(anomalias, tabla, { referencia = anomalias } = {}) {
  const convertir = (filas) => {
    const out = [];
    let sinUnidad = 0;
    for (const a of filas) {
      if (typeof a.evidencia !== "number" || !(a.evidencia > 0)) continue;
      const unidad = unidadDe(a, tabla);
      if (!unidad) { sinUnidad += 1; continue; }
      if (UNIDADES_NO_SUMABLES.has(unidad)) continue;
      const criterio_clave = normalizarCriterio(a.criterio);
      out.push({ ...a, criterio_clave, unidad, categoria: categoriaDe(criterio_clave, unidad), valor: a.evidencia });
    }
    return { out, sinUnidad };
  };

  const porGrupo = new Map();
  for (const m of convertir(referencia).out) {
    const k = claveGrupoMediana(m);
    if (!porGrupo.has(k)) porGrupo.set(k, []);
    porGrupo.get(k).push(m.valor);
  }
  const medianas = new Map();
  for (const [k, valores] of porGrupo) {
    if (valores.length >= MINIMO_PARA_MEDIANA) medianas.set(k, mediana(valores));
  }

  const { out, sinUnidad } = convertir(anomalias);
  const validas = [];
  const atipicas = [];
  for (const m of out) {
    const tope = TOPES_ATIPICO[m.unidad];
    const med = UNIDADES_SIN_MEDIANA.has(m.unidad) ? null : medianas.get(claveGrupoMediana(m));
    if (tope != null && m.valor > tope) atipicas.push({ ...m, motivo: "tope" });
    else if (med != null && m.valor > FACTOR_MEDIANA * med) atipicas.push({ ...m, motivo: "mediana", mediana: med });
    else validas.push(m);
  }
  return { validas, atipicas, sinUnidad };
}

export function resumenMagnitud(mediciones) {
  const r = Object.fromEntries(CATEGORIAS.map((c) => [c, { total: 0, eventos: 0 }]));
  for (const m of mediciones) {
    r[m.categoria].total += m.valor;
    r[m.categoria].eventos += 1;
  }
  return r;
}

const ceros = (categorias) => Object.fromEntries(categorias.map((c) => [c, 0]));

// Una fila por grupo con la suma de cada categoria pedida, por separado: faltante y sobrante
// nunca se compensan (las dos son fallas de control). Orden por total desc, desempate por clave
// para que el orden sea estable entre renders.
export function magnitudPorGrupo(mediciones, campo, categorias) {
  const pedidas = new Set(categorias);
  const grupos = new Map();
  for (const m of mediciones) {
    if (!pedidas.has(m.categoria)) continue;
    const clave = m[campo];
    if (!grupos.has(clave)) {
      grupos.set(clave, {
        clave, nombre: m.nombre, criterio: m.criterio, empresa: m.empresa, sucursal: m.sucursal,
        valores: ceros(categorias), total: 0, eventos: 0,
      });
    }
    const g = grupos.get(clave);
    g.valores[m.categoria] += m.valor;
    g.total += m.valor;
    g.eventos += 1;
  }
  return [...grupos.values()].sort((a, b) => b.total - a.total || String(a.clave).localeCompare(String(b.clave)));
}

// Doce meses del año por due_date con fallback a start_date (las S/necesidad no tienen due_date):
// el mismo bucketeo que tendenciaMensual, para que una columna de mes diga lo mismo que la
// ventana "Mes" del resto del panel.
export function serieMensual(mediciones, categorias) {
  const pedidas = new Set(categorias);
  const meses = Array.from({ length: 12 }, (_, i) => ({ mes: i + 1, valores: ceros(categorias), total: 0 }));
  for (const m of mediciones) {
    if (!pedidas.has(m.categoria)) continue;
    const referencia = m.due_date ?? m.start_date;
    if (!referencia) continue;
    const mes = meses[new Date(referencia).getUTCMonth()];
    mes.valores[m.categoria] += m.valor;
    mes.total += m.valor;
  }
  return meses;
}

// Intensidad: cuanto de una categoria por ejecucion, para no premiar al grupo que menos ejecuta
// (la misma injusticia que motivo la tasa de anomalias). El denominador son solo las ejecuciones
// cuyo checklist INCLUYE un criterio de esa categoria, tildado o no -- contra todas las
// ejecuciones, una sucursal con muchas tareas que no miden incumplimiento se veria mejor de lo que es.
// `ejecutadas` llega ya filtrada por isCumplida (como en rankingAnomaliasConTasa).
export function promedioPorEjecucion(mediciones, ejecutadas, campo, categoria, tabla) {
  const mide = (inst) => (inst.criterios || []).some((c) => {
    const unidad = unidadDe(inst, tabla, c.criterio);
    return unidad && categoriaDe(normalizarCriterio(c.criterio), unidad) === categoria;
  });
  const denominadores = new Map();
  for (const inst of ejecutadas) {
    if (!mide(inst)) continue;
    denominadores.set(inst[campo], (denominadores.get(inst[campo]) ?? 0) + 1);
  }
  return magnitudPorGrupo(mediciones, campo, [categoria])
    .map((g) => {
      const ejecuciones = denominadores.get(g.clave) ?? 0;
      return {
        clave: g.clave, nombre: g.nombre, total: g.total, eventos: g.eventos, ejecuciones,
        promedio: ejecuciones === 0 ? null : Math.round((g.total / ejecuciones) * 100) / 100,
      };
    })
    .sort((a, b) => (b.promedio ?? -1) - (a.promedio ?? -1) || b.total - a.total);
}

export function eventosTop(mediciones, categorias, limite = 15) {
  const pedidas = new Set(categorias);
  return mediciones
    .filter((m) => pedidas.has(m.categoria))
    .sort((a, b) => b.valor - a.valor)
    .slice(0, limite);
}

// Una fila por tarea + criterio + unidad, para lo que no se puede sumar entre si: la categoria
// "otro" mezcla unidades (casos de limpieza, legajos, dias, kg) y "gs_otro" son saldos de
// conciliacion y perdidas reales, que no son faltantes. Ordenada por tarea y criterio, como se lee
// el Excel. `sucursales` = cuantas sucursales distintas lo registraron. Con `mayores` > 0 cada fila
// trae tambien sus `mayores` registros mas grandes (el detalle de la vista Magnitud).
export function porCriterio(mediciones, categorias, { mayores = 0 } = {}) {
  const pedidas = new Set(categorias);
  const grupos = new Map();
  for (const m of mediciones) {
    if (!pedidas.has(m.categoria)) continue;
    const k = `${m.cod}|${m.criterio_clave}|${m.unidad}`;
    if (!grupos.has(k)) {
      grupos.set(k, {
        cod: m.cod, nombre: m.nombre, criterio: m.criterio, criterio_clave: m.criterio_clave,
        unidad: m.unidad, categoria: m.categoria, total: 0, eventos: 0, _sucursales: new Set(), _items: [],
      });
    }
    const g = grupos.get(k);
    g.total += m.valor;
    g.eventos += 1;
    g._sucursales.add(m.sucursal_clave ?? m.sucursal);
    if (mayores > 0) g._items.push(m);
  }
  return [...grupos.values()]
    .map(({ _sucursales, _items, ...g }) => ({
      ...g, sucursales: _sucursales.size,
      ...(mayores > 0 ? { mayores: _items.sort((a, b) => b.valor - a.valor).slice(0, mayores) } : {}),
    }))
    .sort((a, b) => Number(a.cod) - Number(b.cod) || a.criterio_clave.localeCompare(b.criterio_clave));
}
