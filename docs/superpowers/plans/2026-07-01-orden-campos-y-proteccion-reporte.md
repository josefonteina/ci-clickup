# Orden de campos por prefijo numérico + protección del reporte — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Renombrar los campos personalizados de ClickUp con prefijo numérico para forzar el orden de visualización deseado (y empujar el campo ajeno "Empresa" al final), y hacer que `exportar_tareas.py` lea `Tipo de Tarea`/`Área de Control`/`Frecuencia` desde el Excel en vez de ClickUp, protegiendo el reporte gerencial contra ediciones accidentales de esos campos fijos.

**Architecture:** `renovar_tareas.py` es la única fuente que crea los campos personalizados (vía `CUSTOM_FIELDS_DEF`/`RESULTADO_FIELD_NAME`, usados también por `create_tasks.py`) — renombrarlos ahí basta. `exportar_tareas.py::task_to_row` gana un parámetro `excel_lookup` (un dict `(empresa, cod) -> tarea_def`, construido una vez en `export()` desde `parse_excel`) para los 3 campos fijos; `Resultado`/`Comentarios` siguen leyéndose de ClickUp con los nombres nuevos.

**Tech Stack:** Python 3, pytest. Sin cambios de dependencias.

## Global Constraints

- Spec de referencia: `docs/superpowers/specs/2026-07-01-orden-campos-y-proteccion-reporte-design.md`.
- Nombres nuevos exactos (sin guion, número + espacio): `1 AREA DE CONTROL`, `2 COD. TAREA`, `3 FRECUENCIA`, `4 TIPO DE TAREA`, `5 RESULTADO`, `6 COMENTARIOS`.
- No se puede renombrar un campo ya creado vía API (`PUT/DELETE /list/{id}/field/{fid}` devuelve 405 siempre) — el renombrado solo aplica a listas nuevas; las existentes se recrean en el Task 4.
- `(empresa, cod)` es una clave única y consistente en `ci_clickup.xlsx` (verificado: 13 combinaciones en 24 filas, sin valores contradictorios de tipo/área/frecuencia entre filas repetidas) — segura para usar como clave de búsqueda.
- `Resultado` y `Comentarios` siguen leyéndose de ClickUp (no son fijos, cambian por ejecución) — solo cambia el nombre de campo buscado.
- Sin tests de integración contra ClickUp real (convención del proyecto) — fixtures para lo testeable, verificación manual para la orquestación de red y la migración.
- Baseline de tests al arrancar este plan: `62 passed, 1 failed` (la falla, `test_create_list_view_returns_existing_id_without_recreating` en `tests/test_clickup_api.py`, es pre-existente y no relacionada — no la toques). `tests/test_renovar_tareas.py`: `13 passed`. `tests/test_exportar_tareas.py`: `20 passed`.
- El shell del entorno es Windows (PowerShell/Git Bash) — usar `python`, no `python3`.

---

## Task 1: Renombrar campos en `renovar_tareas.py`

**Files:**
- Modify: `renovar_tareas.py:43-52` (`CUSTOM_FIELDS_DEF`, `RESULTADO_FIELD_NAME`), `renovar_tareas.py:210-216` (`build_custom_field_values`)
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: nada nuevo.
- Produces: `CUSTOM_FIELDS_DEF: list[tuple[str,str]]` y `RESULTADO_FIELD_NAME: str` con los nombres nuevos — los usa `create_tasks.py` (ya importados, sin cambios ahí) y el Task 4 de este plan (migración real).

- [ ] **Step 1: Escribir los tests que fallan**

Actualizar el import (línea 1) de `tests/test_renovar_tareas.py`:

```python
from renovar_tareas import checklist_item_text, _es_sin_anomalias, _group_by_list, folder_name_for, list_name_for, CUSTOM_FIELDS_DEF, RESULTADO_FIELD_NAME, build_custom_field_values
```

Agregar al final del archivo:

```python
def test_custom_fields_def_and_resultado_use_numbered_names():
    assert [name for name, _ in CUSTOM_FIELDS_DEF] == [
        "4 TIPO DE TAREA", "1 AREA DE CONTROL", "2 COD. TAREA", "3 FRECUENCIA", "6 COMENTARIOS",
    ]
    assert RESULTADO_FIELD_NAME == "5 RESULTADO"


def test_build_custom_field_values_uses_numbered_field_names():
    task = {"tipo": "CAMPO", "area": "Finanzas", "cod": 55, "frecuencia": "Semanal"}
    field_ids = {
        "4 TIPO DE TAREA": "id_tipo",
        "1 AREA DE CONTROL": "id_area",
        "2 COD. TAREA": "id_cod",
        "3 FRECUENCIA": "id_frecuencia",
    }
    result = build_custom_field_values(task, field_ids)
    assert result == [
        {"id": "id_tipo", "value": "CAMPO"},
        {"id": "id_area", "value": "Finanzas"},
        {"id": "id_cod", "value": 55},
        {"id": "id_frecuencia", "value": "Semanal"},
    ]
```

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `python -m pytest tests/test_renovar_tareas.py -v -k "numbered_names or numbered_field_names"`
Expected: `test_custom_fields_def_and_resultado_use_numbered_names` falla (`CUSTOM_FIELDS_DEF`/`RESULTADO_FIELD_NAME` todavía tienen los nombres viejos); `test_build_custom_field_values_uses_numbered_field_names` falla con `KeyError: '4 TIPO DE TAREA'` (la función todavía busca `field_ids["TIPO DE TAREA"]`).

- [ ] **Step 3: Renombrar los campos**

En `renovar_tareas.py`, reemplazar (líneas 43-52):

```python
CUSTOM_FIELDS_DEF = [
    ("TIPO DE TAREA",   "short_text"),
    ("AREA DE CONTROL", "short_text"),
    ("COD. TAREA",      "number"),
    ("FRECUENCIA",      "short_text"),
    ("COMENTARIOS",     "text"),
]

RESULTADO_FIELD_NAME = "RESULTADO"
RESULTADO_OPTIONS    = ["SIN ANOMALÍAS", "CON ANOMALÍAS"]
```

por:

```python
CUSTOM_FIELDS_DEF = [
    ("4 TIPO DE TAREA",   "short_text"),
    ("1 AREA DE CONTROL", "short_text"),
    ("2 COD. TAREA",      "number"),
    ("3 FRECUENCIA",      "short_text"),
    ("6 COMENTARIOS",     "text"),
]

RESULTADO_FIELD_NAME = "5 RESULTADO"
RESULTADO_OPTIONS    = ["SIN ANOMALÍAS", "CON ANOMALÍAS"]
```

Y `build_custom_field_values` (líneas 210-216):

```python
def build_custom_field_values(task: dict, field_ids: dict) -> list:
    return [
        {"id": field_ids["TIPO DE TAREA"],   "value": task["tipo"]},
        {"id": field_ids["AREA DE CONTROL"], "value": task["area"]},
        {"id": field_ids["COD. TAREA"],      "value": task["cod"]},
        {"id": field_ids["FRECUENCIA"],      "value": task["frecuencia"]},
    ]
```

pasa a:

```python
def build_custom_field_values(task: dict, field_ids: dict) -> list:
    return [
        {"id": field_ids["4 TIPO DE TAREA"],   "value": task["tipo"]},
        {"id": field_ids["1 AREA DE CONTROL"], "value": task["area"]},
        {"id": field_ids["2 COD. TAREA"],      "value": task["cod"]},
        {"id": field_ids["3 FRECUENCIA"],      "value": task["frecuencia"]},
    ]
```

- [ ] **Step 4: Correr los tests para confirmar que pasan**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: `15 passed` (13 del baseline + 2 nuevos)

- [ ] **Step 5: Verificar que `create_tasks.py` sigue importando sin errores**

Run: `python -c "import create_tasks"`
Expected: sin output ni traceback (usa `CUSTOM_FIELDS_DEF`/`RESULTADO_FIELD_NAME` importados, sin nombres literales propios — no debería romperse)

