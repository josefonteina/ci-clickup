// panel/js/mapa.js
// Pestaña Mapa: cada sucursal en su ubicacion, coloreada por % de cumplimiento del periodo, con
// los auditores que reportan ahi. El auditor NO se geolocaliza: se lo ubica en la sucursal de la
// tarea que reporta (decision del 2026-12-11). Las coordenadas salen de sucursales_coordenadas.json
// (raiz del repo) y viajan en el snapshot como `sucursales_coords`.
//
// Igual que el resto de los renders, renderMapa SOLO escribe container.innerHTML. El mapa de
// Leaflet lo dibuja mapaLeaflet.js (DOM real, sin tests) con los puntos que devuelve renderMapa.
import {
  filtrarPorVentana, filtrarPorVentanaSinFrecuencia, calcularCumplimiento, clasificar,
} from "./metrics.js";
import { escapeHtml } from "./charts.js";

const CRITERIO_SIN_ANOMALIAS = "Sin anomalías";

function nombresDe(responsable) {
  return String(responsable ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

export function auditoresDe(instances) {
  const nombres = new Set();
  for (const i of instances) for (const n of nombresDe(i.responsable)) nombres.add(n);
  return [...nombres].sort((a, b) => a.localeCompare(b, "es"));
}

const claveSucursal = (empresa, sucursal) => `${empresa}\u0000${sucursal}`;

function tieneAnomalia(inst) {
  return (inst.criterios || []).some((c) => c.resuelto && c.criterio !== CRITERIO_SIN_ANOMALIAS);
}

// Devuelve { ubicaciones, sinCoordenadas }.
// - El % usa filtrarPorVentana (las mismas frecuencias que el resto del panel para esa ventana).
// - Auditores y anomalias usan filtrarPorVentanaSinFrecuencia: un auditor que solo hizo una
//   S/necesidad en el periodo igual reporto en esa sucursal.
// - Con `auditor`, solo cuentan las instancias asignadas a el: el mapa responde "donde reporta".
// - Varias sucursales pueden compartir coordenada (oficinas en el mismo edificio: 19 sucursales
//   del Excel real usan el punto de Apolo CDE). Se juntan en una sola ubicacion para que los
//   marcadores no queden encimados e invisibles.
export function puntosDelMapa(instances, coords, { ventana, anio, mes, fecha, auditor = "" }, now = new Date()) {
  const opciones = { ventana, anio, mes, fecha };
  const delAuditor = (i) => !auditor || nombresDe(i.responsable).includes(auditor);
  const todas = filtrarPorVentanaSinFrecuencia(instances, opciones).filter(delAuditor);
  const conPct = new Set(filtrarPorVentana(instances, opciones).filter(delAuditor));

  const coordDe = new Map((coords || []).map((c) => [claveSucursal(c.empresa, c.sucursal), c]));
  const porSucursal = new Map();
  for (const i of todas) {
    const k = claveSucursal(i.empresa, i.sucursal);
    if (!porSucursal.has(k)) porSucursal.set(k, { empresa: i.empresa, sucursal: i.sucursal, instancias: [] });
    porSucursal.get(k).instancias.push(i);
  }

  const ubicacionesPorPunto = new Map();
  const sinCoordenadas = [];
  for (const [k, s] of porSucursal) {
    const c = coordDe.get(k);
    if (!c) { sinCoordenadas.push({ empresa: s.empresa, sucursal: s.sucursal }); continue; }
    const paraPct = s.instancias.filter((i) => conPct.has(i));
    const fila = {
      empresa: s.empresa,
      sucursal: s.sucursal,
      cumplimiento: calcularCumplimiento(paraPct, now),
      anomalias: s.instancias.filter(tieneAnomalia).length,
      auditores: auditoresDe(s.instancias),
      _paraPct: paraPct,
    };
    const punto = `${Number(c.lat).toFixed(5)},${Number(c.lng).toFixed(5)}`;
    if (!ubicacionesPorPunto.has(punto)) ubicacionesPorPunto.set(punto, { lat: c.lat, lng: c.lng, sucursales: [] });
    ubicacionesPorPunto.get(punto).sucursales.push(fila);
  }

  const ubicaciones = [...ubicacionesPorPunto.values()].map((u) => {
    u.sucursales.sort((a, b) => a.empresa.localeCompare(b.empresa, "es") || a.sucursal.localeCompare(b.sucursal, "es"));
    const cumplimiento = calcularCumplimiento(u.sucursales.flatMap((s) => s._paraPct), now);
    const auditores = [...new Set(u.sucursales.flatMap((s) => s.auditores))].sort((a, b) => a.localeCompare(b, "es"));
    const anomalias = u.sucursales.reduce((n, s) => n + s.anomalias, 0);
    for (const s of u.sucursales) delete s._paraPct;
    return { ...u, cumplimiento, auditores, anomalias, nivel: clasificar(cumplimiento.porcentaje) };
  });
  sinCoordenadas.sort((a, b) => a.empresa.localeCompare(b.empresa, "es") || a.sucursal.localeCompare(b.sucursal, "es"));
  return { ubicaciones, sinCoordenadas };
}

const pct = (c) => (c.porcentaje === null ? "—" : `${c.porcentaje}%`);

// Contenido del popup de una ubicacion. Lo usa mapaLeaflet.js; vive aca para poder testearlo.
// Lista y no <table>: el estilo global de tablas del panel (encabezado sticky, mayusculas) no
// sirve dentro de un popup de 300px.
export function popupUbicacionHTML(u) {
  const items = u.sucursales.map((s) => `
    <li>
      <div class="mapa-popup-fila">
        <strong>${escapeHtml(s.sucursal)}</strong>
        <span class="badge-${clasificar(s.cumplimiento.porcentaje)}">${pct(s.cumplimiento)}</span>
      </div>
      <div class="mapa-popup-detalle">${escapeHtml(s.empresa)} · ${escapeHtml(s.auditores.join(", ") || "sin auditor")}${s.anomalias ? ` · ${s.anomalias} con anomalías` : ""}</div>
    </li>`).join("");
  return `<ul class="mapa-popup">${items}</ul>`;
}

export function renderMapa(container, instances, {
  ventana, anio, mes, fecha, coords, auditor = "", ahora = new Date(),
  empresas = [], empresa = "todas",
}) {
  const sinDatosDeUbicacion = !coords || coords.length === 0;
  const puntos = puntosDelMapa(instances, coords, { ventana, anio, mes, fecha, auditor }, ahora);
  const auditores = auditoresDe(filtrarPorVentanaSinFrecuencia(instances, { ventana, anio, mes, fecha }));
  if (auditor && !auditores.includes(auditor)) auditores.unshift(auditor);

  const opciones = [`<option value="">Todos los auditores</option>`, ...auditores.map((a) =>
    `<option value="${escapeHtml(a)}"${a === auditor ? " selected" : ""}>${escapeHtml(a)}</option>`)].join("");

  // El select de empresa NO es un filtro propio del mapa: app.js lo conecta al filtro global
  // del encabezado (state.empresa), asi que `instances` ya llega recortado a esa empresa.
  const opcionesEmpresa = [`<option value="todas">Todas las empresas</option>`, ...empresas.map((e) =>
    `<option value="${escapeHtml(e)}"${e === empresa ? " selected" : ""}>${escapeHtml(e)}</option>`)].join("");
  const hayEmpresa = empresa && empresa !== "todas";

  const filas = puntos.ubicaciones
    .flatMap((u) => u.sucursales.map((s) => ({ ...s, lat: u.lat, lng: u.lng })))
    .sort((a, b) => (a.cumplimiento.porcentaje ?? 101) - (b.cumplimiento.porcentaje ?? 101)
      || a.sucursal.localeCompare(b.sucursal, "es"))
    .map((s) => `
      <tr>
        <td><button type="button" class="link-boton" data-mapa-ir="${s.lat},${s.lng}">${escapeHtml(s.sucursal)}</button></td>
        <td>${escapeHtml(s.empresa)}</td>
        <td>${escapeHtml(s.auditores.join(", ") || "—")}</td>
        <td class="num badge-${clasificar(s.cumplimiento.porcentaje)}" title="${s.cumplimiento.cumplidas} de ${s.cumplimiento.esperadas}">${pct(s.cumplimiento)}</td>
        <td class="num">${s.anomalias}</td>
      </tr>`).join("");

  const aviso = sinDatosDeUbicacion
    ? `<p class="mapa-aviso">Las ubicaciones de las sucursales llegan con la próxima actualización de datos.</p>`
    : puntos.sinCoordenadas.length > 0
      ? `<p class="mapa-aviso">Sin ubicación cargada (no aparecen en el mapa): ${puntos.sinCoordenadas
        .map((s) => `${escapeHtml(s.sucursal)} · ${escapeHtml(s.empresa)}`).join(", ")}.</p>`
      : "";

  container.innerHTML = `
    <div class="card">
      <div class="mapa-cabecera">
        <div>
          <h2>Mapa de sucursales</h2>
          <p class="ejec-nota">Cada punto es una ubicación, coloreada por el % de cumplimiento del período. El auditor se ubica en la sucursal de la tarea que reporta.</p>
        </div>
        <div class="mapa-filtros">
          <label class="mapa-filtro">Empresa
            <select id="mapa-empresa">${opcionesEmpresa}</select>
          </label>
          <label class="mapa-filtro">Auditor
            <select id="mapa-auditor">${opciones}</select>
          </label>
        </div>
      </div>
      <div class="mapa-leyenda" aria-hidden="true">
        <span><i class="mapa-punto mapa-punto--alto"></i>≥ 80%</span>
        <span><i class="mapa-punto mapa-punto--medio"></i>50–79%</span>
        <span><i class="mapa-punto mapa-punto--bajo"></i>&lt; 50%</span>
        <span><i class="mapa-punto mapa-punto--sin_datos"></i>Sin datos</span>
      </div>
      ${aviso}
      <div id="mapa-leaflet" role="region" aria-label="Mapa de sucursales"></div>
    </div>
    <div class="card">
      <h2>Sucursales ${hayEmpresa ? `de ${escapeHtml(empresa)}` : ""}${auditor ? ` donde reporta ${escapeHtml(auditor)}` : hayEmpresa ? "" : "en el período"}</h2>
      ${filas ? `<div class="tabla-scroll"><table>
        <thead><tr><th>Sucursal</th><th>Empresa</th><th>Auditor(es)</th><th class="num">Cumplimiento</th><th class="num">Con anomalías</th></tr></thead>
        <tbody>${filas}</tbody>
      </table></div>` : `<p class="ejec-nota">No hay tareas en el período con estos filtros.</p>`}
    </div>`;
  return puntos;
}
