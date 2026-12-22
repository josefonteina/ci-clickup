// panel/js/app.js
import { renderResumen, renderDesglose, renderAnomalias, renderEvolucion, etiquetaPeriodo, rangoPeriodoTexto, chipsGlobalesHTML } from "./render.js";
import { instanciasACsv, descargarCsv, nombreArchivoReporte } from "./export.js";
import { toggleFiltro, sucursalesDeEmpresa, anioMesDe, desplazarAncla, filtrarPorVentana, anclaAlCambiarVentana } from "./metrics.js";
import { animarNumero, estiloIndicadorTab, debounce, escapeHtml } from "./charts.js";
import { capturar, animarCambio, DURACION_MS } from "./animaciones.js";
import { initChat } from "./chat.js";
import { renderEjecutivo } from "./ejecutivo.js";
import { renderCalidad } from "./calidad.js";
import { renderMapa } from "./mapa.js";
import { dibujarMapa, irAUbicacion } from "./mapaLeaflet.js";
import { crearEstadoInicial, serializarEstado, deserializarEstado, isoDeFecha, TABS } from "./state.js";
import { aplicarTema, leerPreferencia, siguientePreferencia } from "./tema.js";
import { debeRevalidar, textoFrescura, urlSnapshot, INTERVALO_REVALIDACION_MS, INTERVALO_FRESCURA_MS } from "./vivo.js";
import { construirIndicePaleta, buscarEnPaleta, normalizar } from "./atajos.js";
import { guardarVista, borrarVista, leerVistas, escribirVistas } from "./vistas.js";

const prefiereReducirMovimiento = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const ETIQUETA_TEMA = { sistema: "Tema: sistema", claro: "Tema: claro", oscuro: "Tema: oscuro" };

// El tema se aplica al cargar el modulo, no al iniciar el dashboard: la pantalla de login
// tambien tiene que respetar la eleccion guardada.
let preferenciaTema = leerPreferencia(window.localStorage);
const mqTemaOscuro = window.matchMedia("(prefers-color-scheme: dark)");

// Vistas guardadas: viven solo en la paleta Ctrl+K (ver vistas.js), nunca en un control del
// encabezado.
let vistasGuardadas = leerVistas(window.localStorage);

function pintarTema() {
  aplicarTema(preferenciaTema, {
    raiz: document.documentElement, mediaQuery: mqTemaOscuro, almacenamiento: window.localStorage,
  });
  // El boton no tiene texto visible (ver comentario en index.html): la preferencia actual se
  // comunica por aria-label/title, y data-tema-activa decide cual de los tres iconos se ve.
  const boton = document.getElementById("btn-tema");
  if (boton) {
    boton.dataset.temaActiva = preferenciaTema;
    boton.title = ETIQUETA_TEMA[preferenciaTema];
    boton.setAttribute("aria-label", `${ETIQUETA_TEMA[preferenciaTema]}. Cambiar tema`);
  }
}

pintarTema();

function wireTema() {
  document.getElementById("btn-tema").addEventListener("click", () => {
    preferenciaTema = siguientePreferencia(preferenciaTema);
    pintarTema();
  });
}

function wireScrollShadow() {
  const header = document.getElementById("app-header");
  window.addEventListener("scroll", () => {
    header.classList.toggle("con-sombra", window.scrollY > 0);
  }, { passive: true });
}

function wireAlturaHeader() {
  const header = document.getElementById("app-header");
  const actualizar = () => {
    document.documentElement.style.setProperty("--header-height", `${header.offsetHeight}px`);
  };
  new ResizeObserver(actualizar).observe(header);
  actualizar();
}

// En escritorio los filtros van siempre abiertos; en celular arrancan plegados detras de un
// resumen de una linea (pintarResumenFiltros). Al pasar de ancho a angosto se vuelven a plegar:
// antes quedaban abiertos y ocupaban toda la primera pantalla del telefono.
function wireFiltrosMobile() {
  const detalle = document.getElementById("filtros-mobile");
  const mq = window.matchMedia("(min-width: 641px)");
  const sincronizar = () => { detalle.open = mq.matches; };
  mq.addEventListener("change", sincronizar);
  sincronizar();
}

// Lo que dice el boton plegado de filtros en celular: que se esta viendo, sin abrirlo.
function pintarResumenFiltros() {
  const destino = document.getElementById("filtros-resumen");
  if (!destino) return;
  const n = state.sucursales.length;
  const partes = [
    state.empresa === "todas" ? "Todas las empresas" : state.empresa,
    ...(n === 0 ? [] : [n === 1 ? state.sucursales[0] : `${n} sucursales`]),
    etiquetaPeriodo(state.ventana, state.fecha),
  ];
  destino.textContent = partes.join(" · ");
  // El asistente responde sobre esta misma vista: que se vea cuál es.
  document.getElementById("chat-contexto").textContent = destino.textContent;
}

function posicionarIndicadorTab() {
  const activo = document.querySelector("#tabs button.tab-active");
  const indicador = document.getElementById("tabs-indicador");
  if (!activo || !indicador) return;
  indicador.style.cssText = estiloIndicadorTab({ left: activo.offsetLeft, width: activo.offsetWidth });
  // En celular la fila de pestañas se desplaza de costado: si la activa quedo fuera de la vista
  // (ej. se eligio Calidad desde la paleta), se la trae. Solo horizontal, nunca mueve la pagina.
  const lista = activo.parentElement;
  const izq = activo.offsetLeft, der = izq + activo.offsetWidth;
  if (izq < lista.scrollLeft || der > lista.scrollLeft + lista.clientWidth) {
    lista.scrollLeft = izq - 16;
  }
}

// El estado de vista (lo que define que ve el usuario, y lo que viaja en el hash de la URL)
// viene de state.js. Aca se le suma lo efimero: el snapshot y los Set de filas expandidas,
// que no se serializan a proposito.
//
// Nota sobre evolucionSucursal/evolucionSector (definidos en state.js): son distintos del
// filtro global state.sucursales a proposito -- el nivel "sucursal" de Evolucion compara TODAS
// las sucursales de la empresa entre si (no aplica ningun filtro de sucursal, ver
// renderEvolucion), asi que la sucursal/sector elegidos al perforar hacia abajo viven solo
// ahi, sin pisar el filtro global ni afectar las demas pestañas.
const state = {
  ...crearEstadoInicial(),
  snapshot: null,
  desgloseExpandido: new Set(),
  periodosExpandido: new Set(),
  bajaFrecuenciaExpandido: new Set(),
  // Series apagadas desde la leyenda del gráfico "Cantidad de tareas por mes" de Evolución.
  // Van atadas al contexto (nivel + drill + año) en que se apagaron: al perforar, volver o
  // cambiar de empresa por cualquiera de los varios caminos que lo hacen (filtro, chip, Esc,
  // Ctrl+K, drill), el contexto cambia y el set deja de aplicar solo, sin tener que limpiarlo
  // en cada uno de esos handlers.
  evolucionOcultas: { contexto: "", claves: new Set() },
  ultimoPorcentajeDonut: 0,
};

function contextoEvolucion(anio) {
  return JSON.stringify([state.evolucionModo, state.empresa, state.evolucionSucursal, state.evolucionSector, anio]);
}

const DEFAULTS_VISTA = crearEstadoInicial();

