import {
  filtrarInstanciasParaVentana,
  filtrarInstanciasPorFecha,
  filtrarInstanciasPorDia,
  filtrarInstanciasPorRango,
  filtrarHistoricoPorFecha,
  rangoSemana,
  rangoQuincena,
  calcularCumplimiento,
  resumenEstados,
  agruparYCalcular,
  agruparYCalcularAtraso,
  anomaliasDe,
  rankingAnomalias,
  tendenciaMensualComparativa,
  estadoPeriodo,
  diasAtraso,
  sucursalesDeEmpresa,
} from "./metrics.js";
import { escapeHtml } from "./charts.js";

const DIACRITICOS = new RegExp(`[${String.fromCharCode(0x0300)}-${String.fromCharCode(0x036f)}]`, "g");

function normalizar(str) {
  return String(str ?? "").trim().toLowerCase().normalize("NFD").replace(DIACRITICOS, "");
}

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

function requerirFecha(fecha, motivo) {
  if (!fecha || !FECHA_RE.test(fecha)) {
    throw new Error(`Se necesita el parametro 'fecha' en formato YYYY-MM-DD para ${motivo} (recibido: ${JSON.stringify(fecha ?? null)}).`);
  }
}

// Varias empresas comparten nombre de sucursal (ej. "MATRIZ" lo tienen 14 empresas distintas,
// "CDE" y "VE" varias mas -- confirmado contra ci_clickup.xlsx). Filtrar solo por sucursal sin
// empresa mezclaria en silencio los datos de esas empresas bajo un mismo nombre, dando un
// numero que no corresponde a ninguna empresa real. Se detecta contra los datos reales (no una
// lista hardcodeada) para no quedar desactualizado si el Excel cambia.
function empresasConEsaSucursal(instances, sucursal) {
  return new Set(
    instances.filter((i) => normalizar(i.sucursal) === normalizar(sucursal)).map((i) => i.empresa)
  );
}

// Mismo riesgo que arriba pero para agrupar TODAS las sucursales de una sola vez (get_desglose/
// get_evolucion con campo="sucursal") -- agrupa por el valor crudo del campo (igual que
// agruparYCalcular/tendenciaMensualComparativa) y devuelve los valores que aparecen en mas de
// una empresa.
function clavesConVariasEmpresas(instances, campo) {
  const mapa = new Map();
  for (const i of instances) {
    if (!mapa.has(i[campo])) mapa.set(i[campo], new Set());
    mapa.get(i[campo]).add(i.empresa);
  }
  return [...mapa.entries()].filter(([, empresas]) => empresas.size > 1).map(([clave]) => clave);
}

// Antes, filtrar por "empresa"/"sucursal"/"area"/"responsable" exigia coincidencia EXACTA
// (normalizada) -- un nombre corto/abreviado (ej. "Neomarket" en vez de "NEOMARKET SA") no
// matcheaba nada y devolvia 0 filas en silencio, sin ningun error, haciendo que el chat
// reportara "no hay tareas" como si fuera un dato real. Prueba match exacto primero; si no hay,
// intenta un match parcial (contains, normalizado) -- con una sola candidata la resuelve sola,
// con 0 o 2+ candidatas lanza un error explicito en vez de devolver un resultado vacio.
function resolverNombre(instances, campo, valorPedido) {
  if (!valorPedido) return null;
  if (instances.some((i) => normalizar(i[campo]) === normalizar(valorPedido))) return valorPedido;

  const candidatos = [...new Set(
    instances.map((i) => i[campo]).filter((v) => v && normalizar(v).includes(normalizar(valorPedido)))
  )];
  if (candidatos.length === 1) return candidatos[0];
  if (candidatos.length === 0) {
    const disponibles = valoresUnicos(instances, campo);
    throw new Error(`No encontre "${valorPedido}" en "${campo}". Valores reales disponibles: ${disponibles.join(", ")}.`);
  }
  throw new Error(`"${valorPedido}" es ambiguo para "${campo}" -- podria ser: ${candidatos.join(", ")}.`);
}

