# Descarga CSV en el Panel de Control — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agregar un botón "Descargar CSV" al dashboard del Panel de Control que genere, en el navegador, un CSV equivalente al que produce `exportar_tareas.py` desde la terminal.

**Architecture:** El CSV se arma 100% en el navegador a partir del snapshot que el panel ya tiene cargado en memoria (`state.snapshot.instances`) — sin endpoint nuevo, sin tocar ClickUp en vivo. Para que el CSV tenga las mismas columnas que el script, primero se agregan 3 campos al snapshot (`tipo`, `comentario`, `date_updated`) en `generar_snapshot_panel.py`. Luego un módulo nuevo `panel/js/export.js` transforma las instancias a texto CSV (columnas fijas + pares dinámicos Criterio N/Evidencia N), y un botón en `panel/index.html` dispara la descarga vía Blob.

**Tech Stack:** Python 3.11 (backend, `generar_snapshot_panel.py`, pytest), JavaScript ES modules sin frameworks (`panel/js/`, `node --test` como runner de tests).

## Global Constraints

- El CSV descargado debe ser un reporte completo, sin aplicar ningún filtro de pantalla (empresa/sucursal/ventana) — mismo alcance que `exportar_tareas.py`.
- No se agrega ningún endpoint nuevo en `panel/api/` ni ninguna env var nueva en Vercel.
- El nombre del campo nuevo del snapshot para el comentario es `comentario` (singular) — `panel/js/render.js:242` ya lee `a.comentario` esperando ese nombre exacto; usar `comentarios` (plural) rompería esa lectura existente sin que ningún test lo detecte (no hay instancia con ese campo poblado todavía).
- Encoding del CSV: BOM UTF-8 al inicio del string (paridad con `encoding="utf-8-sig"` de `exportar_tareas.py`), para que Excel abra el archivo con acentos correctos.
- Las fechas del CSV van en horario Paraguay (`America/Asuncion`, UTC-3 fijo) con formato `YYYY-MM-DD HH:mm`, igual que `exportar_tareas.py::_format_epoch_ms`.

---

### Task 1: Snapshot — agregar campos `tipo`, `comentario`, `date_updated`

**Files:**
- Modify: `generar_snapshot_panel.py:24` (import), `generar_snapshot_panel.py:81-105` (`instance_to_dict`)
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Consumes: `_custom_field_value(task: dict, field_name: str) -> str` (ya existe en `exportar_tareas.py`, hoy no importada en `generar_snapshot_panel.py`).
- Produces: `instance_to_dict(...)` ahora incluye 3 keys nuevas en el dict que retorna: `"tipo"` (str), `"comentario"` (str), `"date_updated"` (str ISO-8601 o `None`). Las tareas 2 y 3 de este plan leen estas 3 keys por nombre exacto desde `state.snapshot.instances[i]` en el frontend.

- [ ] **Step 1: Escribir los tests que fallan**

Abrir `tests/test_generar_snapshot_panel.py`. Reemplazar `_excel_lookup_fixture` (línea 94-95) para incluir `tipo`:

```python
def _excel_lookup_fixture():
    return {("APOLO IMPORT SA", 12): {"tipo": "Preventivo", "area": "TESORERÍA", "frecuencia": "Diario"}}
```

Agregar una línea de assert dentro de `test_instance_to_dict_extracts_all_fields` (después de la línea `assert row["frecuencia"] == "Diario"`):

```python
    assert row["tipo"] == "Preventivo"
```

Agregar una línea de assert dentro de `test_instance_to_dict_missing_excel_lookup_leaves_area_frecuencia_blank` (después de `assert row["frecuencia"] == ""`):

```python
    assert row["tipo"] == ""
```

Agregar 4 tests nuevos al final del archivo (después de `test_instance_to_dict_responsable_joins_multiple_emails`, antes de `_mock_client_basico`):