// replaceState para cambios de filtro (no ensucia el historial con cada tecla) y pushState solo
// al cambiar de pestaña, para que el boton "atras" del navegador navegue entre pestañas.
function sincronizarUrl({ nuevaEntrada = false } = {}) {
  const hash = serializarEstado(state, DEFAULTS_VISTA);
  const url = `${window.location.pathname}${hash ? `#${hash}` : ""}`;
  if (nuevaEntrada) history.pushState(null, "", url);
  else history.replaceState(null, "", url);
}

function hidratarDesdeUrl() {
  Object.assign(state, deserializarEstado(window.location.hash, DEFAULTS_VISTA));
  validarContraSnapshot();
}

// La URL puede traer una empresa o sucursal que no existe en este snapshot: un link viejo, una
// sucursal renombrada en ClickUp (ver el caso MATRIZ -> BOX MATRIZ en CLAUDE.md), o un hash
// escrito a mano. Sin esto el <select> queda en valor vacio y el panel muestra cero filas sin
// explicar por que.
function validarContraSnapshot() {
  if (!state.snapshot) return;
  const empresas = new Set(state.snapshot.instances.map((i) => i.empresa));
  if (state.empresa !== "todas" && !empresas.has(state.empresa)) {
    state.empresa = "todas";
    state.sucursales = [];
  }
  // Se FILTRAN las que no existen en vez de vaciar la seleccion entera: un link con 3
  // sucursales donde una fue renombrada en ClickUp conserva las 2 validas.
  const validas = new Set(sucursalesDeEmpresa(state.snapshot.instances, state.empresa));
  state.sucursales = state.sucursales.filter((s) => validas.has(s));
}

// Empuja el estado a los controles del header. Necesaria desde que el estado puede venir de la
// URL: antes el estado inicial siempre coincidia con el HTML servido.
function sincronizarControles() {
  document.getElementById("filtro-empresa").value = state.empresa;
  sincronizarFiltroSucursal();
  document.querySelectorAll("#toggle-ventana .toggle-btn").forEach((b) => {
    b.classList.toggle("toggle-activo", b.dataset.ventana === state.ventana);
  });
  sincronizarControlAncla();
}

// Empuja state.sucursales al dropdown: la etiqueta del boton y el estado de cada checkbox.
//
// Ajusta los checkboxes EN EL LUGAR, sin reconstruir la lista (eso es poblarSucursales, que
// solo hace falta cuando cambia el conjunto de sucursales disponibles): reconstruirla en cada
// tilde destruiria el foco del checkbox recien tildado.
//
// Y tiene que tocar los checkboxes, no solo la etiqueta: state.sucursales tambien lo cambian
// caminos que no pasan por el dropdown (quitar un chip, Esc, la paleta Ctrl+K, el drill de
// Evolucion). Sincronizando solo la etiqueta, esos caminos dejaban los checkboxes tildados
// como antes y al reabrir el dropdown mostraba una seleccion que ya no era la real.
function sincronizarFiltroSucursal() {
  const n = state.sucursales.length;
  document.getElementById("filtro-sucursal-etiqueta").textContent =
    n === 0 ? "Todas las sucursales" : n === 1 ? state.sucursales[0] : `${n} sucursales`;

  // "Todas" es exclusiva: va tildada exactamente cuando no hay ninguna sucursal elegida.
  for (const check of document.querySelectorAll('#filtro-sucursal-panel input[type="checkbox"]')) {
    if (check.dataset.todas !== undefined) check.checked = n === 0;
    else check.checked = state.sucursales.includes(check.value);
  }
}

// Que control de ancla corresponde a cada ventana. Trimestre reusa el input de mes: el mes
// elegido determina el trimestre, sin sumar un widget nuevo que el usuario tenga que aprender.
const CONTROL_ANCLA = {
  dia: "filtro-fecha", semana: "filtro-fecha", quincena: "filtro-fecha",
  mes: "filtro-mes", trimestre: "filtro-mes", anio: "filtro-anio",
};

function sincronizarControlAncla() {
  const { anio, mes } = anioMesDe(state.fecha);
  const activo = CONTROL_ANCLA[state.ventana];
  for (const id of ["filtro-fecha", "filtro-mes", "filtro-anio"]) {
    document.getElementById(id).hidden = id !== activo;
  }
  document.getElementById("filtro-fecha").value = state.fecha;
  document.getElementById("filtro-mes").value = `${anio}-${String(mes).padStart(2, "0")}`;
  document.getElementById("filtro-anio").value = String(anio);
  // El control de ancla muestra una fecha suelta ("21/08/2026") o un mes, que no dicen que periodo
  // se esta mirando ni que dias abarca. La etiqueta agrega las dos cosas. En la ventana de un dia
  // se omite: ahi el control ya ES el periodo exacto y no hay rango que agregar.
  const etiqueta = document.getElementById("periodo-etiqueta");
  const rango = rangoPeriodoTexto(state.ventana, state.fecha);
  etiqueta.textContent = rango ? `${etiquetaPeriodo(state.ventana, state.fecha)} · ${rango}` : "";
  etiqueta.hidden = rango === "";
  pintarTituloPeriodo();
}

// En escritorio el período va junto al nombre de la sección (la etiqueta de la fila de filtros se
// oculta). Evolución es siempre el año entero, así que ahí dice el año y no la ventana elegida.
function pintarTituloPeriodo() {
  const { anio } = anioMesDe(state.fecha);
  const rango = rangoPeriodoTexto(state.ventana, state.fecha);
  document.getElementById("titulo-periodo").textContent = state.tab === "evolucion"
    ? `Año ${anio}`
    : `${etiquetaPeriodo(state.ventana, state.fecha)}${rango ? ` · ${rango}` : ""}`;
}

async function login(password) {
  const res = await fetch("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const { error } = await res.json();
    throw new Error(error || "No se pudo iniciar sesión");
  }
}

// Con desde (el generated_at que ya esta en memoria) devuelve null si no hubo publicacion nueva.
async function cargarSnapshot(desde) {
  const res = await fetch(urlSnapshot(desde));
  if (!res.ok) {
    const { error } = await res.json();
    throw new Error(error || "No se pudo cargar el panel, reintentar");
  }
  const cuerpo = await res.json();
  return cuerpo.sin_cambios ? null : cuerpo;
}

function poblarFiltros(instances) {
  const empresaSelect = document.getElementById("filtro-empresa");
  const empresas = [...new Set(instances.map((i) => i.empresa))].sort();
  for (const e of empresas) {
    const opt = document.createElement("option");
    opt.value = e;
    opt.textContent = e;
    empresaSelect.appendChild(opt);
  }
  poblarSucursales(instances, "todas");
}

// Reconstruye la LISTA de sucursales disponibles del dropdown. Solo hace falta cuando cambia
// ese conjunto (al cargar el snapshot o al cambiar de empresa), no en cada tilde. Que quede
// tildado lo decide sincronizarFiltroSucursal, para que un solo lugar sepa leer
// state.sucursales.
function poblarSucursales(instances, empresa) {
  // "Todas" va primera, es exclusiva y NO la filtra el buscador: volver a "sin filtro" tiene
  // que ser siempre un click, sin importar que haya escrito el usuario.
  const filas = [
    `<label class="multiselect-opcion"><input type="checkbox" data-todas /> Todas las sucursales</label>`,
    `<hr class="multiselect-separador" />`,
  ];
  for (const s of sucursalesDeEmpresa(instances, empresa)) {
    // escapeHtml en el value y en data-nombre: el navegador los devuelve decodificados por
    // .value / .dataset, asi que siguen comparandose contra el nombre crudo de state.sucursales.
    const seguro = escapeHtml(s);
    filas.push(
      `<label class="multiselect-opcion" data-nombre="${seguro}"><input type="checkbox" value="${seguro}" /> ${seguro}</label>`
    );
  }
  document.getElementById("filtro-sucursal-lista").innerHTML = filas.join("");
  sincronizarFiltroSucursal();
}

