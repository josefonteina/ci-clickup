// panel/js/state.js
// Estado de VISTA del panel (lo que define que ve el usuario) y su serializacion al hash de
// la URL, para que una vista sea compartible por link y sobreviva al reload.
//
// Lo que NO vive aca a proposito: el snapshot en si, y los tres Set de filas expandidas
// (desgloseExpandido, periodosExpandido, bajaFrecuenciaExpandido) -- son estado efimero de
// interaccion que ensuciaria la URL sin aportar a una vista compartida.
//
// La fecha ancla (`fecha`, YYYY-MM-DD) es la UNICA fuente de verdad del periodo: el año y el
// mes se derivan de ella (ver anioMesDe en metrics.js). Antes existian state.anio y state.mes
// por separado, lo que permitia estados internamente inconsistentes.

export const VENTANAS = ["dia", "semana", "quincena", "mes", "trimestre", "anio"];
export const TABS = ["ejecutivo", "resumen", "desglose", "evolucion", "anomalias", "historico", "calidad"];
export const PROBLEMAS_CALIDAD = ["declara_con_sin_criterio", "declara_sin_con_criterio", "sin_resultado", "sin_responsable"];
export const AGRUPACIONES = ["area", "frecuencia", "sucursal", "responsable", "tipo"];
export const MODOS_EVOLUCION = ["empresa", "sucursal", "sector", "tarea"];
// El ranking de la pestaña Ejecutivo tiene dos niveles, no cuatro: responde "a quien llamo hoy",
// y para eso empresa -> sucursal alcanza. Los niveles sector/tarea viven en Evolucion.
export const MODOS_EJECUTIVO = ["empresa", "sucursal"];
export const MODOS_ANOMALIAS = ["agrupadas", "detalle"];
export const MODOS_RANKING_ANOMALIAS = ["cantidad", "tasa"];
const DIRECCIONES = ["asc", "desc"];

export const CAMPOS_VISTA = [
  "empresa", "sucursales", "ventana", "fecha", "tab", "agruparPor",
  "evolucionModo", "evolucionSucursal", "evolucionSector",
  "ejecutivoModo", "ejecutivoEmpresa",
  "filtro", "anomaliasFiltros", "anomaliasModo", "anomaliasRankingModo",
  "desgloseBusqueda", "anomaliasBusqueda", "historicoBusqueda", "evolucionBusqueda",
  "desgloseOrden", "anomaliasOrden", "historicoOrden",
  "calidadBusqueda", "calidadOrden", "calidadFiltroProblema",
];

// Claves cortas para que el hash quede legible al compartirlo por chat o correo.
const CLAVES_SIMPLES = {
  empresa: "empresa", ventana: "v", fecha: "d", tab: "tab",
  agruparPor: "g", evolucionModo: "em", evolucionSucursal: "es", evolucionSector: "ex",
  ejecutivoModo: "jm", ejecutivoEmpresa: "je", anomaliasModo: "am", anomaliasRankingModo: "ar",
  desgloseBusqueda: "q_d", anomaliasBusqueda: "q_a", historicoBusqueda: "q_h", evolucionBusqueda: "q_e",
  calidadBusqueda: "q_c", calidadFiltroProblema: "f_p",
};

const CLAVES_ORDEN = { desgloseOrden: "o_d", anomaliasOrden: "o_a", historicoOrden: "o_h", calidadOrden: "o_c" };

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

export function isoDeFecha(fecha) {
  return `${fecha.getUTCFullYear()}-${String(fecha.getUTCMonth() + 1).padStart(2, "0")}-${String(fecha.getUTCDate()).padStart(2, "0")}`;
}

export function crearEstadoInicial(now = new Date()) {
  return {
    empresa: "todas",
    // Lista vacia = todas las sucursales. Un centinela ["todas"] habria que filtrarlo en cada
    // iteracion sobre la lista.
    sucursales: [],
    ventana: "mes",
    fecha: isoDeFecha(now),
    tab: "ejecutivo",
    agruparPor: "area",
    evolucionModo: "empresa",
    evolucionSucursal: null,
    evolucionSector: null,
    ejecutivoModo: "empresa",
    ejecutivoEmpresa: null,
    filtro: null,
    anomaliasFiltros: [],
    anomaliasModo: "agrupadas",
    // El % es la medida util por default; "cantidad" queda a un click para ver el volumen.
    anomaliasRankingModo: "tasa",
    desgloseBusqueda: "",
    anomaliasBusqueda: "",
    historicoBusqueda: "",
    evolucionBusqueda: "",
    desgloseOrden: null,
    anomaliasOrden: null,
    historicoOrden: null,
    calidadBusqueda: "",
    calidadOrden: null,
    calidadFiltroProblema: null,
  };
}