// "instances" aca ya viene recortado por ventana/fecha (instanciasFiltradas filtra por
// periodo ANTES de llamar a esta funcion) -- resolver nombres contra ese subconjunto haria que
// una empresa real sin ninguna tarea en la ventana pedida (ej. cualquier consulta de un domingo)
// pareciera "no existir", el mismo bug de fondo que resolverNombre vino a arreglar. "universo"
// (default: el propio "instances", para no romper llamadas que ya pasan el dataset completo)
// es donde se resuelven los nombres; el filtro final sigue aplicandose sobre "instances".
function porEmpresaSucursalArea(instances, args, universo = instances) {
  const empresa = resolverNombre(universo, "empresa", args.empresa);
  const sucursal = resolverNombre(universo, "sucursal", args.sucursal);
  const area = resolverNombre(universo, "area", args.area);
  const responsable = resolverNombre(universo, "responsable", args.responsable);

  if (sucursal && !empresa) {
    const empresas = empresasConEsaSucursal(instances, sucursal);
    if (empresas.size > 1) {
      throw new Error(
        `Hay ${empresas.size} empresas con una sucursal llamada "${sucursal}" (${[...empresas].join(", ")}) -- especifica tambien la empresa para no mezclarlas.`
      );
    }
  }
  return instances.filter((i) => {
    if (empresa && normalizar(i.empresa) !== normalizar(empresa)) return false;
    if (sucursal && normalizar(i.sucursal) !== normalizar(sucursal)) return false;
    if (area && normalizar(i.area) !== normalizar(area)) return false;
    if (responsable && normalizar(i.responsable) !== normalizar(responsable)) return false;
    return true;
  });
}

const RANGO_POR_VENTANA = { semana: rangoSemana, quincena: rangoQuincena };

export function instanciasFiltradas(instances, args, fnFiltro = filtrarInstanciasParaVentana) {
  // "semana"/"quincena" tiene prioridad sobre mes/anio -- sin esto, una pregunta por "esta
  // semana"/"esta quincena" no tenia ningun parametro que la representara y caia en "mes" (lo
  // mas angosto disponible), mezclando todo un mes en la respuesta. Usa "fecha" como ancla del
  // dia dentro de esa semana/quincena (el propio dia si se pregunta por un dia puntual, o "hoy"
  // segun instruye el system prompt) para saber cual semana/quincena calcular.
  if (args.ventana === "semana" || args.ventana === "quincena") {
    requerirFecha(args.fecha, `ventana='${args.ventana}'`);
    const { desde, hasta } = RANGO_POR_VENTANA[args.ventana](args.fecha);
    return porEmpresaSucursalArea(filtrarInstanciasPorRango(instances, desde, hasta), args, instances);
  }
  // "fecha" (dia puntual, ej. "hoy") tiene prioridad sobre anio/mes -- sin esto, una
  // pregunta por "hoy" no tenia ningun parametro que la representara y caia siempre en el
  // default de ventana "anio" (ver mas abajo), devolviendo el acumulado del año en vez del dia.
  if (args.fecha) {
    requerirFecha(args.fecha, "filtrar por un dia puntual");
    return porEmpresaSucursalArea(filtrarInstanciasPorDia(instances, args.fecha), args, instances);
  }
  // Si no viene "mes", asumimos ventana "anio" (no "mes") -- filtrarInstanciasPorFecha compara
  // start.getUTCMonth()+1 !== mes cuando ventana es "mes", y esa comparacion es siempre true si
  // mes es undefined, así que "mes" por default sin mes filtraba TODO el dataset a cero en silencio
  // (ej. get_anomalias, que ni siquiera declara "ventana" en su tool schema).
  const ventana = args.ventana ?? (args.mes != null ? "mes" : "anio");
  const base = fnFiltro(instances, {
    ventana,
    anio: args.anio,
    mes: args.mes,
  });
  return porEmpresaSucursalArea(base, args, instances);
}

