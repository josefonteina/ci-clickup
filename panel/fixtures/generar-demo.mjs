// panel/fixtures/generar-demo.mjs
// Genera fixtures/snapshot-demo.json -- datos sinteticos para QA visual local.
// Determinista a proposito (sin Math.random) para que dos corridas den el mismo archivo
// y un cambio visual en el panel no se confunda con un cambio de datos.
import { readFileSync, writeFileSync } from "node:fs";

const EMPRESAS = ["NEOMARKET SA", "APOLO IMPORT SA", "DUCHEFF SA", "TRENTINO SA"];
const SUCURSALES = {
  "NEOMARKET SA": ["BOX MATRIZ", "LJ MATRIZ", "BOX AHO AHO", "CD LUQUE"],
  "APOLO IMPORT SA": ["MATRIZ", "CDE", "VE"],
  "DUCHEFF SA": ["MATRIZ", "CDE"],
  "TRENTINO SA": ["MATRIZ"],
};
const SECTORES = ["SALA VENTA", "DEPOSITO", "CAJA"];
const AREAS = ["INVENTARIO", "TESORERIA", "COMPRAS", "RRHH"];
const FRECUENCIAS = ["Diario", "Semanal", "Quincenal", "Mensual", "Trimestral", "Cuatrimestral", "Semestral", "Anual", "S/necesidad"];
// Mismos ordinales que period_label() de renovar_tareas.py ("1er", "2do", "3er", "4to").
const ORDINAL = { 1: "1er", 2: "2do", 3: "3er", 4: "4to" };
const RESPONSABLES = ["José Fonteina", "María Acosta", "Luis Benítez", "Ana Villalba"];
// Criterio con caracteres que rompen HTML si no se escapan -- guard contra regresiones de escapeHtml
// Faltante/Sobrante/Incumplimiento/Vencidos llevan nombres reales del Excel para que la vista
// Magnitud de Anomalias tenga montos en Gs, casos y unidades (ver UNIDADES_EVIDENCIA abajo).
const CRITERIOS = ["Faltante", "Sobrante", "Incumplimiento de procedimientos", 'Comprobante <sin> firma & "sello"',
  "Vencidos/Prox. A vencer", "Sin anomalías"];
// Evidencia determinista y creible por unidad: Gs en multiplos de 5.000 (5 mil a 450 mil), casos
// de 1 a 4, unidades de 1 a 12.
function evidenciaDe(criterio, n) {
  if (criterio === "Faltante" || criterio === "Sobrante") return (((n * 7919) % 90) + 1) * 5000;
  if (criterio === "Vencidos/Prox. A vencer") return (n % 12) + 1;
  return (n % 4) + 1;
}

