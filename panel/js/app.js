// panel/js/app.js
import { renderResumen, renderDesglose, renderAnomalias, renderHistorico, renderEvolucion } from "./render.js";
import { instanciasACsv, descargarCsv, nombreArchivoReporte } from "./export.js";
import { toggleFiltro, sucursalesDeEmpresa } from "./metrics.js";
import { animarNumero, estiloIndicadorTab } from "./charts.js";
import { initChat } from "./chat.js";

const prefiereReducirMovimiento = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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

function wireFiltrosMobile() {
  const detalle = document.getElementById("filtros-mobile");
  const mq = window.matchMedia("(min-width: 641px)");
  const sincronizar = () => { if (mq.matches) detalle.open = true; };
  mq.addEventListener("change", sincronizar);
  sincronizar();
}

function posicionarIndicadorTab() {
  const activo = document.querySelector("#tabs button.tab-active");
  const indicador = document.getElementById("tabs-indicador");
  if (!activo || !indicador) return;
  indicador.style.cssText = estiloIndicadorTab({ left: activo.offsetLeft, width: activo.offsetWidth });
}

const state = {
  snapshot: null,
  empresa: "todas",
  sucursal: "todas",
  ventana: "mes",
  anio: new Date().getUTCFullYear(),
  mes: new Date().getUTCMonth() + 1,
  filtro: null,
  anomaliasFiltros: [],
  agruparPor: "area",
  evolucionModo: "empresa",
  evolucionBusqueda: "",
  // Distintos del filtro global state.sucursal a propósito: el nivel "sucursal" de Evolución
  // compara TODAS las sucursales de la empresa entre sí (no aplica ningún filtro de sucursal,
  // ver renderEvolucion), así que la sucursal/sector elegidos al perforar hacia abajo viven
  // solo acá, sin pisar el filtro global ni afectar las demás pestañas.
  evolucionSucursal: null,
  evolucionSector: null,
  desgloseOrden: null,
  desgloseBusqueda: "",
  desgloseExpandido: new Set(),
  periodosExpandido: new Set(),
  bajaFrecuenciaExpandido: new Set(),
  anomaliasOrden: null,
  anomaliasBusqueda: "",
  historicoOrden: null,
  historicoBusqueda: "",
};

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