let ultimaCargaMs = null;

function pintarFrescura() {
  const { texto, estado } = textoFrescura(state.snapshot?.generated_at, new Date());
  document.getElementById("ultima-actualizacion").innerHTML =
    `<span class="punto-estado punto-${estado}"></span> ${texto}`;
}

let timeoutToast = null;
let timeoutToastOculto = null;
function mostrarToast(mensaje) {
  const el = document.getElementById("toast");
  el.textContent = mensaje;
  el.hidden = false;
  el.classList.add("toast--visible");
  if (timeoutToast) clearTimeout(timeoutToast);
  if (timeoutToastOculto) clearTimeout(timeoutToastOculto);
  timeoutToast = setTimeout(() => {
    el.classList.remove("toast--visible");
    // Se oculta despues de la transicion de salida, para que no desaparezca de golpe.
    timeoutToastOculto = setTimeout(() => { el.hidden = true; }, 250);
  }, 4000);
}

// Revalida el snapshot publicado. Si falla, CONSERVA el snapshot en memoria y no muestra nada
// bloqueante: un panel con datos de hace 20 minutos es mejor que un panel vacio. El unico
// sintoma visible de un fallo es el indicador de frescura, que sigue envejeciendo.
async function revalidarSnapshot({ forzar = false } = {}) {
  if (!forzar && !debeRevalidar({ ultimaCargaMs, ahoraMs: Date.now() })) return;
  try {
    const nuevo = await cargarSnapshot(state.snapshot?.generated_at);
    ultimaCargaMs = Date.now();
    if (!nuevo || nuevo.generated_at === state.snapshot?.generated_at) {
      pintarFrescura();
      return;
    }
    state.snapshot = nuevo;
    poblarSucursales(state.snapshot.instances, state.empresa);
    // El snapshot nuevo puede no tener la sucursal filtrada (renombrada en ClickUp, o una
    // empresa que dejo de tener datos): sin esto el panel quedaria filtrando por un valor
    // inexistente y mostrando cero filas.
    validarContraSnapshot();
    sincronizarControles();
    rerender();
    pintarFrescura();
    mostrarToast("Datos actualizados");
  } catch {
    pintarFrescura();
  }
}

function wireAutoRefresh() {
  setInterval(() => {
    if (document.visibilityState === "visible") revalidarSnapshot();
  }, INTERVALO_REVALIDACION_MS);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") revalidarSnapshot();
  });

  // El "hace N min" se recalcula solo: antes se calculaba una unica vez al cargar, asi que un
  // panel abierto hace cuatro horas seguia diciendo "hace 2 min".
  setInterval(pintarFrescura, INTERVALO_FRESCURA_MS);
}

const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Descripcion legible del alcance de la descarga: va en el nombre del archivo para que dos
// exportaciones del mismo dia con filtros distintos no se pisen ni se confundan entre si.
function alcanceActual() {
  const partes = [];
  if (state.empresa !== "todas") partes.push(state.empresa);
  // 4+ sucursales darian un nombre de archivo kilometrico; el detalle exacto ya va adentro del
  // CSV, en la columna Sucursal de cada fila.
  if (state.sucursales.length > 3) partes.push(`${state.sucursales.length} sucursales`);
  else if (state.sucursales.length) partes.push(state.sucursales.join(" + "));
  partes.push(etiquetaPeriodo(state.ventana, state.fecha));
  return partes.join(" ");
}

async function descargarReporteCsv({ idBoton, instancias, alcance }) {
  const boton = document.getElementById(idBoton);
  const textoEl = boton.querySelector(".btn-descarga-texto");
  const textoOriginal = textoEl.textContent;
  const inicio = performance.now();

  boton.disabled = true;
  boton.setAttribute("aria-busy", "true");
  boton.classList.add("btn-descarga--cargando");
  textoEl.textContent = "Generando…";
  await esperar(0); // cede el hilo para pintar el estado de carga antes de generar el CSV (bloqueante)

  try {
    descargarCsv(nombreArchivoReporte(new Date(), { alcance }), instanciasACsv(instancias));
  } finally {
    await esperar(Math.max(0, 450 - (performance.now() - inicio))); // duracion minima para que el spinner sea perceptible aunque la generacion sea instantanea
    boton.classList.remove("btn-descarga--cargando");
    boton.classList.add("btn-descarga--listo");
    boton.removeAttribute("aria-busy");
    textoEl.textContent = "Listo";
    await esperar(1200);
    boton.classList.remove("btn-descarga--listo");
    textoEl.textContent = textoOriginal;
    boton.disabled = false;
  }
}

function instanciasFiltradas() {
  // El Set se arma una vez, no por fila. Set vacio = sin filtro de sucursal.
  const sucursales = new Set(state.sucursales);
  return state.snapshot.instances.filter((i) => {
    if (state.empresa !== "todas" && i.empresa !== state.empresa) return false;
    if (sucursales.size && !sucursales.has(i.sucursal)) return false;
    return true;
  });
}

// Solo se renderiza la pestaña visible. Antes se renderizaban las seis en cada cambio de
// estado -- incluidas las ocultas -- lo que disparaba seis renders completos con cada tecla en
// cualquier buscador del panel.
//
// Si se agrega una pestaña nueva hay que sumarla a TABS (state.js) Y a renderizarTab: si falta
// en TABS nunca se marca sucia, y si falta aca queda en blanco. En ninguno de los dos casos hay
// error en consola.
const pestanasSucias = new Set(TABS);

function marcarTodoSucio() {
  for (const t of TABS) pestanasSucias.add(t);
}

