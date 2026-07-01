# Corregir exportar_tareas.py — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corregir 3 defectos de `exportar_tareas.py` confirmados contra datos reales de ClickUp: la columna `Resultado` debe mostrar el texto de la opción del dropdown (no el índice numérico crudo), las columnas `Criterio N`/`Evidencia N` deben incluir solo los items del checklist marcados como `resolved: true` (renumerados desde 1), y las fechas deben formatearse en horario de Paraguay (UTC-4 fijo) en vez de UTC.

**Architecture:** Los tres cambios viven dentro de la misma función `task_to_row` (y su helper de fechas `_format_epoch_ms`) en `exportar_tareas.py`. Cada uno se implementa y prueba de forma independiente sobre el mismo fixture compartido de test (`_tarea_55_fixture`), que se va actualizando incrementalmente task por task.

**Tech Stack:** Python 3, pytest. Sin cambios de dependencias.

## Global Constraints

- Spec de referencia: `docs/superpowers/specs/2026-07-01-corregir-exportar-tareas-design.md`.
- Alcance: solo `exportar_tareas.py` y su test. No se toca `renovar_tareas.py`, `create_tasks.py`, ni el checklist/campos reales en ClickUp.
- Horario Paraguay = offset fijo `UTC-4` (`timezone(timedelta(hours=-4))`), sin `zoneinfo`/reglas de horario de verano — mismo criterio que ya usa el cron de GitHub Actions (`CLAUDE.md`: "6:00 AM Paraguay (UTC-4 = 10:00 UTC)").
- Sin tests de integración contra ClickUp real (convención del proyecto) — todo con fixtures.
- Baseline de tests al arrancar este plan: `55 passed, 1 failed` (la falla, `test_create_list_view_returns_existing_id_without_recreating` en `tests/test_clickup_api.py`, es pre-existente y no relacionada — no la toques). Dentro de `tests/test_exportar_tareas.py` el baseline es `13 passed`.
- El shell del entorno es Windows (PowerShell/Git Bash) — usar `python`, no `python3`.

---

## Task 1: `Resultado` decodifica la opción del dropdown

**Files:**
- Modify: `exportar_tareas.py`
- Test: `tests/test_exportar_tareas.py`

**Interfaces:**
- Consumes: nada nuevo.
- Produces: `_dropdown_option_name(field: dict) -> str` — usado dentro de `task_to_row` para la columna `Resultado`. No lo consume ningún otro task de este plan.

- [ ] **Step 1: Escribir los tests que fallan**

En `tests/test_exportar_tareas.py`, actualizar la línea de import (línea 1) agregando `_dropdown_option_name`:

```python
from exportar_tareas import parse_checklist_item, sucursal_from_folder_name, parse_task_name, task_to_row, _sanitize_cell, _dropdown_option_name
```

Agregar al final del archivo:

```python
def test_dropdown_option_name_returns_matching_option():
    field = {
        "name": "RESULTADO", "type": "drop_down",
        "type_config": {"options": [
            {"name": "SIN ANOMALÍAS", "orderindex": 0},
            {"name": "CON ANOMALÍAS", "orderindex": 1},
        ]},
        "value": 1,
    }
    assert _dropdown_option_name(field) == "CON ANOMALÍAS"


def test_dropdown_option_name_returns_empty_when_value_unset():
    field = {
        "name": "RESULTADO", "type": "drop_down",
        "type_config": {"options": [{"name": "SIN ANOMALÍAS", "orderindex": 0}]},
    }
    assert _dropdown_option_name(field) == ""


def test_dropdown_option_name_returns_empty_when_value_has_no_matching_option():
    field = {
        "name": "RESULTADO", "type": "drop_down",
        "type_config": {"options": [{"name": "SIN ANOMALÍAS", "orderindex": 0}]},
        "value": 5,
    }
    assert _dropdown_option_name(field) == ""
```

En la misma `tests/test_exportar_tareas.py`, dentro de `_tarea_55_fixture()`, reemplazar la entrada `RESULTADO` de `custom_fields` (hoy es `{"id": "f5", "name": "RESULTADO", "type": "drop_down"}`) por:

```python
            {
                "id": "f5", "name": "RESULTADO", "type": "drop_down",
                "type_config": {"options": [
                    {"name": "SIN ANOMALÍAS", "orderindex": 0},
                    {"name": "CON ANOMALÍAS", "orderindex": 1},
                ]},
                "value": 1,
            },
```

Y en `test_task_to_row_extracts_fields_and_expands_checklist`, cambiar la línea `assert row["Resultado"] == ""` por:

```python
    assert row["Resultado"] == "CON ANOMALÍAS"
```

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `python -m pytest tests/test_exportar_tareas.py -v -k "dropdown_option_name or extracts_fields"`
Expected: los 3 tests de `_dropdown_option_name` fallan con `ImportError: cannot import name '_dropdown_option_name'`; `test_task_to_row_extracts_fields_and_expands_checklist` falla con `AssertionError` (compara `1` contra `"CON ANOMALÍAS"`).

- [ ] **Step 3: Implementar `_dropdown_option_name` y usarlo en `task_to_row`**

En `exportar_tareas.py`, agregar la función inmediatamente antes de `def task_to_row(...)`:

```python
def _dropdown_option_name(field: dict) -> str:
    value = field.get("value")
    if value is None:
        return ""
    for opt in field.get("type_config", {}).get("options", []):
        if opt.get("orderindex") == value:
            return opt.get("name", "")
    return ""
```

Dentro de `task_to_row`, el bloque actual:

```python
def task_to_row(task: dict, empresa: str, sucursal: str, list_name: str) -> dict:
    cod, nombre, periodo = parse_task_name(task["name"])
    emails = [a["email"] for a in task.get("assignees", []) if a.get("email")]
    fecha_actualizacion_cierre = _format_epoch_ms(task.get("date_closed") or task.get("date_updated"))

    row = {
        "Empresa": empresa,
        "Sucursal": sucursal,
        "Sector/Lista": list_name,
        "Cod. Tarea": cod,
        "Nombre": nombre,
        "Periodo": periodo,
        "Tipo de Tarea": _custom_field_value(task, "TIPO DE TAREA"),
        "Área de Control": _custom_field_value(task, "AREA DE CONTROL"),
        "Frecuencia": _custom_field_value(task, "FRECUENCIA"),
        "Resultado": _custom_field_value(task, "RESULTADO"),
        "Comentarios": _custom_field_value(task, "COMENTARIOS"),
```

pasa a:

```python
def task_to_row(task: dict, empresa: str, sucursal: str, list_name: str) -> dict:
    cod, nombre, periodo = parse_task_name(task["name"])
    emails = [a["email"] for a in task.get("assignees", []) if a.get("email")]
    fecha_actualizacion_cierre = _format_epoch_ms(task.get("date_closed") or task.get("date_updated"))
    resultado_field = next((f for f in task.get("custom_fields", []) if f["name"] == "RESULTADO"), None)

    row = {
        "Empresa": empresa,
        "Sucursal": sucursal,
        "Sector/Lista": list_name,
        "Cod. Tarea": cod,
        "Nombre": nombre,
        "Periodo": periodo,
        "Tipo de Tarea": _custom_field_value(task, "TIPO DE TAREA"),
        "Área de Control": _custom_field_value(task, "AREA DE CONTROL"),
        "Frecuencia": _custom_field_value(task, "FRECUENCIA"),
        "Resultado": _dropdown_option_name(resultado_field) if resultado_field else "",
        "Comentarios": _custom_field_value(task, "COMENTARIOS"),
```

(El resto del diccionario `row` y de la función no cambia en este task.)

- [ ] **Step 4: Correr los tests para confirmar que pasan**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: `16 passed` (13 del baseline + 3 nuevos)

- [ ] **Step 5: Commit**

```bash
git add exportar_tareas.py tests/test_exportar_tareas.py
git commit -m "fix: Resultado muestra el texto de la opcion dropdown en vez del indice"
```

---

## Task 2: Solo criterios con `resolved: true`, renumerados

**Files:**
- Modify: `exportar_tareas.py`
- Test: `tests/test_exportar_tareas.py`

**Interfaces:**
- Consumes: nada nuevo (usa `parse_checklist_item`, ya existente).
- Produces: nada nuevo — el comportamiento de `task_to_row` cambia, pero su firma no.

- [ ] **Step 1: Escribir los tests que fallan**