- [ ] **Step 6: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: renombrar campos personalizados con prefijo numerico para fijar orden"
```

---

## Task 2: `exportar_tareas.py` — `task_to_row` lee Tipo/Área/Frecuencia del Excel

**Files:**
- Modify: `exportar_tareas.py:62-85` (`task_to_row`)
- Test: `tests/test_exportar_tareas.py`

**Interfaces:**
- Consumes: nada nuevo.
- Produces: `task_to_row(task: dict, empresa: str, sucursal: str, list_name: str, excel_lookup: dict) -> dict` — la firma gana un quinto parámetro obligatorio. Lo consume `export()` en el Task 3.

- [ ] **Step 1: Escribir los tests que fallan**

En `tests/test_exportar_tareas.py`, reemplazar la función `_tarea_55_fixture()` completa (líneas 34-73):

```python
def _tarea_55_fixture():
    return {
        "id": "86e23vp5v",
        "name": "Tarea 55: Arqueo en riñoneras de supervisores - Semana 26 2026",
        "status": {"status": "pendiente", "color": "#d3d3d3", "type": "open", "orderindex": 0},
        "date_created": "1782910181871",
        "date_updated": "1782910185939",
        "date_closed": None,
        "start_date": "1782086400000",
        "due_date": "1782691199000",
        "assignees": [
            {"id": 101242559, "username": "José Fonteina", "email": "controlinternoauditorcampo9@apolo.com.py"},
        ],
        "custom_fields": [
            {"id": "f3", "name": "6 COMENTARIOS", "type": "text"},
            {
                "id": "f5", "name": "5 RESULTADO", "type": "drop_down",
                "type_config": {"options": [
                    {"name": "SIN ANOMALÍAS", "orderindex": 0},
                    {"name": "CON ANOMALÍAS", "orderindex": 1},
                ]},
                "value": 1,
            },
        ],
        "checklists": [
            {
                "id": "chk1", "name": "CRITERIOS",
                "items": [
                    {"id": "i1", "name": "Faltante — Evidencia: 0", "resolved": False},
                    {"id": "i2", "name": "Incumplimiento de procedimientos — Evidencia: 0", "resolved": True},
                    {"id": "i3", "name": "Sobrante — Evidencia: 0", "resolved": False},
                    {"id": "i4", "name": "Sin anomalías", "resolved": True},
                ],
            }
        ],
    }


def _excel_lookup_fixture():
    return {
        ("NEOMARKET SA", 55): {"tipo": "CAMPO", "area": "Finanzas", "frecuencia": "Semanal"},
    }
```

Reemplazar `test_task_to_row_extracts_fields_and_expands_checklist` completa (líneas 76-102):

```python
def test_task_to_row_extracts_fields_and_expands_checklist():
    row = task_to_row(
        _tarea_55_fixture(), empresa="NEOMARKET SA", sucursal="BOX SAN JOSE", list_name="SALA VENTA",
        excel_lookup=_excel_lookup_fixture(),
    )

    assert row["Empresa"] == "NEOMARKET SA"
    assert row["Sucursal"] == "BOX SAN JOSE"
    assert row["Sector/Lista"] == "SALA VENTA"
    assert row["Cod. Tarea"] == "55"
    assert row["Nombre"] == "Arqueo en riñoneras de supervisores"
    assert row["Periodo"] == "Semana 26 2026"
    assert row["Tipo de Tarea"] == "CAMPO"
    assert row["Área de Control"] == "Finanzas"
    assert row["Frecuencia"] == "Semanal"
    assert row["Resultado"] == "CON ANOMALÍAS"
    assert row["Comentarios"] == ""
    assert row["Responsable(s)"] == "controlinternoauditorcampo9@apolo.com.py"
    assert row["Status"] == "pendiente"
    assert row["Fecha Inicio"] == "2026-06-21 20:00"
    assert row["Fecha Vencimiento"] == "2026-06-28 19:59"
    assert row["Fecha Actualización/Cierre"] == "2026-07-01 08:49"
    assert row["Criterio 1"] == "Incumplimiento de procedimientos"
    assert row["Evidencia 1"] == "0"
    assert row["Criterio 2"] == "Sin anomalías"
    assert row["Evidencia 2"] == ""
    assert "Criterio 3" not in row
    assert "Evidencia 3" not in row
    assert "Criterio 4" not in row
    assert "Evidencia 4" not in row