const ANIO = 2026;
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T00:00:00.000Z`;
const ultimoDia = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// Periodos por frecuencia: [start, due, etiqueta] por cada ocurrencia del mes.
function periodosDe(frecuencia, mes) {
  const fin = ultimoDia(ANIO, mes);
  const mm = String(mes).padStart(2, "0");
  switch (frecuencia) {
    case "Diario":
      return [5, 12, 19, 26].map((d) => [iso(ANIO, mes, d), iso(ANIO, mes, d), `${ANIO}-${mm}-${String(d).padStart(2, "0")}`]);
    case "Semanal":
      return [
        [iso(ANIO, mes, 1), iso(ANIO, mes, 7), `Semana ${mes * 4} ${ANIO}`],
        [iso(ANIO, mes, 15), iso(ANIO, mes, 21), `Semana ${mes * 4 + 2} ${ANIO}`],
      ];
    case "Quincenal":
      return [
        [iso(ANIO, mes, 1), iso(ANIO, mes, 15), `1ra Quincena mes ${mes} ${ANIO}`],
        [iso(ANIO, mes, 16), iso(ANIO, mes, fin), `2da Quincena mes ${mes} ${ANIO}`],
      ];
    case "Mensual":
      return [[iso(ANIO, mes, 1), iso(ANIO, mes, fin), `Mes ${mes} ${ANIO}`]];
    case "Trimestral":
      return mes % 3 === 0 ? [[iso(ANIO, mes - 2, 1), iso(ANIO, mes, fin), `${ORDINAL[mes / 3]} Trimestre ${ANIO}`]] : [];
    case "Cuatrimestral":
      return mes % 4 === 0 ? [[iso(ANIO, mes - 3, 1), iso(ANIO, mes, fin), `${ORDINAL[mes / 4]} Cuatrimestre ${ANIO}`]] : [];
    case "Semestral":
      return mes % 6 === 0 ? [[iso(ANIO, mes - 5, 1), iso(ANIO, mes, fin), `H${mes / 6} ${ANIO}`]] : [];
    case "Anual":
      return mes === 12 ? [[iso(ANIO, 1, 1), iso(ANIO, 12, 31), `Año ${ANIO}`]] : [];
    case "S/necesidad":
      return mes === 8 ? [[iso(ANIO, mes, 10), null, `${ANIO}-08-10`]] : [];
    default:
      return [];
  }
}

const instances = [];
let n = 0;
for (const empresa of EMPRESAS) {
  for (const sucursal of SUCURSALES[empresa]) {
    // 10 definiciones de tarea por sucursal: da ~2000 instancias en el anio, el orden de
    // magnitud del snapshot real, para que el QA de performance sea representativo.
    for (let i = 0; i < 10; i++) {
      const cod = 50 + i * 7;
      // Indexada por `i` y no por el contador global `n`: con 10 tareas por sucursal esto
      // garantiza que las 9 frecuencias aparezcan en el fixture. Con `n` (que crece con cada
      // instancia) la seleccion quedaba sesgada y solo salian 6 de las 9.
      const frecuencia = FRECUENCIAS[i % FRECUENCIAS.length];
      const area = AREAS[(n + i) % AREAS.length];
      const sector = SECTORES[i % SECTORES.length];
      const responsable = RESPONSABLES[(n + i) % RESPONSABLES.length];
      for (let mes = 1; mes <= 12; mes++) {
        for (const [start, due, periodo] of periodosDe(frecuencia, mes)) {
          n++;
          // Destinos ciclicos: cerrada a tiempo, cerrada tarde, NO EJECUTADO, abierta.
          const destino = n % 7;
          const cerradaATiempo = destino < 4;
          const cerradaTarde = destino === 4;
          const noEjecutado = destino === 5;
          const conAnomalia = n % 5 === 0;
          const criterio = CRITERIOS[n % CRITERIOS.length];
          instances.push({
            empresa, sucursal, sector_lista: sector,
            cod, nombre: `Control ${area.toLowerCase()} ${cod}`,
            tipo: "PREVENTIVO", area, frecuencia, periodo,
            start_date: start, due_date: due,
            status_type: cerradaATiempo || cerradaTarde ? "closed" : noEjecutado ? "done" : "open",
            status: cerradaATiempo || cerradaTarde ? "ejecutado" : noEjecutado ? "no ejecutado" : "pendiente",
            date_closed: cerradaATiempo ? start : cerradaTarde && due ? iso(ANIO, Math.min(12, mes + 1), 3) : null,
            date_updated: start,
            resultado: conAnomalia ? "CON ANOMALÍAS" : "SIN ANOMALÍAS",
            comentario: conAnomalia ? `Se detectó una diferencia relevante en el control ${cod} y se informó al encargado del sector.` : "",
            responsable,
            criterios: [
              { criterio, evidencia: conAnomalia ? evidenciaDe(criterio, n) : 0, resuelto: conAnomalia },
              { criterio: "Sin anomalías", evidencia: null, resuelto: !conAnomalia },
            ],
          });
        }
      }
    }
  }
}

// Cinco inconsistencias de carga, una por tipo de problema: sin esto la pestaña Calidad se ve
// vacia en QA local y parece rota. Los numeros no importan; que exista uno de cada si.
const plantilla = instances.find((i) => i.status_type === "closed" && i.frecuencia === "Mensual");
if (plantilla) {
  instances.push(
    { ...plantilla, cod: 901, nombre: "QA declara CON sin criterio", resultado: "CON ANOMALÍAS",
      criterios: [{ criterio: "Faltante de stock", resuelto: false, evidencia: null }] },
    { ...plantilla, cod: 902, nombre: "QA declara SIN con criterio", resultado: "SIN ANOMALÍAS",
      criterios: [{ criterio: "Faltante de stock", resuelto: true, evidencia: 12 }] },
    { ...plantilla, cod: 903, nombre: "QA cerrada sin resultado", resultado: "",
      criterios: [{ criterio: "Faltante de stock", resuelto: false, evidencia: null }] },
    { ...plantilla, cod: 904, nombre: "QA sin responsable", responsable: "",
      status_type: "open", status: "pendiente", date_closed: null },
    // Uno con evidencia y otro sin: es el caso que distingue si la fila lista todos los
    // criterios tildados o solo los que faltan.
    { ...plantilla, cod: 905, nombre: "QA anomalia sin evidencia", resultado: "CON ANOMALÍAS",
      criterios: [{ criterio: "Faltante de stock", resuelto: true, evidencia: 0 },
                  { criterio: "Vencimiento", resuelto: true, evidencia: 4 }] },
    // Dos valores imposibles (los dos casos reales de produccion): la vista Magnitud los excluye
    // de los totales y Calidad los lista como evidencia_atipica.
    { ...plantilla, cod: 906, nombre: "QA sobrante imposible", resultado: "CON ANOMALÍAS",
      criterios: [{ criterio: "Sobrante", resuelto: true, evidencia: 462149103147 }] },
    { ...plantilla, cod: 907, nombre: "QA incumplimiento imposible", resultado: "CON ANOMALÍAS",
      criterios: [{ criterio: "Incumplimiento de procedimientos", resuelto: true, evidencia: 6022889 }] },
    // Un saldo de conciliacion: Gs que NO son faltante, van solo a la tabla por criterio.
    { ...plantilla, cod: 908, nombre: "QA conciliacion con saldo", resultado: "CON ANOMALÍAS",
      criterios: [{ criterio: "Con saldo", resuelto: true, evidencia: 2484836 }] },
  );
}

// Misma forma que publica generar_snapshot_panel.py (unidades_evidencia.tabla_para_snapshot). El
// "Faltante de stock" de las QA 901-905 queda sin unidad a proposito: ejercita el aviso de
// "criterios sin unidad declarada".
const normalizar = (t) => t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase()
  .replace(/\.+$/, "").trim().replace(/procedimiento/g, "procedimientos");
const UNIDAD_CRITERIO = {
  Faltante: "gs", Sobrante: "gs", "Incumplimiento de procedimientos": "cantidad",
  'Comprobante <sin> firma & "sello"': "cantidad", "Vencidos/Prox. A vencer": "unidades", "Con saldo": "gs",
};
const grupos = Object.fromEntries(EMPRESAS.map((e) => [e, e === "NEOMARKET SA" ? "BOX" : "GRUPO APOLO"]));
const unidades = {};
for (const i of instances) {
  for (const [criterio, unidad] of Object.entries(UNIDAD_CRITERIO)) {
    unidades[`${grupos[i.empresa]}|${i.cod}|${normalizar(criterio)}`] = unidad;
  }
}

const snapshot = {
  generated_at: new Date(Date.UTC(ANIO, 7, 20, 12, 0, 0)).toISOString(),
  instances,
  unidades_evidencia: { grupos, unidades },
  // Las coordenadas reales del repo: las sucursales del fixture usan nombres del Excel real.
  sucursales_coords: JSON.parse(readFileSync(new URL("../../sucursales_coordenadas.json", import.meta.url), "utf-8")),
};
writeFileSync(new URL("./snapshot-demo.json", import.meta.url), JSON.stringify(snapshot));
console.log(`snapshot-demo.json: ${instances.length} instancias`);