export function valoresUnicos(instances, campo) {
  return [...new Set(instances.map((i) => i[campo]).filter(Boolean))].sort();
}

// Grupos agregados (get_desglose/get_evolucion) por sucursal necesitan el mismo resguardo que
// porEmpresaSucursalArea, pero contra TODAS las sucursales del subconjunto filtrado a la vez
// (no una sola pedida por nombre) -- lanza si alguna clave del agrupamiento resultante mezclaria
// mas de una empresa.
function requerirSucursalSinAmbiguedad(instances, empresaPedida, universo = instances) {
  const empresa = resolverNombre(universo, "empresa", empresaPedida);
  if (empresa) return instances.filter((i) => normalizar(i.empresa) === normalizar(empresa));
  const ambiguas = clavesConVariasEmpresas(instances, "sucursal");
  if (ambiguas.length > 0) {
    throw new Error(
      `Hay sucursales con el mismo nombre en mas de una empresa (${ambiguas.join(", ")}) -- especifica tambien la empresa para no mezclarlas.`
    );
  }
  return instances;
}

const ESTADOS_PERIODO = new Set(["cumplida_a_tiempo", "cumplida_tarde", "en_plazo", "vencida_abierta"]);

const TOOL_DISPATCH = {
  get_cumplimiento: (instances, args) => {
    const filtradas = instanciasFiltradas(instances, args);
    return { ...calcularCumplimiento(filtradas), ...resumenEstados(filtradas) };
  },
  get_desglose: (instances, args) => {
    const filtradas = requerirSucursalSinAmbiguedad(
      instanciasFiltradas(instances, args),
      args.campo === "sucursal" ? args.empresa : undefined,
      instances
    );
    const filas = agruparYCalcular(filtradas, args.campo);
    // El conteo por estado (para las tarjetas de resumen del chat) solo se agrega cuando se
    // agrupa por sucursal -- es el unico caso que la Parte 2 del diseño necesita; los demas
    // campos (area/frecuencia/cod/responsable) mantienen el shape original de agruparYCalcular.
    if (args.campo !== "sucursal") return filas;
    return filas.map((fila) => ({
      ...fila,
      ...resumenEstados(filtradas.filter((i) => i.sucursal === fila.sucursal)),
    }));
  },
  get_atraso: (instances, args) => {
    const filtradas = requerirSucursalSinAmbiguedad(
      instanciasFiltradas(instances, args),
      args.campo === "sucursal" ? args.empresa : undefined,
      instances
    );
    return agruparYCalcularAtraso(filtradas, args.campo);
  },
  get_anomalias: (instances, args) => {
    const anomalias = anomaliasDe(instanciasFiltradas(instances, args, filtrarInstanciasPorFecha));
    const resumidas = anomalias.slice(0, 30).map(
      ({ empresa, sucursal, cod, nombre, periodo, criterio, evidencia, responsable, comentario }) =>
        ({ empresa, sucursal, cod, nombre, periodo, criterio, evidencia, responsable, comentario })
    );
    return { total: anomalias.length, anomalias: resumidas };
  },
  get_ranking_anomalias: (instances, args) => {
    const anomalias = anomaliasDe(instanciasFiltradas(instances, args, filtrarInstanciasPorFecha));
    return rankingAnomalias(anomalias, args.campo);
  },
  get_evolucion: (instances, args) => {
    // campo="sucursal" agrupa por nombre de sucursal crudo -- sin acotar antes a una empresa,
    // mezclaria en una sola fila las sucursales de igual nombre de empresas distintas (mismo
    // riesgo que en porEmpresaSucursalArea; ej. "MATRIZ" existe en 14 empresas). El modo "Por
    // Sucursal" de la pestaña Evolucion tiene el mismo requisito: solo lista sucursales de la
    // empresa ya seleccionada, nunca mezcla entre empresas.
    if (args.campo === "sucursal") {
      return tendenciaMensualComparativa(requerirSucursalSinAmbiguedad(instances, args.empresa), args.campo);
    }
    // campo="sector_lista": el mismo nombre de sector se repite entre sucursales de una misma
    // empresa (ej. "SALA VENTA" existe en casi todas las sucursales de NEOMARKET SA) -- a
    // diferencia de sucursal, no alcanza con detectar ambiguedad, hace falta exigir empresa+
    // sucursal siempre, igual que el modo "Por Sector" de la pestaña Evolucion (solo lista los
    // sectores de UNA sucursal puntual, nunca los mezcla entre sucursales).
    if (args.campo === "sector_lista") {
      if (!args.empresa || !args.sucursal) {
        throw new Error("Para evolucion por sector hace falta indicar tambien 'empresa' y 'sucursal'.");
      }
      const empresa = resolverNombre(instances, "empresa", args.empresa);
      const sucursal = resolverNombre(instances, "sucursal", args.sucursal);
      const base = instances.filter(
        (i) => normalizar(i.empresa) === normalizar(empresa) && normalizar(i.sucursal) === normalizar(sucursal)
      );
      return tendenciaMensualComparativa(base, args.campo);
    }
    // campo="empresa" o "cod": sin restriccion adicional, mismo criterio que get_desglose/
    // get_atraso con campo="cod" (no exigen sucursal/empresa tampoco).
    return tendenciaMensualComparativa(instances, args.campo);
  },
  listar_instancias: (instances, args) => {
    const filtradas = instanciasFiltradas(instances, args)
      .map((i) => ({
        empresa: i.empresa,
        sucursal: i.sucursal,
        sector: i.sector_lista,
        cod: i.cod,
        nombre: i.nombre,
        periodo: i.periodo,
        area: i.area,
        frecuencia: i.frecuencia,
        responsable: i.responsable,
        comentario: i.comentario,
        estado: estadoPeriodo(i),
        diasAtraso: diasAtraso(i),
      }))
      .filter((i) => !args.estado || i.estado === args.estado);
    return { total: filtradas.length, tareas: filtradas.slice(0, 30) };
  },
  get_historico: (instances, args, historico) => {
    // Resuelve contra "historico", no contra "instances" -- get_historico es un dato
    // deliberadamente desacoplado del snapshot de tareas vivas (ver test de mas abajo).
    const empresa = resolverNombre(historico, "empresa", args.empresa);
    const sucursal = resolverNombre(historico, "sucursal", args.sucursal);
    const filtrado = filtrarHistoricoPorFecha(historico, { anio: args.anio, mes: args.mes }).filter((h) => {
      if (empresa && normalizar(h.empresa) !== normalizar(empresa)) return false;
      if (sucursal && normalizar(h.sucursal) !== normalizar(sucursal)) return false;
      return true;
    });
    return { total: filtrado.length, registros: filtrado.slice(0, 30) };
  },
  listar_valores: (instances, args) => {
    if (args.campo === "sucursal" && args.empresa) {
      const empresa = resolverNombre(instances, "empresa", args.empresa);
      return sucursalesDeEmpresa(instances, empresa);
    }
    return valoresUnicos(instances, args.campo);
  },
};