def test_task_to_row_missing_excel_lookup_leaves_fixed_fields_blank():
    row = task_to_row(
        _tarea_55_fixture(), empresa="NEOMARKET SA", sucursal="BOX SAN JOSE", list_name="SALA VENTA",
        excel_lookup={},
    )
    assert row["Tipo de Tarea"] == ""
    assert row["Área de Control"] == ""
    assert row["Frecuencia"] == ""
```

Actualizar las otras 3 llamadas a `task_to_row` que quedan sin el nuevo parámetro — agregar `excel_lookup=_excel_lookup_fixture()` a cada una:

En `test_task_to_row_without_checklist_leaves_criterio_columns_absent` (línea 108):

```python
    row = task_to_row(task, empresa="APOLO IMPORT SA", sucursal="CDE", list_name="Tarea 55: Arqueo en riñoneras de supervisores", excel_lookup=_excel_lookup_fixture())
```

En `test_task_to_row_without_assignees_gives_empty_responsable` (línea 116):

```python
    row = task_to_row(task, empresa="NEOMARKET SA", sucursal="BOX SAN JOSE", list_name="SALA VENTA", excel_lookup=_excel_lookup_fixture())
```

En `test_task_to_row_no_resolved_criterios_leaves_columns_absent` (línea 174):

```python
    row = task_to_row(task, empresa="NEOMARKET SA", sucursal="BOX SAN JOSE", list_name="SALA VENTA", excel_lookup=_excel_lookup_fixture())