```python
def test_instance_to_dict_includes_comentario_custom_field():
    tarea = _tarea_fixture()
    tarea["custom_fields"].append({"name": "6 COMENTARIOS", "value": "Revisar la próxima semana"})
    row = instance_to_dict(
        tarea, empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["comentario"] == "Revisar la próxima semana"


def test_instance_to_dict_comentario_empty_string_when_field_absent():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["comentario"] == ""


def test_instance_to_dict_includes_date_updated():
    tarea = _tarea_fixture()
    tarea["date_updated"] = "1784100000000"
    row = instance_to_dict(
        tarea, empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["date_updated"] == _epoch_ms_to_iso("1784100000000")


def test_instance_to_dict_date_updated_none_when_absent():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["date_updated"] is None
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: FAIL — `KeyError: 'tipo'` (y luego `'comentario'`, `'date_updated'` una vez corregido el primero) en las funciones que acaban de agregarse.

- [ ] **Step 3: Implementar**

En `generar_snapshot_panel.py:24`, cambiar el import:

```python
from exportar_tareas import parse_checklist_item, parse_task_name, _dropdown_option_name, _custom_field_value
```

En `generar_snapshot_panel.py`, reemplazar la función `instance_to_dict` completa (líneas 81-105) por:

```python
def instance_to_dict(task: dict, empresa: str, sucursal: str, container_name: str,
                      excel_lookup: dict) -> dict:
    """Convierte una instancia de tarea (período) a un diccionario de fila
    para el snapshot del panel. Reusa parse_task_name, _dropdown_option_name
    y _custom_field_value de exportar_tareas."""
    cod, nombre, periodo = parse_task_name(task["name"])
    excel_def = excel_lookup.get((empresa, int(cod)), {})
    resultado_field = next((f for f in task.get("custom_fields", []) if f["name"] == "5 RESULTADO"), None)
    return {
        "empresa": empresa,
        "sucursal": sucursal,
        "sector_lista": container_name,
        "cod": int(cod),
        "nombre": nombre,
        "tipo": excel_def.get("tipo", ""),
        "area": excel_def.get("area", ""),
        "frecuencia": excel_def.get("frecuencia", ""),
        "periodo": periodo,
        "start_date": _epoch_ms_to_iso(task.get("start_date")),
        "due_date": _epoch_ms_to_iso(task.get("due_date")),
        "status_type": task.get("status", {}).get("type", ""),
        "date_closed": _epoch_ms_to_iso(task.get("date_closed")),
        "date_updated": _epoch_ms_to_iso(task.get("date_updated")),
        "resultado": _dropdown_option_name(resultado_field) if resultado_field else "",
        "comentario": _custom_field_value(task, "6 COMENTARIOS"),
        "responsable": ", ".join(a["email"] for a in task.get("assignees", []) if a.get("email")),
        "criterios": checklist_criterios(task),
    }
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: PASS (todos, incluidos los 6 modificados/nuevos)

- [ ] **Step 5: Correr toda la suite para descartar regresiones**

Run: `python -m pytest tests/ -q`
Expected: PASS, mismo número de tests que antes + 4 nuevos, 0 failures