export function ejecutarTool(instances, name, args, historico = []) {
  const fn = TOOL_DISPATCH[name];
  if (!fn) return { error: `Tool desconocida: ${name}` };
  try {
    return fn(instances, args ?? {}, historico);
  } catch (e) {
    return { error: `No se pudo ejecutar ${name}: ${e.message}` };
  }
}

const MAX_VUELTAS = 6;
let chatHistory = [];
let getInstances = () => [];
let getHistorico = () => [];

function aplicarNegrita(texto) {
  return texto.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}

// Renderer de Markdown minimo y seguro: escapa TODO el texto primero (nunca al reves), y
// solo despues envuelve el resultado ya escapado en las etiquetas que controlamos (<strong>,
// <li>, <p>, <br>) -- sin libreria nueva, alcanza con lo que el system prompt ya genera
// (negrita, listas, parrafos). Sin soporte de links/tablas/codigo a proposito (CLAUDE.md).
export function markdownLiteAHtml(texto) {
  const escapado = escapeHtml(texto);
  return escapado
    .split(/\n{2,}/)
    .map((bloque) => {
      const lineas = bloque.split("\n");
      if (lineas.every((l) => /^\d+\.\s/.test(l.trim()))) {
        return `<ol>${lineas.map((l) => {
          const trimmed = l.trim();
          return `<li>${aplicarNegrita(trimmed.replace(/^\d+\.\s/, ""))}</li>`;
        }).join("")}</ol>`;
      }
      if (lineas.every((l) => /^[-*]\s/.test(l.trim()))) {
        return `<ul>${lineas.map((l) => {
          const trimmed = l.trim();
          return `<li>${aplicarNegrita(trimmed.replace(/^[-*]\s/, ""))}</li>`;
        }).join("")}</ul>`;
      }
      return `<p>${lineas.map(aplicarNegrita).join("<br>")}</p>`;
    })
    .join("");
}

