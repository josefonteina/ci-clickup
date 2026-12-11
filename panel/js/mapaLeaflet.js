// panel/js/mapaLeaflet.js
// Dibuja en #mapa-leaflet los puntos que arma mapa.js. Es la unica parte del panel con una
// dependencia externa (Leaflet + teselas de OpenStreetMap), y se carga recien la primera vez que
// se abre la pestaña Mapa: las otras seis no pagan nada por ella. Toca el DOM real, asi que no
// tiene tests (igual que las funciones wire* de app.js): se verifica mirando el panel.
import { popupUbicacionHTML } from "./mapa.js";
import { escapeHtml } from "./charts.js";

const LEAFLET = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4";
const CENTRO_PARAGUAY = [-23.4, -58.4];

let cargaLeaflet = null;
let mapa = null;
let capa = null;
let marcadores = new Map();

function cargarLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (cargaLeaflet) return cargaLeaflet;
  cargaLeaflet = new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = `${LEAFLET}/leaflet.min.css`;
    document.head.appendChild(css);
    const js = document.createElement("script");
    js.src = `${LEAFLET}/leaflet.min.js`;
    js.onload = () => resolve(window.L);
    js.onerror = () => { cargaLeaflet = null; reject(new Error("No se pudo cargar el mapa")); };
    document.head.appendChild(js);
  });
  return cargaLeaflet;
}

function colorDe(nivel) {
  const css = getComputedStyle(document.documentElement);
  return css.getPropertyValue(`--color-${nivel.replace("_", "-")}`).trim() || "#64748b";
}

// renderMapa reemplaza el innerHTML de la pestaña en cada render, asi que el div del mapa es
// nuevo cada vez: el mapa anterior se destruye y se crea otro sobre el div nuevo, encuadrado en
// los puntos que quedaron (cambiar el filtro de auditor o de empresa reencuadra, a proposito).
export async function dibujarMapa(puntos) {
  const el = document.getElementById("mapa-leaflet");
  if (!el) return;
  let L;
  try {
    L = await cargarLeaflet();
  } catch {
    el.innerHTML = `<p class="mapa-aviso">No se pudo cargar el mapa (¿sin conexión?). La tabla de abajo tiene los mismos datos.</p>`;
    return;
  }
  if (!document.body.contains(el)) return; // otro render lo reemplazo mientras cargaba

  if (mapa) mapa.remove();
  mapa = L.map(el, { scrollWheelZoom: false, attributionControl: true });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(mapa);

  capa = L.featureGroup().addTo(mapa);
  marcadores = new Map();
  for (const u of puntos.ubicaciones) {
    const n = u.sucursales.length;
    const marcador = L.circleMarker([u.lat, u.lng], {
      radius: 8 + Math.min(10, Math.sqrt(n) * 3),
      color: "#ffffff", weight: 2, fillColor: colorDe(u.nivel), fillOpacity: 0.9,
    })
      .bindTooltip(n === 1
        ? `${escapeHtml(u.sucursales[0].sucursal)} · ${u.cumplimiento.porcentaje ?? "—"}%`
        : `${n} sucursales · ${u.cumplimiento.porcentaje ?? "—"}%`)
      .bindPopup(popupUbicacionHTML(u), { maxWidth: 360 });
    marcador.addTo(capa);
    marcadores.set(`${u.lat},${u.lng}`, marcador);
  }

  // La pestaña recien se muestra despues de renderizar (activarTab), asi que el div mide 0 en
  // este momento: Leaflet necesita recalcular el tamaño cuando ya es visible.
  requestAnimationFrame(() => {
    mapa.invalidateSize();
    if (puntos.ubicaciones.length > 0) mapa.fitBounds(capa.getBounds(), { padding: [30, 30], maxZoom: 13 });
    else mapa.setView(CENTRO_PARAGUAY, 6);
  });
}

// Desde la tabla: centra el mapa en la sucursal y abre su popup.
export function irAUbicacion(clave) {
  const m = marcadores.get(clave);
  if (!mapa || !m) return;
  mapa.setView(m.getLatLng(), Math.max(mapa.getZoom(), 14));
  m.openPopup();
  document.getElementById("mapa-leaflet")?.scrollIntoView({ behavior: "smooth", block: "center" });
}