En `tests/test_exportar_tareas.py`, dentro de `_tarea_55_fixture()`, reemplazar los items del checklist (hoy sin clave `resolved`):

```python
                "items": [
                    {"id": "i1", "name": "Faltante — Evidencia: 0"},
                    {"id": "i2", "name": "Incumplimiento de procedimientos — Evidencia: 0"},
                    {"id": "i3", "name": "Sobrante — Evidencia: 0"},
                    {"id": "i4", "name": "Sin anomalías"},
                ],
```

por:

```python
                "items": [
                    {"id": "i1", "name": "Faltante — Evidencia: 0", "resolved": False},
                    {"id": "i2", "name": "Incumplimiento de procedimientos — Evidencia: 0", "resolved": True},
                    {"id": "i3", "name": "Sobrante — Evidencia: 0", "resolved": False},
                    {"id": "i4", "name": "Sin anomalías", "resolved": True},
                ],
```

En `test_task_to_row_extracts_fields_and_expands_checklist`, reemplazar las 8 aserciones de `Criterio`/`Evidencia` (hoy esperan los 4 items en orden original):

```python
    assert row["Criterio 1"] == "Faltante"
    assert row["Evidencia 1"] == "0"
    assert row["Criterio 2"] == "Incumplimiento de procedimientos"
    assert row["Evidencia 2"] == "0"
    assert row["Criterio 3"] == "Sobrante"
    assert row["Evidencia 3"] == "0"
    assert row["Criterio 4"] == "Sin anomalías"
    assert row["Evidencia 4"] == ""
```

por:

```python
    assert row["Criterio 1"] == "Incumplimiento de procedimientos"
    assert row["Evidencia 1"] == "0"
    assert row["Criterio 2"] == "Sin anomalías"
    assert row["Evidencia 2"] == ""
    assert "Criterio 3" not in row
    assert "Evidencia 3" not in row
    assert "Criterio 4" not in row
    assert "Evidencia 4" not in row
```

Agregar al final del archivo:

```python
def test_task_to_row_no_resolved_criterios_leaves_columns_absent():
    task = _tarea_55_fixture()
    for item in task["checklists"][0]["items"]:
        item["resolved"] = False
    row = task_to_row(task, empresa="NEOMARKET SA", sucursal="BOX SAN JOSE", list_name="SALA VENTA")
    assert "Criterio 1" not in row
    assert "Evidencia 1" not in row
```

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `python -m pytest tests/test_exportar_tareas.py -v -k "extracts_fields or no_resolved_criterios"`
Expected: `test_task_to_row_extracts_fields_and_expands_checklist` falla (`Criterio 1` sigue siendo `"Faltante"`, no `"Incumplimiento de procedimientos"`); `test_task_to_row_no_resolved_criterios_leaves_columns_absent` falla (`Criterio 1` está presente porque hoy no se filtra por `resolved`).

- [ ] **Step 3: Filtrar por `resolved` y renumerar**

En `exportar_tareas.py`, dentro de `task_to_row`, el bloque actual:

```python
    criterios_checklist = next(
        (c for c in task.get("checklists", []) if c["name"] == "CRITERIOS"), None
    )
    if criterios_checklist:
        for i, item in enumerate(criterios_checklist.get("items", []), start=1):
            criterio, evidencia = parse_checklist_item(item["name"])
            row[f"Criterio {i}"] = criterio
            row[f"Evidencia {i}"] = evidencia or ""

    return row
```

pasa a:

```python
    criterios_checklist = next(
        (c for c in task.get("checklists", []) if c["name"] == "CRITERIOS"), None
    )
    if criterios_checklist:
        cumplidos = [item for item in criterios_checklist.get("items", []) if item.get("resolved")]
        for i, item in enumerate(cumplidos, start=1):
            criterio, evidencia = parse_checklist_item(item["name"])
            row[f"Criterio {i}"] = criterio
            row[f"Evidencia {i}"] = evidencia or ""

    return row
```

- [ ] **Step 4: Correr los tests para confirmar que pasan**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: `17 passed` (16 del Task 1 + 1 nuevo)

- [ ] **Step 5: Commit**

```bash
git add exportar_tareas.py tests/test_exportar_tareas.py
git commit -m "fix: exportar solo los criterios marcados como cumplidos, renumerados"
```