function etiquetaResumen(args) {
  const partes = [args.empresa, args.sucursal].filter(Boolean);
  if (args.ventana === "semana" && args.fecha) partes.push(`semana del ${args.fecha}`);
  else if (args.ventana === "quincena" && args.fecha) partes.push(`quincena del ${args.fecha}`);
  else if (args.fecha) partes.push(args.fecha);
  else if (args.mes != null && args.anio != null) partes.push(`${args.mes}/${args.anio}`);
  else if (args.anio != null) partes.push(String(args.anio));
  return partes.length ? partes.join(" — ") : "Resultado";
}

// Las tarjetas de resumen las construye el codigo, nunca el modelo de IA -- un LLM no puede
// garantizar un formato visual exacto en texto libre (la primera version de este chat mandaba
// una lista cruda en vez de un resumen). Solo get_cumplimiento y get_desglose(sucursal) mapean
// limpio a "conteo por estado agrupado"; el resto de las tools sigue mostrandose como texto.
export function construirTarjetaResumen(nombreTool, args, resultado) {
  if (!resultado || resultado.error) return null;
  if (nombreTool === "get_cumplimiento") {
    return { filas: [{ etiqueta: etiquetaResumen(args), counts: resultado }] };
  }
  if (nombreTool === "get_desglose" && args?.campo === "sucursal") {
    if (!resultado.length) return null;
    return { filas: resultado.map((r) => ({ etiqueta: r.sucursal, counts: r })) };
  }
  return null;
}

const ESTADO_ORDEN = ["cumplida_a_tiempo", "cumplida_tarde", "en_plazo", "vencida_abierta"];
const ESTADO_LABEL = {
  cumplida_a_tiempo: "cumplida a tiempo",
  cumplida_tarde: "cumplida tarde",
  en_plazo: "en plazo",
  vencida_abierta: "vencida",
};

export function tarjetaResumenAHtml(tarjeta) {
  if (!tarjeta || !tarjeta.filas.length) return "";
  const filasHtml = tarjeta.filas.map((fila) => {
    const chips = ESTADO_ORDEN
      .filter((estado) => (fila.counts[estado] ?? 0) > 0)
      .map((estado) => `<span class="chat-chip-estado badge-${estado}">${fila.counts[estado]} ${ESTADO_LABEL[estado]}</span>`)
      .join("");
    const contenidoChips = chips || `<span class="chat-chip-estado badge-sin_datos">sin tareas</span>`;
    return `<div class="chat-tarjeta-fila"><span class="chat-tarjeta-etiqueta">${escapeHtml(fila.etiqueta)}</span>${contenidoChips}</div>`;
  }).join("");
  return `<div class="chat-tarjeta-resumen">${filasHtml}</div>`;
}

