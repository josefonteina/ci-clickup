// panel/js/animaciones.js
// Transiciones entre dos renders de la misma pestaña. Los renders escriben innerHTML y siguen sin
// saber nada de esto: se mide el DOM antes (capturar), se dibuja, y después se anima cada elemento
// desde donde estaba (animarCambio). La identidad es de DATO (qué empresa, qué período), no de
// posición: por eso una empresa que cambia de puesto se desliza en vez de cambiar de nombre.
//
// Todo dura menos de medio segundo y nada espera a que termine: el DOM final ya está puesto.
export const DURACION_MS = 420;
const CURVA = "cubic-bezier(0.2, 0, 0, 1)";

// Qué se anima: `medida` crece o baja desde su valor anterior; `mueve` es lo que se desliza.
const GRUPOS = [
  { selector: ".barra-fila", medida: ".barra-relleno", eje: "width", mueve: (el) => el.closest(".ejec-fila-empresa") ?? el },
  { selector: ".tendencia-area [data-clave]", medida: ".tendencia-barra", eje: "height", mueve: (el) => el },
  { selector: ".tendencia-ejes [data-clave]", medida: null, eje: null, mueve: (el) => el },
  { selector: ".apilada-tramo", medida: "", eje: "width", mueve: null },
  { selector: ".histo-col", medida: ".histo-barra", eje: "height", mueve: null },
];

// Identidad de un elemento dentro de su grupo. `datos` es su dataset y `drill`, la empresa a la que
// perfora la fila (ranking del Ejecutivo). Devuelve null si no hay con qué identificarlo.
export function claveDeElemento({ datos = {}, drill = null, clases = "", indice = 0 }) {
  if (datos.clave) return `p:${datos.clave}`;
  if (drill) return `e:${drill}`;
  if (datos.filtroCampo) return `f:${datos.filtroCampo}:${datos.filtroValor}`;
  if (clases.includes("apilada-tramo")) return `a:${clases}`;
  if (clases.includes("histo-col")) return `h:${indice}`;
  return null;
}

// Al perforar una empresa, sus sucursales no existían antes: nacen de la barra de la empresa.
// "MATRIZ · APOLO IMPORT SA" (sucursal_clave) termina con el nombre de la empresa.
export function claveDeOrigen(clave) {
  const m = /^f:sucursal_clave:.* · (.+)$/.exec(clave);
  return m ? `e:${m[1]}` : null;
}

function recorrer(contenedor, visitar) {
  GRUPOS.forEach((grupo, g) => {
    const vistas = new Set();
    contenedor.querySelectorAll(grupo.selector).forEach((el) => {
      const base = claveDeElemento({
        datos: el.dataset, drill: el.closest("[data-ejecutivo-drill]")?.dataset.ejecutivoDrill ?? null,
        clases: el.className, indice: [...el.parentElement.children].indexOf(el),
      });
      if (base === null || vistas.has(base)) return;
      vistas.add(base);
      const barra = grupo.medida === null ? null : grupo.medida === "" ? el : el.querySelector(grupo.medida);
      const movil = grupo.mueve ? grupo.mueve(el) : null;
      visitar({ clave: `${g}|${base}`, base, g, barra, eje: grupo.eje, movil });
    });
  });
}

// Posición relativa a la lista y no a la pantalla: si un texto de más arriba ocupa una línea más,
// las filas no cambiaron de puesto.
function posicion(movil) {
  const lista = movil.parentElement.getBoundingClientRect();
  const r = movil.getBoundingClientRect();
  return { x: r.left - lista.left, y: r.top - lista.top };
}

export function capturar(contenedor) {
  const previo = new Map();
  recorrer(contenedor, ({ clave, barra, eje, movil }) => {
    let pct = null;
    if (barra) {
      const propio = barra.getBoundingClientRect()[eje];
      const total = barra.parentElement.getBoundingClientRect()[eje];
      pct = total > 0 ? (propio / total) * 100 : 0;
    }
    previo.set(clave, { pct, ...(movil ? posicion(movil) : {}) });
  });
  return previo;
}

export function animarCambio(contenedor, previo) {
  if (previo.size === 0) return;
  const opciones = { duration: DURACION_MS, easing: CURVA };
  // Primero se mide todo y después se anima: intercalarlo obliga al navegador a recalcular el
  // layout una vez por fila.
  const pendientes = [];
  recorrer(contenedor, (item) => {
    const propio = previo.get(item.clave);
    const origen = claveDeOrigen(item.base);
    const antes = propio ?? (origen ? previo.get(`${item.g}|${origen}`) : undefined);
    pendientes.push({ ...item, antes, nace: !propio, ahora: item.movil && antes ? posicion(item.movil) : null });
  });
  for (const { barra, eje, movil, antes, nace, ahora } of pendientes) {
    if (!antes) {
      // Lo que no existía crece desde cero (las barras horizontales ya lo hacen por CSS).
      if (barra && eje === "height") barra.animate([{ height: "0%" }, { height: barra.style.height }], opciones);
      continue;
    }
    if (barra && antes.pct !== null) {
      barra.style.animation = "none"; // la entrada desde cero de .barra-relleno
      if (Math.abs(antes.pct - parseFloat(barra.style[eje])) > 0.5) {
        barra.animate([{ [eje]: `${antes.pct}%` }, { [eje]: barra.style[eje] }], opciones);
      }
    }
    if (!ahora) continue;
    const dx = antes.x - ahora.x, dy = antes.y - ahora.y;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && !nace) continue;
    movil.animate([
      { transform: `translate(${dx}px, ${dy}px)`, ...(nace ? { opacity: 0 } : {}) },
      { transform: "none", ...(nace ? { opacity: 1 } : {}) },
    ], opciones);
  }
}
