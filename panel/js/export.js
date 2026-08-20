// panel/js/export.js
import { formatEvidencia } from "./charts.js";

export const COLUMNAS_FIJAS = [
  "Empresa", "Sucursal", "Sector/Lista", "Cod. Tarea", "Nombre", "Periodo",
  "Tipo de Tarea", "Área de Control", "Frecuencia", "Resultado", "Comentarios",
  "Responsable(s)", "Status", "Fecha Inicio", "Fecha Vencimiento", "Fecha Actualización/Cierre",
];

const STATUS_LABEL = { open: "PENDIENTE", custom: "EN EJECUCIÓN", closed: "EJECUTADO" };

const FORMATEADOR_FECHA_PY = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Asuncion",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hour12: false,
});

function formatearFechaParaguay(iso) {
  if (!iso) return "";
  const partes = FORMATEADOR_FECHA_PY.formatToParts(new Date(iso));
  const valor = (tipo) => partes.find((p) => p.type === tipo).value;
  return `${valor("year")}-${valor("month")}-${valor("day")} ${valor("hour")}:${valor("minute")}`;
}

export function instanciaAFila(instancia) {
  const criteriosCumplidos = (instancia.criterios || []).filter((c) => c.resuelto);
  return {
    columnas: {
      "Empresa": instancia.empresa || "",
      "Sucursal": instancia.sucursal || "",
      "Sector/Lista": instancia.sector_lista || "",
      "Cod. Tarea": String(instancia.cod ?? ""),
      "Nombre": instancia.nombre || "",
      "Periodo": instancia.periodo || "",
      "Tipo de Tarea": instancia.tipo || "",
      "Área de Control": instancia.area || "",
      "Frecuencia": instancia.frecuencia || "",
      "Resultado": instancia.resultado || "",
      "Comentarios": instancia.comentario || "",
      "Responsable(s)": instancia.responsable || "",
      "Status": (instancia.status || "").toLowerCase() === "no ejecutado"
        ? "NO EJECUTADO"
        : (STATUS_LABEL[instancia.status_type] || ""),
      "Fecha Inicio": formatearFechaParaguay(instancia.start_date),
      "Fecha Vencimiento": formatearFechaParaguay(instancia.due_date),
      "Fecha Actualización/Cierre": formatearFechaParaguay(instancia.date_closed || instancia.date_updated),
    },
    criterios: criteriosCumplidos.map((c) => ({
      criterio: c.criterio || "",
      evidencia: formatEvidencia(c.evidencia),
    })),
  };
}

function sanitizarCelda(valor) {
  if (typeof valor !== "string" || valor === "") return valor;
  return /^[=+\-@\t\r]/.test(valor) ? `'${valor}` : valor;
}

function escaparCeldaCsv(valor) {
  const texto = String(valor ?? "");
  if (/[",\n\r]/.test(texto)) {
    return `"${texto.replace(/"/g, '""')}"`;
  }
  return texto;
}

export function instanciasACsv(instancias) {
  const filas = instancias.map(instanciaAFila);
  const maxCriterios = filas.reduce((max, f) => Math.max(max, f.criterios.length), 0);

  const columnasCriterios = [];
  for (let i = 1; i <= maxCriterios; i++) columnasCriterios.push(`Criterio ${i}`, `Evidencia ${i}`);
  const encabezados = [...COLUMNAS_FIJAS, ...columnasCriterios];

  const lineas = [encabezados.map(escaparCeldaCsv).join(",")];
  for (const fila of filas) {
    const celdas = COLUMNAS_FIJAS.map((col) => escaparCeldaCsv(sanitizarCelda(fila.columnas[col])));
    for (let i = 0; i < maxCriterios; i++) {
      const c = fila.criterios[i];
      celdas.push(
        escaparCeldaCsv(sanitizarCelda(c ? c.criterio : "")),
        escaparCeldaCsv(sanitizarCelda(c ? c.evidencia : "")),
      );
    }
    lineas.push(celdas.join(","));
  }

  return "﻿" + lineas.join("\r\n");
}

// Windows rechaza \ / : * ? " < > | en nombres de archivo, y este CSV se abre en Excel sobre
// Windows: un caracter de esos en el nombre de una empresa o sucursal rompe la descarga.
function normalizarParaNombre(texto) {
  return String(texto)
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/·/g, " ")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 50);
}

export function nombreArchivoReporte(fecha = new Date(), { alcance = "" } = {}) {
  const y = fecha.getFullYear();
  const m = String(fecha.getMonth() + 1).padStart(2, "0");
  const d = String(fecha.getDate()).padStart(2, "0");
  const normalizado = alcance ? normalizarParaNombre(alcance) : "";
  return `reporte_ci_${y}-${m}-${d}${normalizado ? `_${normalizado}` : ""}.csv`;
}

export function descargarCsv(nombreArchivo, contenido) {
  const blob = new Blob([contenido], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = nombreArchivo;
  document.body.appendChild(enlace);
  enlace.click();
  document.body.removeChild(enlace);
  URL.revokeObjectURL(url);
}
