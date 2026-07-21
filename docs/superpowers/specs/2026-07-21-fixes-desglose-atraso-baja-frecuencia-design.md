# Fixes: frecuencia en desglose por sucursal, días de atraso, y S/necesidad en baja frecuencia

Fecha: 2026-07-21

## Contexto

Tres bugs detectados por el usuario tras el uso real del Panel de Control, todos confirmados contra datos reales de ClickUp (verificación de solo lectura, sin modificar nada):

1. En la tabla "Por Código de Tarea" del Desglose, el detalle expandible por sucursal (agregado en commits recientes: `8c41663`, `83becea`, `6256b27`) muestra la misma frecuencia para todas las sucursales de una tarea, aunque en el Excel difiera por sucursal (ej. Tarea 138: algunas sucursales son Diario, otras Semanal — confirmado en ClickUp real).
2. El chip "N con atraso" (Resumen) y la columna "Días de atraso" (Desglose) muestran sistemáticamente 0/— aunque existan tareas vencidas y sin cerrar en ClickUp en este momento (confirmado en ClickUp real: varias instancias de la Tarea 138 vencidas hace ~17hs, aún abiertas).
3. La sección "Tareas de baja frecuencia" de la pestaña Resumen incluye las tareas de frecuencia `S/necesidad` junto con Trimestral/Semestral/Anual, sin ninguna forma de distinguirlas. El usuario quiere que `S/necesidad` no aparezca ahí.

## Bug 1 — Frecuencia incorrecta por sucursal

**Causa raíz:** `generar_snapshot_panel.py:217` arma `excel_lookup` con la clave `(empresa, cod)`:

```python
excel_lookup = {(t["empresa"], t["cod"]): t for t in all_tasks}
```

El Excel tiene una fila por `(empresa, cod, sucursal)` — si dos sucursales comparten el mismo `cod` con `frecuencia` (o `tipo`/`area`) distintos, la última fila procesada pisa a las anteriores en el dict. `instance_to_dict` (línea 87) resuelve `excel_def` con esa misma clave incompleta, así que todas las instancias de un `cod` reciben los datos de una sola sucursal del Excel, sin importar la sucursal real de la instancia.

El código de agregación en el frontend (`panel/js/metrics.js`, `desglosePorSucursal`) ya agrupa correctamente por `(cod, sucursal)` — el problema es que el dato ya llega "aplanado" incorrectamente desde el snapshot, antes de llegar al cliente.

**Fix:** cambiar la clave del lookup a `(empresa, cod, sucursal)` en los 3 puntos donde se usa en `generar_snapshot_panel.py`:
- Construcción del lookup (línea 217): `{(t["empresa"], t["cod"], t["sucursal"]): t for t in all_tasks}`.
- Chequeo de código reconocido en `fetch_instances` (línea 148): incluir `sucursal` (ya disponible en ese scope) en la clave de búsqueda.
- Resolución de `excel_def` en `instance_to_dict` (línea 87): recibir/usar `sucursal` en la clave.

Efecto: `tipo`, `area` y `frecuencia` de cada instancia pasan a resolverse por su sucursal real, no por la última fila del Excel para ese código.

## Bug 2 — Días de atraso no se muestra

**Causa raíz:** `panel/js/metrics.js:124-138`:

```js
export function diasAtraso(instance, now = new Date()) {
  if (!instance.due_date) return null;
  const due = new Date(instance.due_date);
  const referencia = instance.date_closed ? new Date(instance.date_closed) : now;
  const dias = Math.floor((referencia.getTime() - due.getTime()) / 86400000);
  return Math.max(0, dias);
}

export function atrasoAgregado(instances, now = new Date()) {
  const atrasos = instances.map((i) => diasAtraso(i, now)).filter((d) => d !== null && d > 0);
  ...
}
```

`Math.floor` trunca cualquier atraso de menos de 24 horas a `0`, y `atrasoAgregado` solo cuenta valores `> 0`. Como las tareas vencen a las 23:59:59 del día y el auditor normalmente las cierra al día siguiente, la mayoría de las instancias vencidas están, en el momento de consultar el panel, en esa ventana de menos de 24 horas — por eso el chip y la columna dan sistemáticamente 0/—, no porque no haya atraso real sino porque el cálculo lo descarta justo en el caso más común. Confirmado con datos reales: varias instancias de la Tarea 138 vencidas ~17hs (menos de 1 día) quedan invisibles con la lógica actual.