```

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `python -m pytest tests/test_exportar_tareas.py -v -k task_to_row`
Expected: todos los tests de `task_to_row` fallan con `TypeError: task_to_row() missing 1 required positional argument: 'excel_lookup'` (la implementación todavía no acepta ese parámetro).

- [ ] **Step 3: Implementar el nuevo parámetro y las lecturas del Excel**

En `exportar_tareas.py`, el bloque actual (líneas 62-79):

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

pasa a:

```python
def task_to_row(task: dict, empresa: str, sucursal: str, list_name: str, excel_lookup: dict) -> dict:
    cod, nombre, periodo = parse_task_name(task["name"])
    excel_def = excel_lookup.get((empresa, int(cod)), {})
    emails = [a["email"] for a in task.get("assignees", []) if a.get("email")]
    fecha_actualizacion_cierre = _format_epoch_ms(task.get("date_closed") or task.get("date_updated"))
    resultado_field = next((f for f in task.get("custom_fields", []) if f["name"] == "5 RESULTADO"), None)

    row = {
        "Empresa": empresa,
        "Sucursal": sucursal,
        "Sector/Lista": list_name,
        "Cod. Tarea": cod,
        "Nombre": nombre,
        "Periodo": periodo,
        "Tipo de Tarea": excel_def.get("tipo", ""),
        "Área de Control": excel_def.get("area", ""),
        "Frecuencia": excel_def.get("frecuencia", ""),
        "Resultado": _dropdown_option_name(resultado_field) if resultado_field else "",
        "Comentarios": _custom_field_value(task, "6 COMENTARIOS"),
```

(El resto de la función, desde `"Responsable(s)"` en adelante, no cambia.)

- [ ] **Step 4: Correr los tests para confirmar que pasan**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: `21 passed` (20 del baseline + 1 nuevo — `test_task_to_row_missing_excel_lookup_leaves_fixed_fields_blank`)

- [ ] **Step 5: Commit**

```bash
git add exportar_tareas.py tests/test_exportar_tareas.py
git commit -m "fix: exportar_tareas.py lee Tipo de Tarea/Area de Control/Frecuencia del Excel"
```

---

## Task 3: Conectar `excel_lookup` en `export()`

**Files:**
- Modify: `exportar_tareas.py:131-154` (`export`)

**Interfaces:**
- Consumes: `task_to_row(task, empresa, sucursal, list_name, excel_lookup) -> dict` (Task 2).
- Produces: nada nuevo — `export(excel_path, output_path=None) -> str` mantiene su firma.

No hay test automatizado para este paso (orquestación de red, misma convención que el resto del proyecto). La verificación es: import limpio y la corrida real del Task 4.

- [ ] **Step 1: Construir y pasar `excel_lookup`**

En `exportar_tareas.py`, dentro de `export()`, el bloque actual (líneas 136-154):

```python
    all_tasks = parse_excel(excel_path)
    empresas = sorted(set(t["empresa"] for t in all_tasks if t.get("empresa")))

    rows = []
    for empresa in empresas:
        print(f"\nExportando '{empresa}'...")
        space_id = client.get_space_by_name(team_id, empresa)
        for folder in client.get_folders(space_id):
            sucursal = sucursal_from_folder_name(folder["name"], empresa)
            for lst in client.get_lists(folder["id"]):
                task_refs = client.get_all_tasks(lst["id"])
                print(f"  {folder['name']} / {lst['name']}: {len(task_refs)} tareas")
                for task_ref in task_refs:
                    try:
                        task = client.get_task_detail(task_ref["id"])
                        rows.append(task_to_row(task, empresa, sucursal, lst["name"]))
                    except Exception as e:
                        print(f"    [WARN] {task_ref.get('name')}: {e}")
                        continue
```

pasa a:

```python
    all_tasks = parse_excel(excel_path)
    empresas = sorted(set(t["empresa"] for t in all_tasks if t.get("empresa")))
    excel_lookup = {(t["empresa"], t["cod"]): t for t in all_tasks}

    rows = []
    for empresa in empresas:
        print(f"\nExportando '{empresa}'...")
        space_id = client.get_space_by_name(team_id, empresa)
        for folder in client.get_folders(space_id):
            sucursal = sucursal_from_folder_name(folder["name"], empresa)
            for lst in client.get_lists(folder["id"]):
                task_refs = client.get_all_tasks(lst["id"])
                print(f"  {folder['name']} / {lst['name']}: {len(task_refs)} tareas")
                for task_ref in task_refs:
                    try:
                        task = client.get_task_detail(task_ref["id"])
                        rows.append(task_to_row(task, empresa, sucursal, lst["name"], excel_lookup))
                    except Exception as e:
                        print(f"    [WARN] {task_ref.get('name')}: {e}")
                        continue
```

- [ ] **Step 2: Correr toda la suite para confirmar que no hay regresión**

Run: `python -m pytest tests/ -v`
Expected: `65 passed, 1 failed` (15 de `test_renovar_tareas.py` + 21 de `test_exportar_tareas.py` + el resto de los archivos de test sin cambios; la misma falla pre-existente de Global Constraints)

- [ ] **Step 3: Verificar que el módulo importa y el CLI responde**

Run: `python exportar_tareas.py --help`
Expected: imprime el uso sin traceback.

- [ ] **Step 4: Commit**

```bash
git add exportar_tareas.py
git commit -m "feat: conectar excel_lookup en export()"
```

---

## Task 4: Migración real y verificación

**Files:**
- Modify: `CLAUDE.md`

**Interfaces:** ninguna nueva — usa `limpiar_tareas.py`, `create_tasks.py` y `exportar_tareas.py` ya existentes.

⚠️ Este task ejecuta acciones destructivas contra ClickUp real (elimina y recrea todas las listas de ambas empresas). Confirmar con el usuario antes de correr los Steps 1-2.

- [ ] **Step 1: Recrear APOLO IMPORT SA**

Run: `python limpiar_tareas.py --empresa "APOLO IMPORT SA"`
Expected: log de folders/listas eliminadas, sin errores.

Run: `python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-06-26`
Expected: log de folders/listas/campos/tareas creadas, sin `[ERROR]`.

- [ ] **Step 2: Recrear NEOMARKET SA**

Run: `python limpiar_tareas.py --empresa "NEOMARKET SA"`
Expected: log de folders/listas eliminadas, sin errores.

Run: `python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-06-26`
Expected: log de folders/listas/campos/tareas creadas, sin `[ERROR]`.

- [ ] **Step 3: Verificar el orden de campos en una tarea real**

Abrir en el navegador una tarea recién creada (cualquiera de las dos empresas) y confirmar en el panel "Custom Fields" del detalle de tarea que el orden es: `1 AREA DE CONTROL`, `2 COD. TAREA`, `3 FRECUENCIA`, `4 TIPO DE TAREA`, `5 RESULTADO`, `6 COMENTARIOS`, y que `Empresa` aparece después de todos ellos (al final, no oculto).

- [ ] **Step 4: Correr el export real y verificar Tipo/Área/Frecuencia**

Run: `python exportar_tareas.py --excel ci_clickup.xlsx`
Expected: sin `[ERROR]`.

Run: `python -c "
import pandas as pd
df = pd.read_csv('reporte_ci_2026-07-01.csv', encoding='utf-8-sig')
print(df[['Empresa', 'Cod. Tarea', 'Tipo de Tarea', 'Área de Control', 'Frecuencia']].drop_duplicates().to_string())
"`
Expected: `Tipo de Tarea`/`Área de Control`/`Frecuencia` poblados para todas las filas (vienen del Excel, no de ClickUp) — ninguno vacío salvo que la fila correspondiente del Excel también lo tenga vacío.

- [ ] **Step 5: Actualizar CLAUDE.md**

En `CLAUDE.md`, reemplazar la línea (línea 79):

```
- **Campos personalizados**: TIPO DE TAREA, ÁREA DE CONTROL, COD. TAREA, FRECUENCIA, COMENTARIOS (text), RESULTADO (dropdown: SIN ANOMALÍAS / CON ANOMALÍAS)
```

por:

```
- **Campos personalizados**: `1 AREA DE CONTROL`, `2 COD. TAREA`, `3 FRECUENCIA`, `4 TIPO DE TAREA`, `5 RESULTADO` (dropdown: SIN ANOMALÍAS / CON ANOMALÍAS), `6 COMENTARIOS` (text) — el prefijo numérico fuerza el orden de visualización en el panel de la tarea, ya que ClickUp ordena los Custom Fields alfabéticamente y no expone ningún endpoint para fijar el orden. Como efecto secundario, empuja al final el campo `Empresa` (ajeno, de Space, no eliminable vía API). Solo aplica a listas creadas desde 2026-07-01 — no se puede renombrar un campo ya existente.
```

Y en la sección `## Reporte gerencial (exportar_tareas.py)`, después de la línea que empieza con "`Resultado` decodifica...", agregar:

```
- `Tipo de Tarea`, `Área de Control` y `Frecuencia` se leen de `ci_clickup.xlsx` (por `empresa`+`cod`), no del campo de ClickUp — son atributos fijos de la definición de tarea que nunca deberían cambiar entre períodos; leerlos del Excel protege el reporte de una edición accidental de esos campos en ClickUp.
```

- [ ] **Step 6: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: actualizar CLAUDE.md - campos numerados y proteccion del reporte"
```

---

## Self-Review

- **Cobertura del spec:** Cambio 1 (renombrar campos) → Task 1. Cambio 2 (Excel en vez de ClickUp para 3 campos fijos) → Tasks 2-3. Migración → Task 4. Testing → Tasks 1-2. Fuera de alcance (ocultar Empresa, bloquear edición de Resultado/Comentarios, cambiar columnas del CSV) → ningún task los contradice.
- **Placeholders:** ninguno — todos los steps tienen código completo, comandos exactos y salidas esperadas concretas.
- **Consistencia de tipos/firmas:** `task_to_row(task: dict, empresa: str, sucursal: str, list_name: str, excel_lookup: dict) -> dict` se define en el Task 2 y se llama con la misma firma en el Task 3. `CUSTOM_FIELDS_DEF`/`RESULTADO_FIELD_NAME` (Task 1) usan exactamente los mismos strings que `task_to_row` busca en el Task 2 (`"5 RESULTADO"`, `"6 COMENTARIOS"`) y que `build_custom_field_values` usa como claves de `field_ids` (`"4 TIPO DE TAREA"`, `"1 AREA DE CONTROL"`, `"2 COD. TAREA"`, `"3 FRECUENCIA"`).