---

## Task 3: Fechas en horario de Paraguay (UTC-4 fijo)

**Files:**
- Modify: `exportar_tareas.py`
- Test: `tests/test_exportar_tareas.py`

**Interfaces:**
- Consumes: nada nuevo.
- Produces: nada nuevo — `_format_epoch_ms` mantiene su firma, solo cambia el resultado.

- [ ] **Step 1: Escribir los tests que fallan**

En `tests/test_exportar_tareas.py`, actualizar la línea de import (línea 1) agregando `_format_epoch_ms`:

```python
from exportar_tareas import parse_checklist_item, sucursal_from_folder_name, parse_task_name, task_to_row, _sanitize_cell, _dropdown_option_name, _format_epoch_ms
```

En `test_task_to_row_extracts_fields_and_expands_checklist`, reemplazar las 3 aserciones de fecha (hoy en UTC):

```python
    assert row["Fecha Inicio"] == "2026-06-22 00:00"
    assert row["Fecha Vencimiento"] == "2026-06-28 23:59"
    assert row["Fecha Actualización/Cierre"] == "2026-07-01 12:49"
```

por (UTC-4, ya calculadas):

```python
    assert row["Fecha Inicio"] == "2026-06-21 20:00"
    assert row["Fecha Vencimiento"] == "2026-06-28 19:59"
    assert row["Fecha Actualización/Cierre"] == "2026-07-01 08:49"
```

Agregar al final del archivo:

```python
def test_format_epoch_ms_uses_paraguay_offset_not_utc():
    assert _format_epoch_ms("1782086400000") == "2026-06-21 20:00"
```

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `python -m pytest tests/test_exportar_tareas.py -v -k "extracts_fields or paraguay_offset"`
Expected: ambos fallan — `test_task_to_row_extracts_fields_and_expands_checklist` compara contra los valores UTC-4 nuevos pero el código todavía devuelve UTC; `test_format_epoch_ms_uses_paraguay_offset_not_utc` da `"2026-06-22 00:00"` (UTC) en vez de `"2026-06-21 20:00"`.

- [ ] **Step 3: Cambiar `_format_epoch_ms` a offset fijo UTC-4**

En `exportar_tareas.py`, la línea de import (línea 12 del archivo original):

```python
from datetime import datetime, timezone
```

pasa a:

```python
from datetime import datetime, timedelta, timezone

PARAGUAY_TZ = timezone(timedelta(hours=-4))
```

Y el cuerpo de `_format_epoch_ms` actual:

```python
def _format_epoch_ms(ms_str) -> str:
    if not ms_str:
        return ""
    return datetime.fromtimestamp(int(ms_str) / 1000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M")
```

pasa a:

```python
def _format_epoch_ms(ms_str) -> str:
    if not ms_str:
        return ""
    return datetime.fromtimestamp(int(ms_str) / 1000, tz=PARAGUAY_TZ).strftime("%Y-%m-%d %H:%M")
```

- [ ] **Step 4: Correr toda la suite para confirmar que pasa y no hay regresión**

Run: `python -m pytest tests/ -v`
Expected: `60 passed, 1 failed` (baseline de 55 + 3 tests del Task 1 + 1 del Task 2 + 1 de este task = 60; dentro de `tests/test_exportar_tareas.py` específicamente: `18 passed`; el único fallo sigue siendo el pre-existente `test_create_list_view_returns_existing_id_without_recreating`)

- [ ] **Step 5: Commit**

```bash
git add exportar_tareas.py tests/test_exportar_tareas.py
git commit -m "fix: formatear fechas del export en horario de Paraguay (UTC-4) en vez de UTC"
```

---

## Task 4: Verificación real y actualización de CLAUDE.md

**Files:**
- Modify: `CLAUDE.md`

**Interfaces:** ninguna nueva — usa `export()`/`main()` ya existentes.

- [ ] **Step 1: Correr el export real de nuevo**

Run: `python exportar_tareas.py --excel ci_clickup.xlsx`
Expected: mismo tipo de log que la corrida anterior (por empresa/folder/lista, sin `[ERROR]`); sobrescribe `reporte_ci_2026-07-01.csv`.

- [ ] **Step 2: Verificar que Resultado ya no sale numérico**