- [ ] **Step 6: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "feat: agregar tipo/comentario/date_updated al snapshot del panel"
```

---

### Task 2: Módulo `panel/js/export.js` — armado del CSV

**Files:**
- Create: `panel/js/export.js`
- Test: `panel/js/export.test.js`

**Interfaces:**
- Consumes: `formatEvidencia(valor) -> string` desde `panel/js/charts.js` (ya existe, ver `charts.js:13-17`). Consume instancias con la forma que produce `instance_to_dict` de la Task 1: `{ empresa, sucursal, sector_lista, cod, nombre, tipo, area, frecuencia, periodo, start_date, due_date, status_type, date_closed, date_updated, resultado, comentario, responsable, criterios: [{criterio, resuelto, evidencia}] }`.
- Produces: `instanciasACsv(instancias: array) -> string` (texto CSV completo, con BOM) y `descargarCsv(nombreArchivo: string, contenido: string) -> void` y `nombreArchivoReporte(fecha?: Date) -> string`. La Task 3 llama a estas tres funciones exactamente con estos nombres.

- [ ] **Step 1: Escribir el archivo de tests (falla porque `export.js` no existe todavía)**

Crear `panel/js/export.test.js`:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { instanciaAFila, instanciasACsv, nombreArchivoReporte, COLUMNAS_FIJAS } from "./export.js";

function instanciaBase(overrides = {}) {
  return {
    empresa: "NEOMARKET SA",
    sucursal: "BOX ABASTO",
    sector_lista: "CAMARAS",
    cod: 138,
    nombre: "Control de planilla de temperatura",
    tipo: "Preventivo",
    area: "CALIDAD",
    frecuencia: "Diario",
    periodo: "2026-07-21",
    start_date: "2026-07-21T03:00:00+00:00",
    due_date: "2026-07-22T02:59:59+00:00",
    status_type: "closed",
    date_closed: "2026-07-21T13:05:00+00:00",
    date_updated: "2026-07-21T13:05:00+00:00",
    resultado: "CON ANOMALÍAS",
    comentario: "Revisar el sensor 3",
    responsable: "auditor1@apolo.com.py",
    criterios: [
      { criterio: "Temperatura dentro de rango", resuelto: true, evidencia: 2 },
      { criterio: "Sin anomalías", resuelto: false, evidencia: null },
    ],
    ...overrides,
  };
}

test("instanciaAFila: mapea las columnas fijas con los nombres de exportar_tareas.py", () => {
  const fila = instanciaAFila(instanciaBase());
  assert.equal(fila.columnas["Empresa"], "NEOMARKET SA");
  assert.equal(fila.columnas["Sucursal"], "BOX ABASTO");
  assert.equal(fila.columnas["Sector/Lista"], "CAMARAS");
  assert.equal(fila.columnas["Cod. Tarea"], "138");
  assert.equal(fila.columnas["Nombre"], "Control de planilla de temperatura");
  assert.equal(fila.columnas["Periodo"], "2026-07-21");
  assert.equal(fila.columnas["Tipo de Tarea"], "Preventivo");
  assert.equal(fila.columnas["Área de Control"], "CALIDAD");
  assert.equal(fila.columnas["Frecuencia"], "Diario");
  assert.equal(fila.columnas["Resultado"], "CON ANOMALÍAS");
  assert.equal(fila.columnas["Comentarios"], "Revisar el sensor 3");
  assert.equal(fila.columnas["Responsable(s)"], "auditor1@apolo.com.py");
});

test("instanciaAFila: Status traduce status_type al texto en español", () => {
  assert.equal(instanciaAFila(instanciaBase({ status_type: "open" })).columnas["Status"], "PENDIENTE");
  assert.equal(instanciaAFila(instanciaBase({ status_type: "custom" })).columnas["Status"], "EN EJECUCIÓN");
  assert.equal(instanciaAFila(instanciaBase({ status_type: "closed" })).columnas["Status"], "EJECUTADO");
});

test("instanciaAFila: formatea Fecha Inicio/Vencimiento en horario Paraguay", () => {
  const fila = instanciaAFila(instanciaBase());
  assert.equal(fila.columnas["Fecha Inicio"], "2026-07-21 00:00");
  assert.equal(fila.columnas["Fecha Vencimiento"], "2026-07-21 23:59");
});

test("instanciaAFila: Fecha Actualización/Cierre usa date_closed cuando existe", () => {
  const fila = instanciaAFila(instanciaBase());
  assert.equal(fila.columnas["Fecha Actualización/Cierre"], "2026-07-21 10:05");
});

test("instanciaAFila: Fecha Actualización/Cierre cae a date_updated cuando no cerró", () => {
  const fila = instanciaAFila(instanciaBase({ date_closed: null, date_updated: "2026-07-21T15:30:00+00:00" }));
  assert.equal(fila.columnas["Fecha Actualización/Cierre"], "2026-07-21 12:30");
});

test("instanciaAFila: fechas ausentes quedan como string vacio", () => {
  const fila = instanciaAFila(instanciaBase({ due_date: null, date_closed: null, date_updated: null }));
  assert.equal(fila.columnas["Fecha Vencimiento"], "");
  assert.equal(fila.columnas["Fecha Actualización/Cierre"], "");
});

test("instanciaAFila: criterios solo incluye los tildados (resuelto=true), renumerados desde 1", () => {
  const fila = instanciaAFila(instanciaBase());
  assert.equal(fila.criterios.length, 1);
  assert.equal(fila.criterios[0].criterio, "Temperatura dentro de rango");
});

test("instanciaAFila: evidencia decimal se formatea con coma", () => {
  const fila = instanciaAFila(instanciaBase({
    criterios: [{ criterio: "Peso correcto", resuelto: true, evidencia: 27.52 }],
  }));
  assert.equal(fila.criterios[0].evidencia, "27,52");
});

test("instanciasACsv: encabezado trae las columnas fijas en orden, sin columnas de criterio si nadie tildo nada", () => {
  const csv = instanciasACsv([instanciaBase({ criterios: [] })]);
  const [encabezado] = csv.replace(/^﻿/, "").split("\r\n");
  assert.equal(encabezado, COLUMNAS_FIJAS.join(","));
});

test("instanciasACsv: agrega tantos pares Criterio N/Evidencia N como el maximo entre filas", () => {
  const conDos = instanciaBase({
    criterios: [
      { criterio: "A", resuelto: true, evidencia: 1 },
      { criterio: "B", resuelto: true, evidencia: 2 },
    ],
  });
  const conUno = instanciaBase({ criterios: [{ criterio: "C", resuelto: true, evidencia: 3 }] });
  const csv = instanciasACsv([conDos, conUno]);
  const [encabezado, filaDos, filaUno] = csv.replace(/^﻿/, "").split("\r\n");
  assert.ok(encabezado.endsWith("Criterio 1,Evidencia 1,Criterio 2,Evidencia 2"));
  assert.ok(filaDos.endsWith("A,1,B,2"));
  assert.ok(filaUno.endsWith("C,3,,"));
});

test("instanciasACsv: antepone BOM UTF-8", () => {
  const csv = instanciasACsv([instanciaBase()]);
  assert.equal(csv[0], "﻿");
});

test("instanciasACsv: escapa celdas con coma o comillas envolviendolas en comillas dobles", () => {
  const csv = instanciasACsv([instanciaBase({ comentario: 'Falta, revisar "urgente"' })]);
  assert.ok(csv.includes('"Falta, revisar ""urgente"""'));
});

test("instanciasACsv: sanitiza celdas que empiezan con = + - @ (CSV formula injection)", () => {
  const csv = instanciasACsv([instanciaBase({ comentario: "=SUM(A1:A9)" })]);
  assert.ok(csv.includes("'=SUM(A1:A9)"));
});

test("nombreArchivoReporte: usa el formato reporte_ci_YYYY-MM-DD.csv", () => {
  assert.equal(nombreArchivoReporte(new Date(2026, 6, 21)), "reporte_ci_2026-07-21.csv");
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd panel && npm test`
Expected: FAIL con `Cannot find module './export.js'` (o equivalente `ERR_MODULE_NOT_FOUND`)