function renderizarTab(tab) {
  const { anio, mes } = anioMesDe(state.fecha);
  const filtradas = instanciasFiltradas();
  const opcionesVentana = { ventana: state.ventana, anio, mes, fecha: state.fecha };

  // Solo entre dos renders de la pestaña que se está viendo. Al entrar a otra no hay "antes" que
  // mostrar, y sus barras crecen desde cero por CSS.
  const panel = document.getElementById(`tab-${tab}`);
  const previo = panel.offsetParent !== null && !prefiereReducirMovimiento() ? capturar(panel) : null;

  if (tab === "ejecutivo") {
    renderEjecutivo(document.getElementById("tab-ejecutivo"), filtradas, {
      ...opcionesVentana,
      todasLasInstancias: state.snapshot.instances,
      tabla: state.snapshot.unidades_evidencia ?? null,
      ejecutivoModo: state.ejecutivoModo,
      ejecutivoEmpresa: state.ejecutivoEmpresa,
    });
  } else if (tab === "resumen") {
    renderResumen(document.getElementById("tab-resumen"), filtradas, {
      ...opcionesVentana,
      bajaFrecuenciaExpandido: state.bajaFrecuenciaExpandido,
    });
  } else if (tab === "desglose") {
    renderDesglose(document.getElementById("tab-desglose"), filtradas, {
      ...opcionesVentana,
      agruparPor: state.agruparPor, filtro: state.filtro,
      orden: state.desgloseOrden, busqueda: state.desgloseBusqueda,
      desgloseExpandido: state.desgloseExpandido,
      periodosExpandido: state.periodosExpandido,
    });
  } else if (tab === "evolucion") {
    // Recibe el dataset COMPLETO, no `filtradas`, a proposito: el modo "Por Empresa" tiene que
    // mostrar siempre todas las empresas sin importar los filtros globales, y el modo "Por
    // Sucursal" filtra internamente solo por empresa (no por sucursal) -- pasar `filtradas` aca
    // romperia los dos modos en silencio (ver renderEvolucion en render.js).
    renderEvolucion(document.getElementById("tab-evolucion"), state.snapshot.instances, {
      empresa: state.empresa, sucursal: state.evolucionSucursal, sector: state.evolucionSector,
      anio, modo: state.evolucionModo, busqueda: state.evolucionBusqueda,
      seriesOcultas: state.evolucionOcultas.contexto === contextoEvolucion(anio) ? state.evolucionOcultas.claves : new Set(),
    });
  } else if (tab === "anomalias") {
    renderAnomalias(document.getElementById("tab-anomalias"), filtradas, {
      ...opcionesVentana,
      filtros: state.anomaliasFiltros, orden: state.anomaliasOrden, busqueda: state.anomaliasBusqueda,
      modo: state.anomaliasModo, rankingModo: state.anomaliasRankingModo,
      tabla: state.snapshot.unidades_evidencia ?? null,
      referencia: state.snapshot.instances,
    });
  } else if (tab === "mapa") {
    const puntos = renderMapa(document.getElementById("tab-mapa"), filtradas, {
      ...opcionesVentana,
      coords: state.snapshot.sucursales_coords ?? [],
      auditor: state.mapaAuditor,
      empresas: [...new Set(state.snapshot.instances.map((i) => i.empresa))].sort(),
      empresa: state.empresa,
    });
    dibujarMapa(puntos);
  } else if (tab === "calidad") {
    renderCalidad(document.getElementById("tab-calidad"), filtradas, {
      ...opcionesVentana,
      orden: state.calidadOrden,
      busqueda: state.calidadBusqueda,
      filtroProblema: state.calidadFiltroProblema,
      tabla: state.snapshot.unidades_evidencia ?? null,
      referencia: state.snapshot.instances,
    });
  }

  if (previo) animarCambio(panel, previo);

  // El % principal (la dona del Resumen, la cifra del Ejecutivo) cuenta desde el valor anterior,
  // que sale del estado y no del DOM: con render lazy el nodo de la pestaña anterior puede no existir.
  const cifra = panel.querySelector(".donut-texto, .hero-numero");
  if (cifra && cifra.textContent !== "—") {
    const signo = cifra.textContent.endsWith("%") ? "%" : "";
    const valorNuevo = Number(cifra.textContent.replace("%", ""));
    animarNumero({
      elemento: cifra, desde: state.ultimoPorcentajeDonut, hasta: valorNuevo, duracionMs: DURACION_MS,
      formatear: (n) => `${Math.round(n)}${signo}`,
      reducirMovimiento: prefiereReducirMovimiento(),
    });
    state.ultimoPorcentajeDonut = valorNuevo;
  }

  pestanasSucias.delete(tab);
}

// Los chips de filtro global y el encabezado de impresion: lo unico del encabezado que se
// deriva del estado sin ser un control editable.
//
// Vive aparte de rerender() porque tambien hay que pintarlo en los dos caminos que hidratan el
// estado desde la URL (la carga inicial y el boton atras del navegador): esos llaman
// activarTab, no rerender. Mientras esto estuvo dentro de rerender, recargar una vista con
// filtros mostraba los datos ya filtrados pero sin ningun chip que dijera por que -- pasaba
// igual con el filtro de empresa, desde antes de que el de sucursal fuera multiple.
function pintarFiltrosGlobales() {
  // Acá y no en rerender(): la carga inicial pinta los filtros sin pasar por rerender.
  pintarResumenFiltros();
  document.getElementById("chips-globales").innerHTML = chipsGlobalesHTML({
    empresa: state.empresa, sucursales: state.sucursales,
  });
  // Solo visible al imprimir (ver @media print): sin esto la hoja impresa no dice de que
  // empresa ni de que periodo son los numeros, y una copia sin contexto no sirve como
  // respaldo de auditoria. Las sucursales se listan SIN tope por la misma razon: la hoja
  // tiene que decir exactamente que se filtro.
  document.getElementById("print-encabezado").textContent =
    `PANEL DE CONTROL — ${state.empresa === "todas" ? "Todas las empresas" : state.empresa}`
    + ` · ${state.sucursales.length ? state.sucursales.join(", ") : "Todas las sucursales"}`
    + ` · ${etiquetaPeriodo(state.ventana, state.fecha)}`;
}

function rerender() {
  marcarTodoSucio();
  renderizarTab(state.tab);
  pintarFiltrosGlobales();
  sincronizarUrl();
  posicionarIndicadorTab();
}

function activarTab(tab, { nuevaEntrada = true } = {}) {
  state.tab = tab;
  if (pestanasSucias.has(tab)) renderizarTab(tab);
  document.querySelectorAll("#tabs button").forEach((b) => {
    const activa = b.dataset.tab === tab;
    b.classList.toggle("tab-active", activa);
    if (activa) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    if (activa) document.getElementById("titulo-seccion").textContent = b.textContent.trim();
  });
  pintarTituloPeriodo();
  posicionarIndicadorTab();
  document.querySelectorAll(".tab-panel").forEach((p) => {
    const esNuevo = p.id === `tab-${tab}`;
    p.hidden = !esNuevo;
    if (esNuevo && !prefiereReducirMovimiento()) {
      p.classList.remove("tab-entrando");
      void p.offsetWidth; // fuerza reflow para reiniciar la animacion si se repite el mismo tab
      p.classList.add("tab-entrando");
    }
  });
  sincronizarUrl({ nuevaEntrada });
}

const ETIQUETA_TIPO = {
  pestana: "Pestaña", empresa: "Empresa", sucursal: "Sucursal", tarea: "Tarea",
  vista: "Vista", accion: "Acción",
};

const paleta = { abierta: false, indice: [], resultados: [], seleccionado: 0 };

function pintarPaleta() {
  document.getElementById("paleta-resultados").innerHTML = paleta.resultados.length === 0
    ? `<li class="paleta-vacio">Sin resultados</li>`
    : paleta.resultados.map((r, idx) => `
        <li class="paleta-item${idx === paleta.seleccionado ? " paleta-item-activo" : ""}"
            role="option" aria-selected="${idx === paleta.seleccionado}" data-paleta-idx="${idx}">
          <span class="paleta-tipo">${ETIQUETA_TIPO[r.tipo]}</span>
          <span class="paleta-etiqueta">${escapeHtml(r.etiqueta)}</span>
          ${r.tipo === "vista" ? `<button type="button" class="paleta-borrar" data-borrar-vista="${escapeHtml(r.etiqueta)}" title="Borrar vista" aria-label="Borrar vista ${escapeHtml(r.etiqueta)}">×</button>` : ""}
        </li>`).join("");
}

function abrirPaleta() {
  paleta.abierta = true;
  paleta.indice = construirIndicePaleta(state.snapshot.instances, vistasGuardadas);
  paleta.resultados = buscarEnPaleta(paleta.indice, "");
  paleta.seleccionado = 0;
  document.getElementById("paleta-overlay").hidden = false;
  const input = document.getElementById("paleta-input");
  input.value = "";
  pintarPaleta();
  input.focus();
}