async function cargarSnapshot() {
  const res = await fetch("/api/snapshot");
  if (!res.ok) {
    const { error } = await res.json();
    throw new Error(error || "No se pudo cargar el panel, reintentar");
  }
  return res.json();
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

function poblarSucursales(instances, empresa) {
  const sucursalSelect = document.getElementById("filtro-sucursal");
  for (const opt of [...sucursalSelect.options].slice(1)) opt.remove();
  for (const s of sucursalesDeEmpresa(instances, empresa)) {
    const opt = document.createElement("option");
    opt.value = s;
    opt.textContent = s;
    sucursalSelect.appendChild(opt);
  }
}

function mostrarUltimaActualizacion(generatedAt) {
  const el = document.getElementById("ultima-actualizacion");
  const minutos = Math.round((Date.now() - new Date(generatedAt).getTime()) / 60000);
  const estado = minutos < 60 ? "alto" : minutos <= 180 ? "medio" : "bajo";
  el.innerHTML = `<span class="punto-estado punto-${estado}"></span> Última actualización: hace ${minutos} min`;
}

const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function descargarReporteCsv() {
  const boton = document.getElementById("btn-descargar-csv");
  const textoEl = boton.querySelector(".btn-descarga-texto");
  const textoOriginal = textoEl.textContent;
  const inicio = performance.now();

  boton.disabled = true;
  boton.setAttribute("aria-busy", "true");
  boton.classList.add("btn-descarga--cargando");
  textoEl.textContent = "Generando…";
  await esperar(0); // cede el hilo para pintar el estado de carga antes de generar el CSV (bloqueante)

  try {
    descargarCsv(nombreArchivoReporte(), instanciasACsv(state.snapshot.instances));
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
  return state.snapshot.instances.filter((i) => {
    if (state.empresa !== "todas" && i.empresa !== state.empresa) return false;
    if (state.sucursal !== "todas" && i.sucursal !== state.sucursal) return false;
    return true;
  });
}

function historicoFiltrado() {
  return (state.snapshot.historico || []).filter((h) => {
    if (state.empresa !== "todas" && h.empresa !== state.empresa) return false;
    if (state.sucursal !== "todas" && h.sucursal !== state.sucursal) return false;
    return true;
  });
}

function rerender() {
  const filtradas = instanciasFiltradas();
  const donutPrevio = document.querySelector("#tab-resumen .donut-texto");
  const valorPrevioTexto = donutPrevio ? donutPrevio.textContent : null;
  const valorPrevio = valorPrevioTexto && valorPrevioTexto !== "—" ? Number(valorPrevioTexto.replace("%", "")) : 0;

  renderResumen(document.getElementById("tab-resumen"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
    bajaFrecuenciaExpandido: state.bajaFrecuenciaExpandido,
  });
  renderDesglose(document.getElementById("tab-desglose"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
    agruparPor: state.agruparPor, filtro: state.filtro,
    orden: state.desgloseOrden, busqueda: state.desgloseBusqueda,
    desgloseExpandido: state.desgloseExpandido,
    periodosExpandido: state.periodosExpandido,
  });
  // Usa state.snapshot.instances (todo el dataset), no `filtradas`, a proposito: el modo "Por
  // Empresa" tiene que mostrar siempre todas las empresas sin importar los filtros globales, y
  // el modo "Por Sucursal" filtra internamente solo por empresa (no por sucursal) -- pasar
  // `filtradas` aca rompería los dos modos en silencio (ver renderEvolucion en render.js).
  renderEvolucion(document.getElementById("tab-evolucion"), state.snapshot.instances, {
    empresa: state.empresa, sucursal: state.evolucionSucursal, sector: state.evolucionSector,
    anio: state.anio, modo: state.evolucionModo, busqueda: state.evolucionBusqueda,
  });
  renderAnomalias(document.getElementById("tab-anomalias"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
    filtros: state.anomaliasFiltros, orden: state.anomaliasOrden, busqueda: state.anomaliasBusqueda,
  });
  renderHistorico(document.getElementById("tab-historico"), historicoFiltrado(), {
    orden: state.historicoOrden, busqueda: state.historicoBusqueda,
  });

  const donutNuevo = document.querySelector("#tab-resumen .donut-texto");
  const textoNuevo = donutNuevo ? donutNuevo.textContent : null;
  if (donutNuevo && textoNuevo !== "—") {
    const valorNuevo = Number(textoNuevo.replace("%", ""));
    animarNumero({ elemento: donutNuevo, desde: valorPrevio, hasta: valorNuevo, reducirMovimiento: prefiereReducirMovimiento() });
  }

  posicionarIndicadorTab();
}

function activarTab(tab) {
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("tab-active", b.dataset.tab === tab));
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
}

function wireFiltros() {
  document.getElementById("filtro-empresa").addEventListener("change", (e) => {
    state.empresa = e.target.value;
    poblarSucursales(state.snapshot.instances, state.empresa);
    const sucursalSelect = document.getElementById("filtro-sucursal");
    if (![...sucursalSelect.options].some((o) => o.value === state.sucursal)) {
      state.sucursal = "todas";
    }
    sucursalSelect.value = state.sucursal;
    // la sucursal/sector perforados en Evolución pertenecían a la empresa anterior -- limpiar
    // para no filtrar en silencio contra una empresa que ya no coincide (0 resultados sin aviso)
    state.evolucionSucursal = null;
    state.evolucionSector = null;
    rerender();
  });
  document.getElementById("filtro-sucursal").addEventListener("change", (e) => {
    state.sucursal = e.target.value;
    rerender();
  });
  document.getElementById("toggle-ventana").addEventListener("click", (e) => {
    const btn = e.target.closest(".toggle-btn");
    if (!btn) return;
    state.ventana = btn.dataset.ventana;
    document.querySelectorAll("#toggle-ventana .toggle-btn").forEach((b) => b.classList.toggle("toggle-activo", b === btn));
    document.getElementById("filtro-mes").hidden = state.ventana !== "mes";
    rerender();
  });
  document.getElementById("filtro-mes").addEventListener("change", (e) => {
    const [anio, mes] = e.target.value.split("-").map(Number);
    state.anio = anio;
    state.mes = mes;
    rerender();
  });
  for (const btn of document.querySelectorAll("#tabs button")) {
    btn.addEventListener("click", () => activarTab(btn.dataset.tab));
  }
  document.getElementById("btn-descargar-csv").addEventListener("click", descargarReporteCsv);
  const BUSQUEDA_STATE_KEY = { "desglose-buscador": "desgloseBusqueda", "anomalias-buscador": "anomaliasBusqueda", "historico-buscador": "historicoBusqueda", "evolucion-buscador": "evolucionBusqueda" };
  const ORDEN_STATE_KEY = { "tab-desglose": "desgloseOrden", "tab-anomalias": "anomaliasOrden", "tab-historico": "historicoOrden" };

  document.querySelector("main").addEventListener("click", (e) => {
    const comentarioEl = e.target.closest("[data-toggle-comentario]");
    if (comentarioEl) {
      comentarioEl.classList.toggle("comentario-expandido");
      return;
    }

    const filtroEl = e.target.closest("[data-filtro-campo]");
    if (filtroEl) {
      const tabActual = document.querySelector("#tabs button.tab-active").dataset.tab;
      if (filtroEl.dataset.filtroTab) {
        state.filtro = {
          tab: filtroEl.dataset.filtroTab,
          campo: filtroEl.dataset.filtroCampo,
          valor: filtroEl.dataset.filtroValor,
        };
        activarTab(filtroEl.dataset.filtroTab);
        rerender();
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

    const evolucionDrillEl = e.target.closest("[data-evolucion-drill]");
    if (evolucionDrillEl) {
      const nivel = evolucionDrillEl.dataset.evolucionDrillNivel;
      const valor = evolucionDrillEl.dataset.valor;
      state.evolucionBusqueda = ""; // idem toggle: el termino buscado en el nivel anterior no aplica al siguiente
      if (nivel === "empresa") {
        state.empresa = valor;
        poblarSucursales(state.snapshot.instances, state.empresa);
        document.getElementById("filtro-empresa").value = state.empresa;
        state.sucursal = "todas";
        document.getElementById("filtro-sucursal").value = "todas";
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

  document.querySelector("main").addEventListener("input", (e) => {
    const key = BUSQUEDA_STATE_KEY[e.target.id];
    if (!key) return;
    const cursor = e.target.selectionStart;
    state[key] = e.target.value;
    rerender();
    const nuevo = document.getElementById(e.target.id);
    if (nuevo) { nuevo.focus(); nuevo.setSelectionRange(cursor, cursor); }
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
  document.getElementById("main-skeleton").hidden = true;
  document.getElementById("main-contenido").hidden = false;
  if (!dashboardInitialized) {
    poblarFiltros(state.snapshot.instances);
    wireFiltros();
    wireScrollShadow();
    wireAlturaHeader();
    wireFiltrosMobile();
    window.addEventListener("resize", posicionarIndicadorTab);
    initChat(() => state.snapshot.instances, () => state.snapshot.historico || []);
    dashboardInitialized = true;
  }
  document.getElementById("filtro-mes").value = `${state.anio}-${String(state.mes).padStart(2, "0")}`;
  document.getElementById("filtro-mes").hidden = state.ventana !== "mes";
  mostrarUltimaActualizacion(state.snapshot.generated_at);
  rerender();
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