- [ ] **Step 3: Implementar `panel/js/export.js`**

```javascript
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
      "Status": STATUS_LABEL[instancia.status_type] || "",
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

export function nombreArchivoReporte(fecha = new Date()) {
  const y = fecha.getFullYear();
  const m = String(fecha.getMonth() + 1).padStart(2, "0");
  const d = String(fecha.getDate()).padStart(2, "0");
  return `reporte_ci_${y}-${m}-${d}.csv`;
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
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && npm test`
Expected: PASS (todos los tests de `export.test.js`, y los de `charts.test.js`/`metrics.test.js` siguen pasando)

- [ ] **Step 5: Commit**

```bash
git add panel/js/export.js panel/js/export.test.js
git commit -m "feat: agregar armado de CSV del reporte en panel/js/export.js"
```

---

### Task 3: Botón "Descargar CSV" en el dashboard

**Files:**
- Modify: `panel/index.html:23-32` (`#global-bar`)
- Modify: `panel/js/app.js:184-201` (`iniciarDashboard`), agregar wiring del botón
- Modify: `panel/styles.css` (agregar estilo `.btn-descarga`, cerca de la regla `#global-bar select` en la línea 106)

**Interfaces:**
- Consumes: `instanciasACsv`, `descargarCsv`, `nombreArchivoReporte` de `panel/js/export.js` (Task 2).