**Fix:** en `diasAtraso`, tratar como "con atraso" cualquier instancia cuyo `due_date` ya pasó (sin exigir un día completo transcurrido), usando `Math.ceil` en vez de `Math.floor` para que cualquier atraso positivo cuente como mínimo 1 día. Devolver `null` cuando todavía no está vencida en vez de `0`, para no depender de un filtro `> 0` aparte:

```js
export function diasAtraso(instance, now = new Date()) {
  if (!instance.due_date) return null;
  const due = new Date(instance.due_date);
  const referencia = instance.date_closed ? new Date(instance.date_closed) : now;
  const ms = referencia.getTime() - due.getTime();
  if (ms <= 0) return null;
  return Math.ceil(ms / 86400000);
}

export function atrasoAgregado(instances, now = new Date()) {
  const atrasos = instances.map((i) => diasAtraso(i, now)).filter((d) => d !== null);
  ...
}
```

Esto corrige tanto el conteo (`cantidad`) como el promedio (`promedioDias`), y no requiere cambios en `agruparYCalcularAtraso`, `desglosePorSucursal`, ni en el render (ya consumen el resultado de estas funciones).

## Bug 3 — S/necesidad no debe aparecer en "Tareas de baja frecuencia"

**Causa raíz:** `panel/js/metrics.js:72-73`:

```js
const FRECUENCIAS_BAJA_MES = new Set(["Trimestral", "Semestral", "Anual", "S/necesidad"]);
const FRECUENCIAS_BAJA_ANIO = new Set(["S/necesidad"]);
```

En la ventana "mes", `S/necesidad` se mezcla con Trimestral/Semestral/Anual en el mismo kanban de Resumen, sin ninguna forma de distinguirlas. En la ventana "año completo", la sección hoy muestra únicamente `S/necesidad` (porque Trimestral/Semestral/Anual ya entran al % normal en esa ventana).

**Fix:** quitar `"S/necesidad"` de ambos sets:

```js
const FRECUENCIAS_BAJA_MES = new Set(["Trimestral", "Semestral", "Anual"]);
const FRECUENCIAS_BAJA_ANIO = new Set();
```

**Alcance confirmado con el usuario:** tras el fix, las tareas `S/necesidad` no aparecen en ningún lugar de las pestañas Resumen/Desglose (ni en el % de cumplimiento — ya las excluía — ni en la sección de baja frecuencia). Esto **no afecta** la pestaña Anomalías: `renderAnomalias` (`panel/js/render.js:205`) usa `filtrarInstanciasPorFecha`, que no filtra por frecuencia, por lo que una tarea `S/necesidad` con una anomalía cargada sigue apareciendo ahí exactamente igual que hoy (comportamiento fijado el 2026-07-20 para el caso Tarea 100 BOX ARATIRI, documentado en CLAUDE.md).

En la ventana "año completo", con `FRECUENCIAS_BAJA_ANIO` vacío, la sección "Tareas de baja frecuencia" mostrará siempre "No hay tareas para esta selección" — comportamiento esperado y consistente, ya que en esa ventana no queda ninguna frecuencia que deba vivir ahí aparte del % normal.

## Testing

Los tres fixes tienen cobertura de tests existente que hay que actualizar/extender:
- `tests/` (Python) — o un test nuevo si no existe cobertura para `generar_snapshot_panel.py` — debe verificar que dos filas del Excel con mismo `(empresa, cod)` pero distinta `sucursal` y `frecuencia` producen instancias con la frecuencia correcta por sucursal.
- `panel/js/metrics.test.js` — actualizar los tests de `diasAtraso`/`atrasoAgregado` para cubrir el caso "vencida hace menos de 24hs debe contar como atraso (mínimo 1 día)", y actualizar/agregar tests de `tareasBajaFrecuencia` confirmando que `S/necesidad` queda excluida en ambas ventanas.

No se tocan `desglosePorSucursal`, `agruparYCalcularAtraso`, `anomaliasDe`, `renderAnomalias`, ni ningún archivo de export/CSV — quedan fuera de alcance de este fix.