function cerrarPaleta() {
  paleta.abierta = false;
  document.getElementById("paleta-overlay").hidden = true;
}

function ejecutarPaleta(item) {
  if (!item) return;
  if (item.tipo === "accion" && item.valor === "guardar-vista") {
    cerrarPaleta();
    const nombre = window.prompt("Nombre para esta vista:");
    if (nombre === null) return;
    vistasGuardadas = guardarVista(vistasGuardadas, { nombre, hash: serializarEstado(state) });
    if (!escribirVistas(window.localStorage, vistasGuardadas)) {
      mostrarToast("No se pudo guardar la vista en este navegador.");
      return;
    }
    mostrarToast(`Vista guardada: ${String(nombre).trim()}`);
    return;
  }
  if (item.tipo === "vista") {
    cerrarPaleta();
    Object.assign(state, deserializarEstado(item.valor, crearEstadoInicial()));
    validarContraSnapshot();
    sincronizarControles();
    marcarTodoSucio();
    activarTab(state.tab);
    return;
  }
  if (item.tipo === "pestana") {
    cerrarPaleta();
    activarTab(item.valor);
    return;
  }
  if (item.tipo === "empresa") {
    state.empresa = item.valor;
    state.sucursales = [];
    state.evolucionSucursal = null;
    state.evolucionSector = null;
    poblarSucursales(state.snapshot.instances, state.empresa);
  } else if (item.tipo === "sucursal") {
    // La sucursal del indice viene con su empresa (el mismo nombre lo comparten varias), asi
    // que se aplican las dos juntas o el filtro no tendria sentido.
    state.empresa = item.extra;
    poblarSucursales(state.snapshot.instances, state.empresa);
    // Reemplaza, no acumula: elegir una sucursal en la paleta es un salto a esa sucursal.
    state.sucursales = [item.valor];
  } else if (item.tipo === "tarea") {
    state.filtro = { tab: "desglose", campo: "cod", valor: String(item.valor) };
    cerrarPaleta();
    sincronizarControles();
    marcarTodoSucio();
    activarTab("desglose");
    return;
  }
  cerrarPaleta();
  sincronizarControles();
  rerender();
}

function wirePaleta() {
  const overlay = document.getElementById("paleta-overlay");
  const input = document.getElementById("paleta-input");

  input.addEventListener("input", () => {
    paleta.resultados = buscarEnPaleta(paleta.indice, input.value);
    paleta.seleccionado = 0;
    pintarPaleta();
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      paleta.seleccionado = Math.min(paleta.seleccionado + 1, paleta.resultados.length - 1);
      pintarPaleta();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      paleta.seleccionado = Math.max(paleta.seleccionado - 1, 0);
      pintarPaleta();
    } else if (e.key === "Enter") {
      e.preventDefault();
      ejecutarPaleta(paleta.resultados[paleta.seleccionado]);
    }
  });

  overlay.addEventListener("click", (e) => {
    const borrar = e.target.closest("[data-borrar-vista]");
    if (borrar) {
      // El boton vive DENTRO de la fila clickeable: sin esto, borrar tambien navegaria a la
      // vista que se acaba de borrar.
      e.stopPropagation();
      const sinLaVista = borrarVista(vistasGuardadas, borrar.dataset.borrarVista);
      if (!escribirVistas(window.localStorage, sinLaVista)) {
        // Sin esto la vista desaparece de la paleta pero sigue en localStorage, asi que
        // reaparece sola en la proxima recarga.
        mostrarToast("No se pudo borrar la vista en este navegador.");
        return;
      }
      vistasGuardadas = sinLaVista;
      paleta.indice = construirIndicePaleta(state.snapshot.instances, vistasGuardadas);
      paleta.resultados = buscarEnPaleta(paleta.indice, input.value);
      paleta.seleccionado = Math.min(paleta.seleccionado, Math.max(paleta.resultados.length - 1, 0));
      pintarPaleta();
      return;
    }
    const item = e.target.closest("[data-paleta-idx]");
    if (item) return ejecutarPaleta(paleta.resultados[Number(item.dataset.paletaIdx)]);
    // Un click en el fondo del overlay (fuera del dialogo) cierra.
    if (e.target === overlay) cerrarPaleta();
  });
}

// Atajos globales. Se ignoran mientras el foco esta en un campo de texto (salvo Escape y
// Ctrl+K), para no robarle teclas a los buscadores del panel ni al chat de IA.
function enCampoDeTexto(destino) {
  if (!destino || typeof destino.matches !== "function") return false;
  return destino.matches("input, textarea, select") || destino.isContentEditable === true;
}

// "Filtro activo" es todo lo que el panel muestra como chip removible: los globales del
// encabezado (empresa/sucursal, elegidos en los dropdowns) y el drill-down de la pestaña (la
// barra clickeada en Desglose o Anomalías). Antes Esc solo limpiaba el drill-down, asi que con
// una empresa elegida en el dropdown no hacia nada -- justo el caso mas comun.
function hayFiltrosActivos() {
  return state.filtro !== null
    || state.anomaliasFiltros.length > 0
    || state.empresa !== "todas"
    || state.sucursales.length > 0;
}

// El periodo y la ventana NO se limpian a proposito: son el recorte de tiempo de la vista, no un
// filtro, y no tienen chip removible. Volver a "hoy" con Esc seria una sorpresa, no un atajo.
function limpiarFiltros() {
  state.filtro = null;
  state.anomaliasFiltros = [];
  if (state.empresa !== "todas") {
    state.empresa = "todas";
    // la sucursal/sector perforados en Evolucion pertenecian a la empresa anterior
    state.evolucionSucursal = null;
    state.evolucionSector = null;
    poblarSucursales(state.snapshot.instances, "todas");
  }
  state.sucursales = [];
  sincronizarControles();
  rerender();
}

function wireAtajosGlobales() {
  const ayuda = document.getElementById("ayuda-overlay");

  document.addEventListener("keydown", (e) => {
    // Ctrl/Cmd+K funciona incluso desde un input: es la forma de salir de cualquier contexto.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (paleta.abierta) cerrarPaleta();
      else abrirPaleta();
      return;
    }

    if (e.key === "Escape") {
      if (paleta.abierta) return cerrarPaleta();
      if (!ayuda.hidden) { ayuda.hidden = true; return; }
      if (hayFiltrosActivos()) limpiarFiltros();
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey || enCampoDeTexto(e.target)) return;

    if (e.key === "?") {
      e.preventDefault();
      ayuda.hidden = false;
      return;
    }

    const numero = Number(e.key);
    if (Number.isInteger(numero) && numero >= 1 && numero <= TABS.length) {
      e.preventDefault();
      activarTab(TABS[numero - 1]);
      return;
    }

    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      state.fecha = desplazarAncla(state.fecha, state.ventana, e.key === "ArrowRight" ? 1 : -1);
      sincronizarControlAncla();
      rerender();
      return;
    }

    if (e.key === "/") {
      const buscador = document.querySelector(`#tab-${state.tab} input[type="search"]`);
      if (buscador) {
        e.preventDefault();
        buscador.focus();
        buscador.select();
      }
    }
  });

  ayuda.addEventListener("click", (e) => { if (e.target === ayuda) ayuda.hidden = true; });

  // El diálogo nacio accesible solo por la tecla "?"; el boton del encabezado se agrego despues
  // y hay que cablearlo aca. Alterna en vez de solo abrir: el mismo boton es lo primero que se
  // busca para cerrarlo.
  document.getElementById("btn-ayuda").addEventListener("click", () => {
    ayuda.hidden = !ayuda.hidden;
  });
}