- [ ] **Step 1: Agregar el botón al HTML**

En `panel/index.html`, dentro de `<header id="global-bar">`, agregar el botón justo antes del `<span id="ultima-actualizacion">` (línea 31):

```html
      <button type="button" id="btn-descargar-csv" class="btn-descarga" disabled>Descargar CSV</button>
      <span id="ultima-actualizacion" aria-live="polite"></span>
```

- [ ] **Step 2: Agregar el estilo del botón**

En `panel/styles.css`, después de la línea `#global-bar select { ... }` (línea 106), agregar:

```css
.btn-descarga {
  padding: 6px 12px; border: 1px solid var(--color-borde); border-radius: 6px;
  background: var(--color-acento); color: var(--color-acento-texto); cursor: pointer;
}
.btn-descarga:disabled { opacity: 0.5; cursor: not-allowed; }
```

- [ ] **Step 3: Wirear el botón en `app.js`**

En `panel/js/app.js`, agregar el import al principio del archivo (línea 2, junto al import existente):

```javascript
import { renderResumen, renderDesglose, renderAnomalias } from "./render.js";
import { instanciasACsv, descargarCsv, nombreArchivoReporte } from "./export.js";
```

Agregar una función nueva, después de `mostrarUltimaActualizacion` (después de la línea 64):

```javascript
function descargarReporteCsv() {
  descargarCsv(nombreArchivoReporte(), instanciasACsv(state.snapshot.instances));
}
```

En `iniciarDashboard` (línea 184-201), habilitar el botón una vez que el snapshot cargó. Reemplazar la línea `state.snapshot = await cargarSnapshot();` por:

```javascript
  state.snapshot = await cargarSnapshot();
  document.getElementById("btn-descargar-csv").disabled = false;
```

Y agregar el wiring del click, dentro de `wireFiltros()` (después de la línea `for (const btn of document.querySelectorAll("#tabs button")) { ... }`, línea 118-120):

```javascript
  document.getElementById("btn-descargar-csv").addEventListener("click", descargarReporteCsv);
```

- [ ] **Step 4: Correr la suite de JS para descartar regresiones**

Run: `cd panel && npm test`
Expected: PASS (el wiring de DOM no tiene test automatizado — mismo patrón que el resto de `app.js`, que tampoco tiene test file — pero no debe romper nada de `export.js`/`charts.js`/`metrics.js`)

- [ ] **Step 5: Verificación manual**

Si hay Vercel CLI disponible (`vercel dev` desde `panel/`, con `.env` cargado con `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`/`PANEL_PASSWORD`/`PANEL_SESSION_SECRET`): iniciar sesión en el panel, confirmar que el botón "Descargar CSV" aparece deshabilitado hasta que termina de cargar el dashboard, luego clickearlo y confirmar que descarga un archivo `reporte_ci_<fecha-de-hoy>.csv` que abre correctamente en Excel (acentos, coma decimal en Evidencia, columnas Criterio N/Evidencia N solo para las instancias con anomalías tildadas).

Si no hay Vercel CLI disponible en este entorno: dejar constancia en el mensaje de cierre de la tarea de que la verificación manual queda pendiente para quien despliegue el cambio, y confiar en la cobertura de `export.test.js` (Task 2) para la lógica de armado del CSV.

- [ ] **Step 6: Commit**

```bash
git add panel/index.html panel/js/app.js panel/styles.css
git commit -m "feat: agregar boton de descarga CSV al dashboard del Panel de Control"
```

---

## Notas para quien ejecute este plan

- Los snapshots ya publicados en Upstash no tienen `tipo`/`comentario`/`date_updated` hasta que corra de nuevo `generar_snapshot_panel.py` (cron cada 3hs, o a mano). Hasta entonces, el CSV descargado tendrá esas 3 columnas vacías para todas las filas — no es un bug, es la misma demora ya documentada en el spec.
- No se modifica `exportar_tareas.py` en ningún punto de este plan — el script de terminal sigue funcionando exactamente igual que antes.