function widgetEls() {
  return {
    burbuja: document.getElementById("chat-burbuja"),
    panel: document.getElementById("chat-panel"),
    cerrar: document.getElementById("chat-cerrar"),
    mensajes: document.getElementById("chat-mensajes"),
    form: document.getElementById("chat-form"),
    input: document.getElementById("chat-input"),
  };
}

function renderMensaje(rol, texto) {
  const { mensajes } = widgetEls();
  const div = document.createElement("div");
  div.className = `chat-mensaje chat-mensaje--${rol}`;
  div.innerHTML = markdownLiteAHtml(texto);
  mensajes.appendChild(div);
  mensajes.scrollTop = mensajes.scrollHeight;
  return div;
}

function renderTarjeta(tarjeta) {
  const { mensajes } = widgetEls();
  const div = document.createElement("div");
  div.className = "chat-mensaje chat-mensaje--asistente chat-mensaje--tarjeta";
  div.innerHTML = tarjetaResumenAHtml(tarjeta);
  mensajes.appendChild(div);
  mensajes.scrollTop = mensajes.scrollHeight;
}

function extraerTexto(parts) {
  return parts.filter((p) => p.text).map((p) => p.text).join("\n");
}

async function enviarPregunta(textoUsuario) {
  chatHistory.push({ role: "user", parts: [{ text: textoUsuario }] });
  renderMensaje("usuario", textoUsuario);
  const cargando = renderMensaje("cargando", "Pensando…");

  let ultimaTarjeta = null;
  let vueltas = 0;
  while (vueltas < MAX_VUELTAS) {
    let data;
    try {
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: chatHistory }),
      });
      data = await resp.json();
    } catch {
      cargando.remove();
      renderMensaje("asistente", "No pude responder, proba de nuevo en un momento.");
      return;
    }

    const parts = data.parts || [];
    chatHistory.push({ role: "model", parts });
    const functionCall = parts.find((p) => p.functionCall)?.functionCall;

    if (!functionCall) {
      cargando.remove();
      if (ultimaTarjeta) renderTarjeta(ultimaTarjeta);
      renderMensaje("asistente", extraerTexto(parts) || "No pude responder, proba reformular la pregunta.");
      return;
    }

    const resultado = ejecutarTool(getInstances(), functionCall.name, functionCall.args || {}, getHistorico());
    const tarjeta = construirTarjetaResumen(functionCall.name, functionCall.args || {}, resultado);
    if (tarjeta) ultimaTarjeta = tarjeta;
    chatHistory.push({
      role: "user",
      parts: [{ functionResponse: { name: functionCall.name, response: { result: resultado } } }],
    });
    vueltas++;
  }
  cargando.remove();
  renderMensaje("asistente", "No pude completar la respuesta, proba reformular la pregunta.");
}

function abrirPanel(panel, burbuja, input) {
  panel.hidden = false;
  requestAnimationFrame(() => panel.classList.add("chat-panel--visible"));
  burbuja.setAttribute("aria-expanded", "true");
  input.focus();
}

function cerrarPanel(panel, burbuja) {
  panel.classList.remove("chat-panel--visible");
  burbuja.setAttribute("aria-expanded", "false");
  const ocultar = () => { panel.hidden = true; };
  panel.addEventListener("transitionend", ocultar, { once: true });
  // Respaldo si prefers-reduced-motion desactiva la transicion (sin eso, "transitionend" nunca
  // dispara y el panel quedaria invisible pero presente en el DOM en vez de display:none).
  setTimeout(ocultar, 200);
}

export function initChat(obtenerInstances, obtenerHistorico = () => []) {
  getInstances = obtenerInstances;
  getHistorico = obtenerHistorico;
  const { burbuja, panel, cerrar, form, input } = widgetEls();
  burbuja.addEventListener("click", () => {
    if (panel.hidden) abrirPanel(panel, burbuja, input);
    else cerrarPanel(panel, burbuja);
  });
  cerrar.addEventListener("click", () => cerrarPanel(panel, burbuja));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const texto = input.value.trim();
    if (!texto) return;
    input.value = "";
    enviarPregunta(texto);
  });
}
