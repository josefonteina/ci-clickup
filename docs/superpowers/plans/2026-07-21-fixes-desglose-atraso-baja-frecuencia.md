# Fixes: frecuencia por sucursal, días de atraso, y S/necesidad en baja frecuencia — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corregir 3 bugs confirmados del Panel de Control: (1) la frecuencia mostrada en el desglose por sucursal se resuelve globalmente por código en vez de por sucursal, (2) el chip/columna de "días de atraso" descarta cualquier atraso de menos de 24hs, y (3) las tareas `S/necesidad` aparecen mezcladas en la sección "Tareas de baja frecuencia" del Resumen.

**Architecture:** Bug 1 se corrige en el pipeline Python que genera el snapshot (`generar_snapshot_panel.py`) — el lookup de datos del Excel debe indexarse por `(empresa, cod, sucursal)` en vez de `(empresa, cod)`. Bugs 2 y 3 se corrigen en el cliente (`panel/js/metrics.js`), en las funciones puras `diasAtraso`/`atrasoAgregado` y en los sets `FRECUENCIAS_BAJA_MES`/`FRECUENCIAS_BAJA_ANIO` respectivamente. Los tres fixes son independientes entre sí y no requieren cambios en `render.js`, `charts.js`, ni en el export CSV.

**Tech Stack:** Python 3.13 + pytest (backend/snapshot generator), JavaScript ES modules + `node --test` (panel frontend, sin build step).

## Global Constraints

- Spec de referencia: `docs/superpowers/specs/2026-07-21-fixes-desglose-atraso-baja-frecuencia-design.md`.
- No modificar `desglosePorSucursal`, `agruparYCalcularAtraso`, `anomaliasDe`, `renderAnomalias`, ni ningún archivo de export/CSV — fuera de alcance.
- Tras el fix del bug 3, las tareas `S/necesidad` no deben aparecer en ningún lugar de Resumen/Desglose, pero SÍ deben seguir apareciendo en Anomalías si tienen una anomalía cargada (comportamiento ya provisto por `filtrarInstanciasPorFecha`, no tocar).
- Tests Python: correr desde la raíz del repo con `python -m pytest tests/ -v`.
- Tests JS: correr desde `panel/` con `npm test` (equivalente a `node --test js/**/*.test.js`).

---

### Task 1: Frecuencia (y tipo/área) por sucursal en el snapshot

**Files:**
- Modify: `generar_snapshot_panel.py:87, 111-123, 146-150, 217`
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Consumes: `parse_excel(path) -> list[dict]` (cada dict incluye `empresa`, `cod`, `sucursal`, `tipo`, `area`, `frecuencia` — ya provisto por `excel_parser.py`, sin cambios).
- Produces: `instance_to_dict(task, empresa, sucursal, container_name, excel_lookup) -> dict` (firma sin cambios; cambia solo cómo resuelve `excel_def` internamente). `excel_lookup` pasa a tener claves de 3 elementos `(empresa, cod, sucursal)` en vez de 2 `(empresa, cod)` — cualquier código que construya o consuma `excel_lookup` debe usar el nuevo formato de clave.

- [ ] **Step 1: Escribir el test de regresión que reproduce el bug real (Tarea 138)**

Agregar al final de `tests/test_generar_snapshot_panel.py`:

```python
def test_generate_resolves_frecuencia_per_sucursal_not_globally_by_cod(monkeypatch):
    """Regresión: dos sucursales con el mismo cod pero distinta frecuencia en el
    Excel no deben pisarse entre sí (bug real detectado en Tarea 138, donde
    todas las sucursales mostraban 'Diario' aunque algunas eran 'Semanal')."""
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")

    excel_tasks = [
        {"empresa": "NEOMARKET SA", "cod": 138, "sucursal": "BOX ABASTO",
         "tipo": "Preventivo", "area": "CALIDAD", "frecuencia": "Diario"},
        {"empresa": "NEOMARKET SA", "cod": 138, "sucursal": "LJ JACARANDA",
         "tipo": "Preventivo", "area": "CALIDAD", "frecuencia": "Semanal"},
    ]

    def fake_get_all_tasks(list_id, include_subtasks=False):
        return [
            {"id": f"cont_{list_id}", "name": "Tarea 138: Control de temperatura", "parent": None},
            {"id": f"sub_{list_id}", "name": "Tarea 138: Control de temperatura - 2026-07-21",
             "parent": f"cont_{list_id}", "start_date": "1784592000000"},   # 2026-07-21T00:00:00+00:00
        ]

    def fake_task_detail(task_id):
        return {
            "id": task_id, "name": "Tarea 138: Control de temperatura - 2026-07-21",
            "status": {"type": "open"}, "start_date": "1784592000000", "due_date": None,
            "date_closed": None, "custom_fields": [], "checklists": [],
        }

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    mock_client.get_lists.return_value = [
        {"id": "l1", "name": "BOX ABASTO"},
        {"id": "l2", "name": "LJ JACARANDA"},
    ]
    mock_client.get_all_tasks.side_effect = fake_get_all_tasks
    mock_client.get_task_detail.side_effect = fake_task_detail

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel.publish_snapshot"):
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    por_sucursal = {i["sucursal"]: i["frecuencia"] for i in snapshot["instances"]}
    assert por_sucursal == {"BOX ABASTO": "Diario", "LJ JACARANDA": "Semanal"}
```

- [ ] **Step 2: Correr el test y confirmar que falla**

Run: `python -m pytest tests/test_generar_snapshot_panel.py::test_generate_resolves_frecuencia_per_sucursal_not_globally_by_cod -v`
Expected: FAIL — con el código actual, `excel_lookup` colapsa ambas sucursales en la misma clave `("NEOMARKET SA", 138)`, así que las dos instancias terminan con la misma `frecuencia` (la de la última fila procesada, "Semanal"), y el assert `por_sucursal == {"BOX ABASTO": "Diario", "LJ JACARANDA": "Semanal"}` no se cumple.

- [ ] **Step 3: Implementar el fix — indexar excel_lookup por (empresa, cod, sucursal)**

En `generar_snapshot_panel.py`, cambiar la construcción del lookup (línea 217):

```python
    excel_lookup = {(t["empresa"], t["cod"], t["sucursal"]): t for t in all_tasks}
```

Cambiar la resolución de `excel_def` en `instance_to_dict` (línea 87):

```python
    excel_def = excel_lookup.get((empresa, int(cod), sucursal), {})
```

Cambiar el chequeo de código reconocido en `fetch_instances` (líneas 146-150):

```python
            for task_ref in subtasks:
                cod_str, _, _ = parse_task_name(task_ref["name"])
                if (empresa, int(cod_str), sucursal) not in excel_lookup:
                    print(f"  [WARN] Código {cod_str} no reconocido en el Excel ('{task_ref['name']}') para la sucursal '{sucursal}' — se omite.")
                    continue
```

Actualizar el docstring de `fetch_instances` (línea 119):

```python
        excel_lookup: dict para resolver campos de tarea por (empresa, cod, sucursal)
```

- [ ] **Step 4: Correr el test de regresión y confirmar que pasa**

Run: `python -m pytest tests/test_generar_snapshot_panel.py::test_generate_resolves_frecuencia_per_sucursal_not_globally_by_cod -v`
Expected: PASS

- [ ] **Step 5: Actualizar los tests existentes que dependían del formato de clave anterior**

En `tests/test_generar_snapshot_panel.py`, cambiar `_excel_lookup_fixture()` (línea 94-95) para usar la clave de 3 elementos:

```python
def _excel_lookup_fixture():
    return {("APOLO IMPORT SA", 12, "CDE"): {"tipo": "Preventivo", "area": "TESORERÍA", "frecuencia": "Diario"}}
```