function wireFiltroSucursal() {
  const contenedor = document.getElementById("filtro-sucursal");
  const boton = document.getElementById("filtro-sucursal-btn");
  const panel = document.getElementById("filtro-sucursal-panel");
  const buscar = document.getElementById("filtro-sucursal-buscar");

  const cerrar = () => {
    panel.hidden = true;
    boton.setAttribute("aria-expanded", "false");
  };

  boton.addEventListener("click", () => {
    const estabaAbierto = !panel.hidden;
    panel.hidden = estabaAbierto;
    boton.setAttribute("aria-expanded", String(!estabaAbierto));
    if (!estabaAbierto) buscar.focus();
  });

  // En el document y no en el panel: asi cierra sin depender de que el click caiga en algun
  // elemento conocido.
  document.addEventListener("click", (e) => {
    if (!panel.hidden && !contenedor.contains(e.target)) cerrar();
  });

  contenedor.addEventListener("keydown", (e) => {
    // Esc con el dropdown abierto lo cierra y NO llega al handler global, que limpiaria TODOS
    // los filtros del panel (ver limpiarFiltros en wireAtajosGlobales).
    if (e.key === "Escape" && !panel.hidden) {
      e.stopPropagation();
      cerrar();
      boton.focus();
    }
  });

  // El buscador SOLO oculta filas: una sucursal ya tildada que no matchee el termino sigue
  // seleccionada (y sigue viendose como chip en el encabezado), asi que buscar nunca cambia el
  // filtro aplicado.
  buscar.addEventListener("input", () => {
    const termino = normalizar(buscar.value);
    for (const opcion of panel.querySelectorAll(".multiselect-opcion[data-nombre]")) {
      opcion.hidden = termino !== "" && !normalizar(opcion.dataset.nombre).includes(termino);
    }
  });

  panel.addEventListener("change", (e) => {
    const check = e.target;
    if (check.type !== "checkbox") return;
    if (check.dataset.todas !== undefined) {
      state.sucursales = [];
    } else if (check.checked) {
      state.sucursales = [...state.sucursales, check.value];
    } else {
      state.sucursales = state.sucursales.filter((s) => s !== check.value);
    }
    // Reajusta los checkboxes (incluida la exclusividad de "Todas") ademas de la etiqueta.
    sincronizarFiltroSucursal();
    rerender();
  });
}

function wireMapa() {
  const tab = document.getElementById("tab-mapa");
  tab.addEventListener("change", (e) => {
    if (e.target.id === "mapa-empresa") {
      // Delega en el filtro de empresa del encabezado: una sola fuente de verdad, y reusa su
      // handler (vacia sucursales, repuebla el dropdown, limpia el drill-down de Evolucion).
      const global = document.getElementById("filtro-empresa");
      global.value = e.target.value;
      global.dispatchEvent(new Event("change"));
      return;
    }
    if (e.target.id !== "mapa-auditor") return;
    state.mapaAuditor = e.target.value;
    rerender();
  });
  tab.addEventListener("click", (e) => {
    const ir = e.target.closest("[data-mapa-ir]");
    if (ir) irAUbicacion(ir.dataset.mapaIr);
  });
}