Run: `python -c "
import pandas as pd
df = pd.read_csv('reporte_ci_2026-07-01.csv', encoding='utf-8-sig')
print(df['Resultado'].value_counts(dropna=False))
"`
Expected: los valores no vacíos son texto (`SIN ANOMALÍAS`/`CON ANOMALÍAS`), no `1.0`/`0.0`.

- [ ] **Step 3: Verificar que las fechas se corrieron 4 horas respecto a la corrida anterior**

Run: `python -c "
import pandas as pd
df = pd.read_csv('reporte_ci_2026-07-01.csv', encoding='utf-8-sig')
print(df[['Cod. Tarea', 'Fecha Actualización/Cierre']].head())
"`
Expected: las horas de `Fecha Actualización/Cierre` son 4 unidades menores que en la corrida anterior de este mismo día (ej. si antes una tarea mostraba `2026-07-01 12:49` en UTC, ahora muestra `2026-07-01 08:49`).

- [ ] **Step 4: Actualizar CLAUDE.md**

En `CLAUDE.md`, dentro de la sección `## Reporte gerencial (exportar_tareas.py)`, reemplazar la línea:

```
- El texto del checklist `"CRITERIOS"` de cada tarea se parsea con `parse_checklist_item` (inverso de `checklist_item_text`): si el item tiene el sufijo `— Evidencia: N`, separa criterio y número; si no matchea ese patrón (ej. tareas viejas de antes de 2026-06-30 que ya tenían un checklist `CRITERIOS` pero sin ese sufijo), deja el texto completo como criterio y la evidencia en blanco — no falla, no la descarta.
```

por:

```
- Solo se exportan los items del checklist `"CRITERIOS"` con `resolved: true` (tildados por el auditor como cumplidos en esa ejecución) — se renumeran desde 1 sobre ese subconjunto, no sobre la posición original en el checklist. Una tarea sin ningún criterio tildado no aporta columnas `Criterio N`/`Evidencia N` (igual que una tarea sin checklist).
- El texto de cada criterio cumplido se parsea con `parse_checklist_item` (inverso de `checklist_item_text`): si el item tiene el sufijo `— Evidencia: N`, separa criterio y número; si no matchea ese patrón (ej. tareas viejas de antes de 2026-06-30 que ya tenían un checklist `CRITERIOS` pero sin ese sufijo), deja el texto completo como criterio y la evidencia en blanco — no falla, no la descarta.
- `Resultado` decodifica el valor crudo del campo dropdown (un índice numérico) contra sus opciones y muestra el texto (`SIN ANOMALÍAS`/`CON ANOMALÍAS`), no el índice.
- Las columnas de fecha (`Fecha Inicio`, `Fecha Vencimiento`, `Fecha Actualización/Cierre`) se formatean en horario de Paraguay (`UTC-4` fijo, mismo criterio que el cron de GitHub Actions), no en UTC.
```

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: actualizar CLAUDE.md - Resultado, filtro de criterios y horario en exportar_tareas.py"
```

---

## Task 5: `parse_checklist_item` acepta números con separador de miles

**Contexto (descubierto en vivo durante el Task 4):** auditores reales ya están editando el sufijo de evidencia con formato paraguayo de miles (ej. `"Sobrante — Evidencia: 5.400"` = 5.400 unidades, no `5` ni `4`). El regex actual `r"^(.*) — Evidencia: (\d+)$"` solo acepta `\d+` (enteros sin puntos), así que no matchea, y esas filas terminan con el sufijo `"— Evidencia: 5.400"` pegado al texto del criterio y la columna `Evidencia` vacía — confirmado contra datos reales de NEOMARKET SA (Tarea 55, Tarea 65).

**Files:**
- Modify: `exportar_tareas.py`
- Test: `tests/test_exportar_tareas.py`

**Interfaces:**
- Consumes: nada nuevo.
- Produces: nada nuevo — `parse_checklist_item(item_name: str) -> tuple` mantiene su firma, solo cambia qué acepta como número.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `tests/test_exportar_tareas.py`:

```python
def test_parse_checklist_item_with_thousands_separator():
    assert parse_checklist_item("Sobrante — Evidencia: 5.400") == ("Sobrante", "5.400")