En `test_generate_orchestrates_excel_clickup_and_publish` (línea ~344), agregar la clave `"sucursal"` que falta en `excel_tasks` (si no está, `t["sucursal"]` de la línea 217 revienta con `KeyError` al construir `excel_lookup`):

```python
    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "sucursal": "CDE", "area": "TESORERÍA", "frecuencia": "Diario"}]
```

- [ ] **Step 6: Correr toda la suite de este archivo y confirmar que todo pasa**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: PASS (todos los tests, incluidos los que usan `_excel_lookup_fixture()` y `fetch_instances`)

- [ ] **Step 7: Correr la suite completa de Python para descartar efectos colaterales**

Run: `python -m pytest tests/ -v`
Expected: PASS (ningún otro archivo de test referencia `excel_lookup` con el formato viejo — confirmado por búsqueda previa)

- [ ] **Step 8: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "fix: resolver frecuencia/tipo/area del snapshot por (empresa, cod, sucursal)

Antes, excel_lookup indexaba solo por (empresa, cod): si dos sucursales
compartian el mismo codigo de tarea con frecuencia distinta en el Excel,
la ultima fila procesada pisaba a las anteriores y todas las instancias
de ese codigo mostraban la misma frecuencia sin importar su sucursal real
(bug real detectado en Tarea 138, confirmado contra ClickUp)."
```

---

### Task 2: Días de atraso — contar desde el minuto 1, no solo días completos

**Files:**
- Modify: `panel/js/metrics.js:124-138`
- Test: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: nada nuevo — sigue leyendo `instance.due_date`, `instance.date_closed` (strings ISO, ya provistos por el snapshot).
- Produces: `diasAtraso(instance, now) -> number | null` — cambia de semántica: antes devolvía `0` tanto para "no vencida" como para "vencida hace menos de 1 día"; ahora devuelve `null` si no está vencida, y un entero `>= 1` (redondeado hacia arriba) si está vencida, sin importar cuánto tiempo exacto pasó. `atrasoAgregado(instances, now) -> {cantidad, promedioDias}` sin cambios de firma, pero ahora cuenta cualquier `diasAtraso` no nulo (antes exigía `> 0`).

- [ ] **Step 1: Escribir los tests que reproducen el bug real (atraso de menos de 24hs)**

Agregar en `panel/js/metrics.test.js`, después del bloque existente de tests de `diasAtraso` (después de la línea 220, antes de `atrasoAgregado`):

```js
test("diasAtraso: vencida hace menos de 24hs ya cuenta como atraso (minimo 1 dia)", () => {
  const inst = { due_date: "2026-07-15T23:59:59Z", date_closed: null };
  // NOW = 2026-07-16T00:00:00Z -> vencida hace apenas 1 segundo
  assert.equal(diasAtraso(inst, NOW), 1);
});
```

Agregar después del bloque existente de tests de `atrasoAgregado` (después de la línea 234, antes de `agruparYCalcularAtraso`):

```js
test("atrasoAgregado: cuenta instancias vencidas hace menos de 24hs, no solo dias completos", () => {
  const instances = [
    { due_date: "2026-07-15T23:59:59Z", date_closed: null },   // vencida hace 1 segundo
  ];
  assert.deepEqual(atrasoAgregado(instances, NOW), { cantidad: 1, promedioDias: 1 });
});
```

- [ ] **Step 2: Correr los tests nuevos y confirmar que fallan**

Run (desde `panel/`): `node --test js/metrics.test.js`
Expected: FAIL en los 2 tests nuevos — con el código actual, `Math.floor((referencia - due) / 86400000)` da `0` para un atraso de 1 segundo, y `atrasoAgregado` lo descarta por el filtro `d > 0`, dando `cantidad: 0` en vez de `1`.

- [ ] **Step 3: Actualizar los 2 tests existentes cuya semántica cambia intencionalmente**

Reemplazar (línea 202-205):

```js
test("diasAtraso: cerrada antes o en la fecha limite da 0", () => {
  const inst = { due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-09T00:00:00Z" };
  assert.equal(diasAtraso(inst, NOW), 0);
});
```

por:

```js
test("diasAtraso: cerrada antes o en la fecha limite da null (no es atraso)", () => {
  const inst = { due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-09T00:00:00Z" };
  assert.equal(diasAtraso(inst, NOW), null);
});
```

Reemplazar (línea 217-220):

```js
test("diasAtraso: abierta y no vencida da 0", () => {
  const inst = { due_date: "2026-07-20T00:00:00Z", date_closed: null };
  assert.equal(diasAtraso(inst, NOW), 0);
});
```

por:

```js
test("diasAtraso: abierta y no vencida da null (no es atraso)", () => {
  const inst = { due_date: "2026-07-20T00:00:00Z", date_closed: null };
  assert.equal(diasAtraso(inst, NOW), null);
});
```

- [ ] **Step 4: Implementar el fix en metrics.js**

Reemplazar `panel/js/metrics.js:124-138`:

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
  return {
    cantidad: atrasos.length,
    promedioDias: atrasos.length === 0 ? null : Math.round(atrasos.reduce((a, b) => a + b, 0) / atrasos.length),
  };
}
```

- [ ] **Step 5: Correr todos los tests de metrics.test.js y confirmar que pasan**

Run (desde `panel/`): `node --test js/metrics.test.js`
Expected: PASS (todos, incluidos `agruparYCalcularAtraso` y `desglosePorSucursal`, que ya esperaban `null` para el caso "cerrada antes de vencer" y valores exactos de días completos que no cambian con `Math.ceil` vs `Math.floor`)

- [ ] **Step 6: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "fix: contar atraso desde el minuto 1 en vez de exigir un dia completo

diasAtraso truncaba con Math.floor y atrasoAgregado solo contaba dias
mayores a 0 — como las tareas vencen a las 23:59:59 y el auditor
normalmente cierra al dia siguiente, la mayoria de las instancias
vencidas quedaban en la ventana de menos de 24hs y el chip/columna de
atraso mostraban sistematicamente 0 (confirmado con datos reales de
ClickUp: instancias de Tarea 138 vencidas ~17hs, invisibles en el panel)."
```

---

### Task 3: Quitar S/necesidad de "Tareas de baja frecuencia"

**Files:**
- Modify: `panel/js/metrics.js:72-73`
- Test: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: nada nuevo.
- Produces: `tareasBajaFrecuencia(instances, ventana, now) -> Array<{cod, nombre, due_date, estado}>` — misma firma; cambia el conjunto de frecuencias incluidas (ya no incluye `S/necesidad` en ninguna ventana).

- [ ] **Step 1: Actualizar los 2 tests existentes para reflejar el comportamiento deseado**

Reemplazar (línea 141-150):

```js
test("tareasBajaFrecuencia: ventana mes incluye Trimestral/Semestral/Anual/S-necesidad, toma la instancia mas reciente por codigo", () => {
  const instances = [
    { cod: 3, nombre: "Revision anual", frecuencia: "Anual", start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 7, nombre: "Ad-hoc", frecuencia: "S/necesidad", start_date: "2026-07-01T00:00:00Z", due_date: null, status_type: "open" },
    { cod: 12, nombre: "Diaria", frecuencia: "Diario", start_date: "2026-07-15T00:00:00Z", due_date: "2026-07-15T23:59:00Z", status_type: "closed" },
  ];
  const result = tareasBajaFrecuencia(instances, "mes", NOW);
  const cods = result.map((r) => r.cod).sort();
  assert.deepEqual(cods, [3, 7]);   // la Diaria (cod 12) no aparece: no es de baja frecuencia
});
```

por:

```js
test("tareasBajaFrecuencia: ventana mes incluye Trimestral/Semestral/Anual, pero NO S/necesidad ni Diario", () => {
  const instances = [
    { cod: 3, nombre: "Revision anual", frecuencia: "Anual", start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 7, nombre: "Ad-hoc", frecuencia: "S/necesidad", start_date: "2026-07-01T00:00:00Z", due_date: null, status_type: "open" },
    { cod: 12, nombre: "Diaria", frecuencia: "Diario", start_date: "2026-07-15T00:00:00Z", due_date: "2026-07-15T23:59:00Z", status_type: "closed" },
  ];
  const result = tareasBajaFrecuencia(instances, "mes", NOW);
  const cods = result.map((r) => r.cod).sort();
  assert.deepEqual(cods, [3]);   // ni la Diaria (cod 12) ni el Ad-hoc S/necesidad (cod 7) son de baja frecuencia aqui
});
```

Reemplazar (línea 152-159):

```js
test("tareasBajaFrecuencia: ventana anio solo deja S/necesidad aparte (Trimestral/Semestral/Anual ya entran al %)", () => {
  const instances = [
    { cod: 3, nombre: "Revision anual", frecuencia: "Anual", start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 7, nombre: "Ad-hoc", frecuencia: "S/necesidad", start_date: "2026-07-01T00:00:00Z", due_date: null, status_type: "open" },
  ];
  const result = tareasBajaFrecuencia(instances, "anio", NOW);
  assert.deepEqual(result.map((r) => r.cod), [7]);
});
```

por:

```js
test("tareasBajaFrecuencia: ventana anio no incluye ninguna frecuencia (Trimestral/Semestral/Anual ya entran al %, S/necesidad quedo fuera del panel)", () => {
  const instances = [
    { cod: 3, nombre: "Revision anual", frecuencia: "Anual", start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 7, nombre: "Ad-hoc", frecuencia: "S/necesidad", start_date: "2026-07-01T00:00:00Z", due_date: null, status_type: "open" },
  ];
  const result = tareasBajaFrecuencia(instances, "anio", NOW);
  assert.deepEqual(result, []);
});
```

- [ ] **Step 2: Correr los tests y confirmar que fallan**

Run (desde `panel/`): `node --test js/metrics.test.js`
Expected: FAIL en los 2 tests actualizados — con el código actual, `S/necesidad` sigue en `FRECUENCIAS_BAJA_MES` y `FRECUENCIAS_BAJA_ANIO`, así que el cod 7 sigue apareciendo en ambos resultados.

- [ ] **Step 3: Implementar el fix en metrics.js**

Reemplazar `panel/js/metrics.js:72-73`:

```js
const FRECUENCIAS_BAJA_MES = new Set(["Trimestral", "Semestral", "Anual"]);
const FRECUENCIAS_BAJA_ANIO = new Set();
```

- [ ] **Step 4: Correr todos los tests de metrics.test.js y confirmar que pasan**

Run (desde `panel/`): `node --test js/metrics.test.js`
Expected: PASS (todos, incluido `anomaliasDe`/`rankingAnomalias`, que no dependen de estos sets)

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "fix: quitar S/necesidad de la seccion Tareas de baja frecuencia

FRECUENCIAS_BAJA_MES y FRECUENCIAS_BAJA_ANIO incluian S/necesidad junto
a Trimestral/Semestral/Anual, sin ninguna forma de distinguirlas en el
kanban de Resumen. Ahora S/necesidad no aparece en ninguna ventana de
esa seccion (sigue visible en Anomalias si tiene una anomalia cargada,
via filtrarInstanciasPorFecha, sin cambios)."
```

---

## Verificación final

- [ ] **Correr la suite completa (Python + JS) una vez más tras las 3 tareas**

Run: `python -m pytest tests/ -v`
Expected: PASS

Run (desde `panel/`): `npm test`
Expected: PASS
