# Panel de Control: botón de descarga del reporte CSV

## Contexto

`exportar_tareas.py` ya genera, corriéndolo a mano desde la terminal, un CSV con una
fila por tarea/período de todas las empresas (reporte gerencial). El Panel de Control
(`panel/`) muestra en el navegador buena parte de esos mismos datos, pero para
llevarse el reporte a Excel/Sheets hay que tener acceso a la terminal y las
credenciales de ClickUp — algo que gerencia no tiene. Se pide agregar un botón en el
dashboard que descargue ese mismo reporte en CSV, sin necesitar la terminal.

## Alcance

- **Sí** cubre: botón "Descargar CSV" en el dashboard; generación del CSV en el
  navegador a partir del snapshot que el panel ya tiene cargado; 3 campos nuevos en el
  snapshot (`tipo`, `comentarios`, `date_updated`) para que las columnas del CSV
  descargado sean equivalentes a las de `exportar_tareas.py`; tests unitarios del
  armado del CSV.
- **No** cubre: consultar ClickUp en vivo al momento de la descarga (ver "Alternativas
  descartadas"); respetar los filtros activos en pantalla (el CSV siempre es el
  reporte completo, sin filtrar); un endpoint nuevo en `panel/api/`; cambios al CSV
  que ya genera `exportar_tareas.py` desde la terminal (sigue existiendo igual, sin
  tocar); histórico de descargas o registro de quién descargó qué.

## Decisiones tomadas

1. **CSV completo, sin filtrar.** El botón siempre exporta todas las empresas,
   sucursales y períodos del snapshot — el mismo alcance que tiene hoy
   `exportar_tareas.py` al correrlo desde la terminal. No varía según los filtros de
   empresa/sucursal/ventana que estén activos en el dashboard en ese momento.
   Se decidió así por simplicidad: mezclar el alcance del CSV con la cascada de
   filtros de pantalla (empresa/sucursal → ventana/año/mes → chip de gráfico →
   búsqueda de tabla) agrega ambigüedad sobre qué filtro "cuenta" para la descarga,
   sin necesidad real declarada.
2. **Se genera en el navegador a partir del snapshot ya cargado, sin endpoint nuevo.**
   El panel ya trae `state.snapshot.instances` a memoria del browser (vía
   `GET /api/snapshot`) para armar las 3 pestañas. El botón reusa esos mismos datos.
   Alternativa descartada: un endpoint Python nuevo que consulte ClickUp en vivo al
   momento del click, para tener el dato más fresco posible. Se descartó porque
   requeriría agregar `CLICKUP_API_KEY`/`CLICKUP_TEAM_ID` como env vars de Vercel
   (hoy el panel solo tiene credenciales de Upstash y de su propia sesión), exponer
   `ci_clickup.xlsx` al deploy del panel (hoy vive solo en la raíz del repo, fuera del
   Root Directory `panel/` de Vercel), y arriesgar timeout en el plan gratuito de
   Vercel a medida que crece el volumen de tareas en el año — el mismo riesgo que
   `generar_snapshot_panel.py` ya tiene documentado y que motivó que ese script corra
   por cron en vez de on-demand. A cambio, el CSV descargado tiene la misma
   desactualización máxima que el resto del panel (~3hs, la cadencia del cron
   `panel_snapshot.yml`) — aceptable porque es la misma frescura con la que gerencia
   ya lee el dashboard.

## 1. Backend: 3 campos nuevos en el snapshot

`generar_snapshot_panel.py` → `instance_to_dict` hoy no captura 3 campos que sí tiene
el CSV de `exportar_tareas.py`. Se agregan para que el CSV armado en el navegador
tenga las mismas columnas:

- `tipo`: `excel_def.get("tipo", "")` — mismo patrón ya usado para `area`/`frecuencia`
  en la línea existente.
- `comentarios`: valor del custom field `6 COMENTARIOS` de ClickUp. Se agrega un
  helper `_custom_field_value` (mismo que ya existe en `exportar_tareas.py`) o se
  reusa por import, para no duplicar la búsqueda en `task["custom_fields"]`.
- `date_updated`: `_epoch_ms_to_iso(task.get("date_updated"))` — fallback para
  "Fecha Actualización/Cierre" cuando la tarea todavía no cerró (`date_closed` es
  `None`). `exportar_tareas.py` ya hace este fallback (`date_closed or date_updated`)
  al armar esa columna.

**Nota operativa:** estos 3 campos solo aparecen en snapshots generados *después* de
este cambio — no hay backfill retroactivo sobre el snapshot ya publicado en Upstash.
Efecto colateral positivo: `comentarios` también cierra un gap ya anotado en
`CLAUDE.md` (columna Comentario vacía en la tabla de detalle de Anomalías, porque
`instance_to_dict` no la capturaba).

## 2. Frontend: módulo `panel/js/export.js`

Un módulo nuevo, sin dependencias externas, con una función principal
`instanciasACsv(instances)` que:

1. Mapea cada instancia a una fila con las columnas fijas, en el mismo orden que
   `exportar_tareas.py::FIXED_COLUMNS`:
   `Empresa, Sucursal, Sector/Lista, Cod. Tarea, Nombre, Periodo, Tipo de Tarea,
   Área de Control, Frecuencia, Resultado, Comentarios, Responsable(s), Status,
   Fecha Inicio, Fecha Vencimiento, Fecha Actualización/Cierre`.
2. Agrega columnas dinámicas `Criterio N, Evidencia N`: por cada instancia, filtra los
   items de `criterios` con `resuelto === true`, los renumera desde 1 (mismo criterio
   que `exportar_tareas.py::task_to_row` — la numeración es sobre el subconjunto
   tildado, no la posición original del checklist). El total de columnas dinámicas del
   CSV es el máximo de criterios tildados entre todas las instancias; las filas con
   menos quedan con celdas vacías en las columnas que les faltan.
3. Serializa todo a texto CSV (comas como separador, comillas dobles cuando el valor
   contiene coma/comilla/salto de línea, mismo escapado estándar que usa `pandas.to_csv`).
4. Antepone BOM UTF-8 (`﻿`) al string final, para que Excel lo abra con acentos
   correctos sin configuración manual — paridad con el `encoding="utf-8-sig"` que ya
   usa `exportar_tareas.py`.

Un segundo función, `descargarCsv(nombre, contenido)`, crea un `Blob`, un
`URL.createObjectURL` y dispara la descarga vía un `<a download>` sintético — patrón
estándar, sin librerías. El nombre de archivo sigue la misma convención que el script:
`reporte_ci_{YYYY-MM-DD}.csv` (fecha del momento de la descarga, no la de generación
del snapshot).

### Paridad de columnas con `exportar_tareas.py`

| Columna | Origen en el snapshot | Transformación |
|---|---|---|
| Empresa / Sucursal / Sector-Lista / Cod. Tarea / Nombre / Periodo | campos directos | — |
| Tipo de Tarea / Área de Control / Frecuencia | `tipo`/`area`/`frecuencia` (nuevos/existentes) | — |
| Resultado | `resultado` | ya viene decodificado como texto (`instance_to_dict` ya usa `_dropdown_option_name`) |
| Comentarios | `comentarios` (nuevo) | — |
| Responsable(s) | `responsable` | ya viene como string unido con `", "` |
| Status | `status_type` (`open`/`custom`/`closed`) | tabla fija de 3 entradas → `PENDIENTE`/`EN EJECUCIÓN`/`EJECUTADO` (son los únicos 3 statuses que existen en el sistema, ver `clickup_api.py::STATUSES`) |
| Fecha Inicio / Fecha Vencimiento | `start_date`/`due_date` (ISO-UTC) | reformateo a `YYYY-MM-DD HH:mm` en horario Paraguay, mismo patrón `Intl.DateTimeFormat` con `timeZone: "America/Asuncion"` que ya usa `render.js` |
| Fecha Actualización/Cierre | `date_closed` con fallback a `date_updated` (nuevo) | mismo reformateo de fecha que arriba |
| Criterio N | `criterios[].criterio` (solo `resuelto === true`) | renumerado desde 1 |
| Evidencia N | `criterios[].evidencia` (número) | reformateado a string con coma decimal vía `formatEvidencia` (ya existe en `charts.js`) |

### Sanitización anti CSV-injection

Antes de serializar cada celda, se replica `_sanitize_cell` de `exportar_tareas.py`:
si el valor es un string no vacío y arranca con `=`, `+`, `-`, `@`, tab o retorno de
carro, se le antepone `'`. Esto evita que un criterio/comentario cargado con esos
caracteres se interprete como fórmula al abrir el CSV en Excel/Sheets.

## 3. UI: botón en `panel/index.html`

Un botón "Descargar CSV" en `header#global-bar`, junto a `#ultima-actualizacion` (no
dentro de ninguna pestaña — es una acción global, no depende de qué tab esté activo).
Wiring en `app.js`: `onclick` llama a `descargarCsv(..., instanciasACsv(state.snapshot.instances))`.
Si `state.snapshot` todavía no cargó (login recién hecho, fetch en curso), el botón
queda deshabilitado hasta que `iniciarDashboard()` complete — mismo estado que ya
gatea el resto de la UI del dashboard.

## 4. Testing

`panel/js/export.test.js` (mismo runner que `charts.test.js`/`metrics.test.js`), cubre:

- Mapeo de las columnas fijas para una instancia completa.
- Columnas dinámicas de criterios con distinto largo entre filas (una instancia con 3
  criterios tildados, otra con 0 — las columnas `Criterio 2/3`, `Evidencia 2/3` deben
  existir igual para la fila con menos, vacías).
- Sanitización: un criterio/comentario que arranca con `=`, `+`, `-`, `@` queda
  prefijado con `'`.
- Mapeo de los 3 valores de `status_type` a su texto en español.
- Evidencia con decimal (`27.52` → `"27,52"` en la celda).

No se agregan tests de integración de descarga real de archivo (creación de Blob/URL)
— eso queda fuera del alcance de un test unitario en jsdom/node y no aporta valor
sobre lo que ya cubre la suite existente del panel.