def test_parse_checklist_item_with_larger_thousands_separator():
    assert parse_checklist_item("Faltante — Evidencia: 100.000") == ("Faltante", "100.000")
```

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `python -m pytest tests/test_exportar_tareas.py -v -k thousands_separator`
Expected: 2 `FAIL` — con el regex actual, `"Sobrante — Evidencia: 5.400"` no matchea `\d+$` (el `.` no es dígito), así que cae al fallback y devuelve `("Sobrante — Evidencia: 5.400", None)` en vez de `("Sobrante", "5.400")`.

- [ ] **Step 3: Aceptar dígitos y puntos en el número**

En `exportar_tareas.py`, la línea actual (línea 18):

```python
    m = re.match(r"^(.*) — Evidencia: (\d+)$", item_name)
```

pasa a:

```python
    m = re.match(r"^(.*) — Evidencia: ([\d.]+)$", item_name)
```

(El valor capturado se deja tal cual, con los puntos incluidos — no se normaliza a un entero. `checklist_item_text` en `renovar_tareas.py`, que genera el sufijo `"— Evidencia: 0"` al crear cada tarea, no cambia — este ajuste solo amplía qué puede *leer* el export, no lo que el sistema escribe por defecto.)

- [ ] **Step 4: Correr toda la suite para confirmar que pasa y no hay regresión**

Run: `python -m pytest tests/ -v`
Expected: `62 passed, 1 failed` (60 tras el Task 3 + 2 nuevos; el único fallo sigue siendo el pre-existente `test_create_list_view_returns_existing_id_without_recreating`)

- [ ] **Step 5: Commit**

```bash
git add exportar_tareas.py tests/test_exportar_tareas.py
git commit -m "fix: parse_checklist_item acepta evidencia con separador de miles (formato paraguayo)"
```

- [ ] **Step 6: Re-correr el export real y confirmar contra los datos que motivaron este task**

Run: `python exportar_tareas.py --excel ci_clickup.xlsx`

Run: `python -c "
import pandas as pd
df = pd.read_csv('reporte_ci_2026-07-01.csv', encoding='utf-8-sig')
fila = df[(df['Cod. Tarea'] == 65) & (df['Empresa'] == 'NEOMARKET SA')]
print(fila[['Criterio 1', 'Evidencia 1', 'Criterio 2', 'Evidencia 2']].to_string())
"`

Expected: `Criterio 1`/`Criterio 2` muestran solo el nombre del criterio (`Sobrante`, `Faltante`), sin el sufijo `"— Evidencia: ..."` pegado; `Evidencia 1`/`Evidencia 2` muestran `5.400`/`10.800` (o los valores reales presentes en ese momento) en vez de estar vacíos.

## Self-Review

- **Cobertura del spec:** Cambio 1 (Resultado decodifica dropdown) → Task 1. Cambio 2 (solo criterios cumplidos, renumerados) → Task 2. Cambio 3 (horario Paraguay) → Task 3. Testing (helpers + fixture actualizado) → Tasks 1-3. Verificación real y fuera de alcance (sin cambios al tipo de campo, sin columna "cumplido" visible, sin zoneinfo) → Task 4 y ningún task los contradice. Task 5 no estaba en el spec original — se agregó tras un hallazgo real durante el Task 4 (formato de miles paraguayo rompía el parseo de evidencia), aprobado explícitamente por el usuario antes de agregarlo.
- **Placeholders:** ninguno — todos los steps tienen código completo y comandos exactos. El Step 4 del Task 3 tiene un cálculo intermedio anotado explícitamente para que el implementador confirme el número exacto en pantalla en vez de adivinarlo.
- **Consistencia de tipos/firmas:** `_dropdown_option_name(field: dict) -> str` (Task 1) no se reutiliza en tasks posteriores, consistente con su alcance. `_format_epoch_ms` mantiene la firma `(ms_str) -> str` entre su uso en `task_to_row` (sin cambios en ningún task) y el Task 3 que solo cambia su cuerpo. El fixture `_tarea_55_fixture()` se edita incrementalmente por 3 tasks distintos sin colisión: Task 1 toca solo el campo `RESULTADO`, Task 2 toca solo los items del checklist, Task 3 no toca el fixture (solo las aserciones de fecha, ya fijadas por Tasks 1-2 en otras líneas).
