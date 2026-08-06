import {
  filtrarInstanciasParaVentana,
  filtrarInstanciasPorFecha,
  calcularCumplimiento,
  agruparYCalcular,
  anomaliasDe,
  tendenciaMensualComparativa,
} from "./metrics.js";
import { escapeHtml } from "./charts.js";

const DIACRITICOS = new RegExp(`[${String.fromCharCode(0x0300)}-${String.fromCharCode(0x036f)}]`, "g");

function normalizar(str) {
  return String(str ?? "").trim().toLowerCase().normalize("NFD").replace(DIACRITICOS, "");
}

export function instanciasFiltradas(instances, args, fnFiltro = filtrarInstanciasParaVentana) {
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
  return base.filter((i) => {
    if (args.empresa && normalizar(i.empresa) !== normalizar(args.empresa)) return false;
    if (args.sucursal && normalizar(i.sucursal) !== normalizar(args.sucursal)) return false;
    if (args.area && normalizar(i.area) !== normalizar(args.area)) return false;
    return true;
  });
}

export function valoresUnicos(instances, campo) {
  return [...new Set(instances.map((i) => i[campo]).filter(Boolean))].sort();
}

const TOOL_DISPATCH = {
  get_cumplimiento: (instances, args) => calcularCumplimiento(instanciasFiltradas(instances, args)),
  get_desglose: (instances, args) => agruparYCalcular(instanciasFiltradas(instances, args), args.campo),
  get_anomalias: (instances, args) => {
    const anomalias = anomaliasDe(instanciasFiltradas(instances, args, filtrarInstanciasPorFecha));
    const resumidas = anomalias.slice(0, 30).map(
      ({ empresa, sucursal, cod, nombre, periodo, criterio, evidencia }) =>
        ({ empresa, sucursal, cod, nombre, periodo, criterio, evidencia })
    );
    return { total: anomalias.length, anomalias: resumidas };
  },
  get_evolucion: (instances, args) => tendenciaMensualComparativa(instances, args.campo),
  listar_valores: (instances, args) => valoresUnicos(instances, args.campo),
};

export function ejecutarTool(instances, name, args) {
  const fn = TOOL_DISPATCH[name];
  if (!fn) return { error: `Tool desconocida: ${name}` };
  try {
    return fn(instances, args ?? {});
  } catch (e) {
    return { error: `No se pudo ejecutar ${name}: ${e.message}` };
  }
}

const MAX_VUELTAS = 6;
let chatHistory = [];
let getInstances = () => [];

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
  div.innerHTML = escapeHtml(texto).replace(/\n/g, "<br>");
  mensajes.appendChild(div);
  mensajes.scrollTop = mensajes.scrollHeight;
  return div;
}

function extraerTexto(parts) {
  return parts.filter((p) => p.text).map((p) => p.text).join("\n");
}

async function enviarPregunta(textoUsuario) {
  chatHistory.push({ role: "user", parts: [{ text: textoUsuario }] });
  renderMensaje("usuario", textoUsuario);
  const cargando = renderMensaje("cargando", "Pensando…");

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
      renderMensaje("asistente", extraerTexto(parts) || "No pude responder, proba reformular la pregunta.");
      return;
    }

    const resultado = ejecutarTool(getInstances(), functionCall.name, functionCall.args || {});
    chatHistory.push({
      role: "user",
      parts: [{ functionResponse: { name: functionCall.name, response: { result: resultado } } }],
    });
    vueltas++;
  }
  cargando.remove();
  renderMensaje("asistente", "No pude completar la respuesta, proba reformular la pregunta.");
}

export function initChat(obtenerInstances) {
  getInstances = obtenerInstances;
  const { burbuja, panel, cerrar, form, input } = widgetEls();
  burbuja.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    burbuja.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) input.focus();
  });
  cerrar.addEventListener("click", () => {
    panel.hidden = true;
    burbuja.setAttribute("aria-expanded", "false");
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const texto = input.value.trim();
    if (!texto) return;
    input.value = "";
    enviarPregunta(texto);
  });
}