export function serializarEstado(estado, defaults = crearEstadoInicial()) {
  const p = new URLSearchParams();

  for (const [campo, clave] of Object.entries(CLAVES_SIMPLES)) {
    const valor = estado[campo];
    if (valor == null || valor === "" || valor === defaults[campo]) continue;
    p.set(clave, String(valor));
  }

  // Clave repetida y en SINGULAR, igual que "fa" mas abajo: un nombre de sucursal con coma
  // sobrevive el round-trip, y la retrocompatibilidad sale gratis -- un link ya compartido con
  // "sucursal=CDE" deserializa como ["CDE"] sin codigo especial, porque getAll sobre una clave
  // que aparece una sola vez devuelve un array de un elemento.
  for (const s of estado.sucursales ?? []) p.append("sucursal", s);

  if (estado.filtro) {
    p.set("f_tab", estado.filtro.tab);
    p.set("f_campo", estado.filtro.campo);
    p.set("f_valor", String(estado.filtro.valor));
  }

  // Repetido en vez de unido por coma: un valor de criterio puede contener comas. El separador
  // interno es ":" y al parsear se corta en el PRIMER ":" (el campo es un identificador sin
  // ":"), asi que un valor con ":" tambien sobrevive el round-trip.
  for (const f of estado.anomaliasFiltros ?? []) p.append("fa", `${f.campo}:${f.valor}`);

  for (const [campo, clave] of Object.entries(CLAVES_ORDEN)) {
    const orden = estado[campo];
    if (orden) p.set(clave, `${orden.campo}:${orden.dir}`);
  }

  return p.toString();
}

function unoDe(valor, permitidos, fallback) {
  return permitidos.includes(valor) ? valor : fallback;
}

function partirEnPrimerDosPuntos(texto) {
  if (!texto) return null;
  const i = texto.indexOf(":");
  if (i <= 0 || i === texto.length - 1) return null;
  return [texto.slice(0, i), texto.slice(i + 1)];
}

export function deserializarEstado(hash, defaults = crearEstadoInicial()) {
  const p = new URLSearchParams(String(hash ?? "").replace(/^#/, ""));
  const leer = (clave, fallback) => (p.has(clave) ? p.get(clave) : fallback);

  const estado = { ...defaults };

  estado.empresa = leer("empresa", defaults.empresa);
  // Dedup con Set: un hash escrito a mano con la misma sucursal dos veces no debe duplicarla.
  estado.sucursales = p.has("sucursal")
    ? [...new Set(p.getAll("sucursal").filter(Boolean))]
    : [...(defaults.sucursales ?? [])];
  estado.ventana = unoDe(leer("v", defaults.ventana), VENTANAS, defaults.ventana);
  estado.fecha = RE_FECHA.test(leer("d", "")) ? p.get("d") : defaults.fecha;
  estado.tab = unoDe(leer("tab", defaults.tab), TABS, defaults.tab);
  estado.agruparPor = unoDe(leer("g", defaults.agruparPor), AGRUPACIONES, defaults.agruparPor);
  estado.evolucionModo = unoDe(leer("em", defaults.evolucionModo), MODOS_EVOLUCION, defaults.evolucionModo);
  estado.evolucionSucursal = leer("es", null) || null;
  estado.evolucionSector = leer("ex", null) || null;
  estado.ejecutivoModo = unoDe(leer("jm", defaults.ejecutivoModo), MODOS_EJECUTIVO, defaults.ejecutivoModo);
  estado.ejecutivoEmpresa = leer("je", null) || null;
  estado.anomaliasModo = unoDe(leer("am", defaults.anomaliasModo), MODOS_ANOMALIAS, defaults.anomaliasModo);
  estado.anomaliasRankingModo = unoDe(leer("ar", defaults.anomaliasRankingModo), MODOS_RANKING_ANOMALIAS, defaults.anomaliasRankingModo);
  estado.desgloseBusqueda = leer("q_d", "");
  estado.anomaliasBusqueda = leer("q_a", "");
  estado.historicoBusqueda = leer("q_h", "");
  estado.evolucionBusqueda = leer("q_e", "");
  estado.calidadBusqueda = leer("q_c", "");
  estado.calidadFiltroProblema = PROBLEMAS_CALIDAD.includes(leer("f_p", "")) ? p.get("f_p") : null;

  const fTab = p.get("f_tab");
  const fCampo = p.get("f_campo");
  const fValor = p.get("f_valor");
  estado.filtro = fTab && fCampo && fValor != null
    ? { tab: unoDe(fTab, TABS, "desglose"), campo: fCampo, valor: fValor }
    : null;

  estado.anomaliasFiltros = p.getAll("fa")
    .map(partirEnPrimerDosPuntos)
    .filter(Boolean)
    .map(([campo, valor]) => ({ campo, valor }));

  for (const [campo, clave] of Object.entries(CLAVES_ORDEN)) {
    const par = partirEnPrimerDosPuntos(p.get(clave));
    estado[campo] = par && DIRECCIONES.includes(par[1]) ? { campo: par[0], dir: par[1] } : null;
  }

  return estado;
}