function wireFiltros() {
  document.getElementById("filtro-empresa").addEventListener("change", (e) => {
    state.empresa = e.target.value;
    // Se vacia la seleccion, NO se interseca con las sucursales de la empresa nueva. El
    // <select> viejo si conservaba la sucursal cuando el nombre existia en la empresa nueva, y
    // este cambio rompe esa herencia a proposito: CDE de APOLO no es CDE de DUCHEFF, son
    // sucursales distintas que comparten nombre (MATRIZ la comparten 14 empresas del Excel).
    // Intersecar dejaba una seleccion parcial y arbitraria -- de 3 elegidas sobrevivian las 2
    // que por casualidad se llamaban igual -- y el boton solo dice "2 sucursales", asi que era
    // facil leer los numeros creyendo que eran de toda la empresa nueva.
    state.sucursales = [];
    poblarSucursales(state.snapshot.instances, state.empresa);
    // la sucursal/sector perforados en Evolución pertenecían a la empresa anterior -- limpiar
    // para no filtrar en silencio contra una empresa que ya no coincide (0 resultados sin aviso)
    state.evolucionSucursal = null;
    state.evolucionSector = null;
    rerender();
  });
  wireFiltroSucursal();
  document.getElementById("toggle-ventana").addEventListener("click", (e) => {
    const btn = e.target.closest(".toggle-btn");
    if (!btn) return;
    const ventanaNueva = btn.dataset.ventana;
    if (ventanaNueva === state.ventana) return;
    // Re-ancla en hoy si el periodo que se estaba viendo contiene hoy (ver
    // anclaAlCambiarVentana): sin esto, pasar de Mes a Hoy/Semana/Quincena caia en el dia 1.
    state.fecha = anclaAlCambiarVentana({
      ventanaAnterior: state.ventana, ventanaNueva, fecha: state.fecha, hoy: isoDeFecha(new Date()),
    });
    state.ventana = ventanaNueva;
    document.querySelectorAll("#toggle-ventana .toggle-btn").forEach((b) => b.classList.toggle("toggle-activo", b === btn));
    sincronizarControlAncla();
    rerender();
  });

  document.querySelector(".periodo-control").addEventListener("click", (e) => {
    const nav = e.target.closest("[data-periodo-nav]");
    if (!nav) return;
    state.fecha = desplazarAncla(state.fecha, state.ventana, Number(nav.dataset.periodoNav));
    sincronizarControlAncla();
    rerender();
  });

  document.getElementById("filtro-fecha").addEventListener("change", (e) => {
    if (!e.target.value) return;
    state.fecha = e.target.value;
    sincronizarControlAncla();
    rerender();
  });
  document.getElementById("filtro-anio").addEventListener("change", (e) => {
    const anio = Number(e.target.value);
    if (!Number.isInteger(anio) || anio < 2020 || anio > 2099) return;
    state.fecha = `${anio}-01-01`;
    sincronizarControlAncla();
    rerender();
  });
  document.getElementById("filtro-mes").addEventListener("change", (e) => {
    if (!e.target.value) return;
    state.fecha = `${e.target.value}-01`; // el ancla siempre es un dia concreto
    sincronizarControlAncla();
    rerender();
  });
  for (const btn of document.querySelectorAll("#tabs button")) {
    btn.addEventListener("click", () => activarTab(btn.dataset.tab));
  }
  // En touch no existe hover: el primer tap sobre un elemento con tooltip lo muestra y
  // cualquier tap fuera lo cierra. Sin preventDefault, para no bloquear el click real (una
  // barra con tooltip tambien es un filtro clickeable).
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;
    const previo = document.querySelector(".tooltip-visible");
    if (previo) previo.classList.remove("tooltip-visible");
    const conTooltip = e.target.closest("[data-tooltip]");
    if (conTooltip && conTooltip !== previo) conTooltip.classList.add("tooltip-visible");
  }, { passive: true });

  document.getElementById("chips-globales").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-limpiar-global]");
    if (!btn) return;
    if (btn.dataset.limpiarGlobal === "empresa") {
      state.empresa = "todas";
      // la sucursal/sector perforados en Evolucion pertenecian a la empresa anterior
      state.evolucionSucursal = null;
      state.evolucionSector = null;
      poblarSucursales(state.snapshot.instances, "todas");
      // Quitar la empresa invalida todas sus sucursales.
      state.sucursales = [];
    } else {
      // Quita SOLO la sucursal de este chip; las demas quedan puestas.
      state.sucursales = state.sucursales.filter((s) => s !== btn.dataset.valor);
    }
    sincronizarControles();
    rerender();
  });

  document.getElementById("btn-descargar-csv").addEventListener("click", () => {
    const { anio, mes } = anioMesDe(state.fecha);
    descargarReporteCsv({
      idBoton: "btn-descargar-csv",
      // Exporta lo mismo que se ve en pantalla: filtros globales + periodo activo. Antes bajaba
      // siempre el dataset completo, asi que el archivo no coincidia con la vista.
      instancias: filtrarPorVentana(instanciasFiltradas(), { ventana: state.ventana, anio, mes, fecha: state.fecha }),
      alcance: alcanceActual(),
    });
  });

  document.getElementById("btn-descargar-todo").addEventListener("click", () => {
    descargarReporteCsv({ idBoton: "btn-descargar-todo", instancias: state.snapshot.instances, alcance: "" });
  });
  const BUSQUEDA_STATE_KEY = { "desglose-buscador": "desgloseBusqueda", "anomalias-buscador": "anomaliasBusqueda", "evolucion-buscador": "evolucionBusqueda", "calidad-buscador": "calidadBusqueda" };
  const ORDEN_STATE_KEY = { "tab-desglose": "desgloseOrden", "tab-anomalias": "anomaliasOrden", "tab-calidad": "calidadOrden" };

  document.querySelector("main").addEventListener("click", (e) => {
    const comentarioEl = e.target.closest("[data-toggle-comentario]");
    if (comentarioEl) {
      comentarioEl.classList.toggle("comentario-expandido");
      return;
    }

    // Cantidad vs. % de ejecuciones en los cuatro rankings. Es una medida distinta del mismo
    // conjunto de datos, no un filtro: no toca anomaliasFiltros ni la tabla de abajo.
    const rankingAnomaliasEl = e.target.closest("[data-anomalias-ranking]");
    if (rankingAnomaliasEl) {
      state.anomaliasRankingModo = rankingAnomaliasEl.dataset.anomaliasRanking;
      rerender();
      return;
    }

    const modoAnomaliasEl = e.target.closest("[data-anomalias-modo]");
    if (modoAnomaliasEl) {
      state.anomaliasModo = modoAnomaliasEl.dataset.anomaliasModo;
      rerender();
      return;
    }

    // Columna del gráfico principal del Ejecutivo: lleva todo el panel a ese período. Con la ventana
    // Año las columnas son meses, así que además cambia la ventana a Mes.
    const periodoEl = e.target.closest("[data-ir-ancla]");
    if (periodoEl) {
      state.fecha = periodoEl.dataset.irAncla;
      state.ventana = periodoEl.dataset.irVentana;
      sincronizarControles();
      rerender();
      return;
    }

    // Toggle de nivel del ranking de la pestaña Ejecutivo. Volver a "empresa" limpia la empresa
    // perforada; ir a "sucursal" la conserva, para que el toggle sirva tambien para volver a un
    // nivel ya perforado (mismo bug que se corrigio en el toggle de Evolucion).
    const modoEjecutivoEl = e.target.closest("[data-ejecutivo-modo]");
    if (modoEjecutivoEl) {
      state.ejecutivoModo = modoEjecutivoEl.dataset.ejecutivoModo;
      if (state.ejecutivoModo === "empresa") state.ejecutivoEmpresa = null;
      rerender();
      return;
    }

    // Click en una barra de empresa: perfora al nivel sucursal de esa empresa. Antes seteaba
    // state.filtro con tab "ejecutivo", que renderEjecutivo nunca lee -- el click no hacia nada.
    const drillEl = e.target.closest("[data-ejecutivo-drill]");
    if (drillEl) {
      state.ejecutivoEmpresa = drillEl.dataset.ejecutivoDrill;
      state.ejecutivoModo = "sucursal";
      rerender();
      return;
    }

    const filtroEl = e.target.closest("[data-filtro-campo]");
    if (filtroEl) {
      const tabActual = document.querySelector("#tabs button.tab-active").dataset.tab;
      // "calidadTodos" es un pseudo-filtro (igual que "periodoActual" para Anomalías): no hay
      // ningun campo de instancia llamado asi, asi que no puede llegar a state.filtro -- filtraria
      // a cero filas en silencio. Solo navega a la pestaña y limpia el filtro de problema.
      if (filtroEl.dataset.filtroCampo === "calidadTodos") {
        state.calidadFiltroProblema = null;
        marcarTodoSucio();
        activarTab("calidad");
        return;
      }
      if (filtroEl.dataset.filtroTab) {
        state.filtro = {
          tab: filtroEl.dataset.filtroTab,
          campo: filtroEl.dataset.filtroCampo,
          valor: filtroEl.dataset.filtroValor,
        };
        marcarTodoSucio();
        activarTab(filtroEl.dataset.filtroTab);
        return;
      }
      if (tabActual === "anomalias") {
        state.anomaliasFiltros = toggleFiltro(state.anomaliasFiltros, filtroEl.dataset.filtroCampo, filtroEl.dataset.filtroValor);
        rerender();
        return;
      }
      state.filtro = {
        tab: tabActual,
        campo: filtroEl.dataset.filtroCampo,
        valor: filtroEl.dataset.filtroValor,
      };
      rerender();
      return;
    }

    const limpiarEl = e.target.closest("[data-limpiar-filtro]");
    if (limpiarEl) {
      if (limpiarEl.dataset.campo) {
        state.anomaliasFiltros = state.anomaliasFiltros.filter((f) => f.campo !== limpiarEl.dataset.campo);
      } else if (document.querySelector("#tabs button.tab-active")?.dataset.tab === "calidad") {
        state.calidadFiltroProblema = null;
      } else {
        state.filtro = null;
      }
      rerender();
      return;
    }

    const evolucionModoEl = e.target.closest("[data-evolucion-modo]");
    if (evolucionModoEl) {
      const nuevoModo = evolucionModoEl.dataset.evolucionModo;
      state.evolucionModo = nuevoModo;
      state.evolucionBusqueda = ""; // el termino buscado en el nivel anterior filtra un conjunto de nombres distinto y casi nunca matchea en el otro nivel
      // El toggle tambien sirve para VOLVER a un nivel ya perforado (ej. de Tarea a Sector) --
      // por eso no se limpia sucursal/sector acá salvo que el nivel destino ya no los necesite
      // (limpiarlos siempre rompia el "volver": ir a Sector borraba la sucursal que Sector
      // necesita para renderizar, mostrando el mensaje de "elegí una sucursal" en vez de la
      // vista). "empresa" no necesita ninguno de los dos; "sucursal" no necesita sector.
      if (nuevoModo === "empresa") state.evolucionSucursal = null;
      if (nuevoModo !== "tarea") state.evolucionSector = null;
      rerender();
      return;
    }

    const evolucionSerieEl = e.target.closest("[data-evolucion-serie]");
    if (evolucionSerieEl) {
      const contexto = contextoEvolucion(anioMesDe(state.fecha).anio);
      if (state.evolucionOcultas.contexto !== contexto) state.evolucionOcultas = { contexto, claves: new Set() };
      const clave = evolucionSerieEl.dataset.evolucionSerie;
      // La misma serie tiene un botón en cada leyenda (instancias y tareas comparten el estado):
      // se devuelve el foco al botón del MISMO gráfico, no al primero que aparezca.
      const selector = `[data-evolucion-serie="${CSS.escape(clave)}"]`;
      const indice = [...document.querySelectorAll(selector)].indexOf(evolucionSerieEl);
      const { claves } = state.evolucionOcultas;
      if (claves.has(clave)) claves.delete(clave); else claves.add(clave);
      rerender();
      document.querySelectorAll(selector)[Math.max(0, indice)]?.focus();
      return;
    }

    const evolucionDrillEl = e.target.closest("[data-evolucion-drill]");
    if (evolucionDrillEl) {
      const nivel = evolucionDrillEl.dataset.evolucionDrillNivel;
      const valor = evolucionDrillEl.dataset.valor;
      state.evolucionBusqueda = ""; // idem toggle: el termino buscado en el nivel anterior no aplica al siguiente
      if (nivel === "empresa") {
        state.empresa = valor;
        poblarSucursales(state.snapshot.instances, state.empresa);
        document.getElementById("filtro-empresa").value = state.empresa;
        state.sucursales = [];
        sincronizarFiltroSucursal();
        state.evolucionSucursal = null;
        state.evolucionSector = null;
        state.evolucionModo = "sucursal";
      } else if (nivel === "sucursal") {
        state.evolucionSucursal = valor;
        state.evolucionSector = null;
        state.evolucionModo = "sector";
      } else if (nivel === "sector") {
        state.evolucionSector = valor;
        state.evolucionModo = "tarea";
      }
      rerender();
      return;
    }

    const agruparEl = e.target.closest("[data-agrupar-por]");
    if (agruparEl) {
      state.agruparPor = agruparEl.dataset.agruparPor;
      rerender();
      return;
    }

    const problemaEl = e.target.closest("[data-calidad-problema]");
    if (problemaEl) {
      const clave = problemaEl.dataset.calidadProblema;
      state.calidadFiltroProblema = state.calidadFiltroProblema === clave ? null : clave;
      rerender();
      return;
    }

    const expandirEl = e.target.closest("[data-toggle-expandir]");
    if (expandirEl) {
      const cod = Number(expandirEl.dataset.cod);
      if (state.desgloseExpandido.has(cod)) state.desgloseExpandido.delete(cod);
      else state.desgloseExpandido.add(cod);
      rerender();
      return;
    }

    const expandirPeriodoEl = e.target.closest("[data-toggle-expandir-periodo]");
    if (expandirPeriodoEl) {
      const clave = `${expandirPeriodoEl.dataset.cod}::${expandirPeriodoEl.dataset.sucursal}::${expandirPeriodoEl.dataset.sector}`;
      if (state.periodosExpandido.has(clave)) state.periodosExpandido.delete(clave);
      else state.periodosExpandido.add(clave);
      rerender();
      return;
    }

    const expandirBajaEl = e.target.closest("[data-toggle-expandir-baja]");
    if (expandirBajaEl) {
      const cod = Number(expandirBajaEl.dataset.cod);
      if (state.bajaFrecuenciaExpandido.has(cod)) state.bajaFrecuenciaExpandido.delete(cod);
      else state.bajaFrecuenciaExpandido.add(cod);
      rerender();
      return;
    }

    const ordenEl = e.target.closest("[data-orden]");
    if (ordenEl) {
      const contenedor = ordenEl.closest(".tab-panel");
      const key = ORDEN_STATE_KEY[contenedor?.id];
      if (!key) return;
      const campo = ordenEl.dataset.orden;
      const actual = state[key];
      state[key] = actual && actual.campo === campo && actual.dir === "asc" ? { campo, dir: "desc" } : { campo, dir: "asc" };
      rerender();
    }
  });

  document.querySelector("main").addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches('[role="button"]')) {
      e.preventDefault();
      e.target.click();
    }
  });

  // 150 ms: suficiente para agrupar el tecleo sin que se sienta laggeado. El re-foco sigue
  // siendo necesario porque el render reemplaza el innerHTML de la pestaña, incluido el input.
  const rerenderConDebounce = debounce((idInput, cursor) => {
    rerender();
    const nuevo = document.getElementById(idInput);
    if (nuevo) { nuevo.focus(); nuevo.setSelectionRange(cursor, cursor); }
  }, 150);

  document.querySelector("main").addEventListener("input", (e) => {
    const key = BUSQUEDA_STATE_KEY[e.target.id];
    if (!key) return;
    state[key] = e.target.value;
    rerenderConDebounce(e.target.id, e.target.selectionStart);
  });
}

let dashboardInitialized = false;

async function iniciarDashboard() {
  document.getElementById("login-screen").hidden = true;
  document.getElementById("dashboard").hidden = false;
  document.getElementById("main-skeleton").hidden = false;
  document.getElementById("main-contenido").hidden = true;
  state.snapshot = await cargarSnapshot();
  document.getElementById("btn-descargar-csv").disabled = false;
  document.getElementById("btn-descargar-todo").disabled = false;
  document.getElementById("main-skeleton").hidden = true;
  document.getElementById("main-contenido").hidden = false;
  hidratarDesdeUrl();
  if (!dashboardInitialized) {
    poblarFiltros(state.snapshot.instances);
    wireFiltros();
    wireMapa();
    wireScrollShadow();
    wireAlturaHeader();
    wireFiltrosMobile();
    wireTema();
    wireAutoRefresh();
    wirePaleta();
    wireAtajosGlobales();
    window.addEventListener("resize", posicionarIndicadorTab);
    window.addEventListener("popstate", () => {
      hidratarDesdeUrl();
      poblarSucursales(state.snapshot.instances, state.empresa);
      sincronizarControles();
      pintarFiltrosGlobales();
      marcarTodoSucio();
      activarTab(state.tab, { nuevaEntrada: false });
    });
    initChat(
      () => state.snapshot.instances,
      // Sin esto el chat no sabe que periodo ni que filtros esta mirando el usuario: preguntado
      // por el KPI del Ejecutivo (ventana "mes") respondia sobre el anio completo, con otro numero.
      () => ({
        tab: state.tab,
        ventana: state.ventana,
        fecha: state.fecha,
        empresa: state.empresa,
        sucursales: state.sucursales,
        agruparPor: state.agruparPor,
        evolucionModo: state.evolucionModo,
        evolucionSucursal: state.evolucionSucursal,
        evolucionSector: state.evolucionSector,
        filtro: state.filtro,
        anomaliasFiltros: state.anomaliasFiltros,
      }),
      () => state.snapshot.unidades_evidencia ?? null,
    );
    dashboardInitialized = true;
  }
  poblarSucursales(state.snapshot.instances, state.empresa);
  sincronizarControles();
  pintarFiltrosGlobales();
  ultimaCargaMs = Date.now();
  pintarFrescura();
  marcarTodoSucio();
  activarTab(state.tab, { nuevaEntrada: false });
}

document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errorEl = document.getElementById("login-error");
  const submitBtn = document.getElementById("login-submit");
  errorEl.hidden = true;
  submitBtn.disabled = true;
  submitBtn.textContent = "Verificando…";
  try {
    await login(document.getElementById("login-password").value);
    await iniciarDashboard();
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.hidden = false;
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Entrar";
  }
});
