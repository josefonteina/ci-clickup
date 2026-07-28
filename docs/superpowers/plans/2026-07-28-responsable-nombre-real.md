# Mostrar el nombre real del auditor en vez del correo — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** El Panel de Control y el CSV gerencial (`exportar_tareas.py`) muestran el nombre real del auditor (`username` de ClickUp, ej. "José Fonteina") en vez de su correo genérico, con fallback al correo si un assignee no tiene `username` cargado.

**Architecture:** Un único helper nuevo, `responsables_str(task)`, en `exportar_tareas.py` — junto a los demás helpers reusables de ese archivo (`_dropdown_option_name`, `_custom_field_value`). `exportar_tareas.py:task_to_row` y `generar_snapshot_panel.py:instance_to_dict` (que ya importa varias funciones de `exportar_tareas.py`) pasan a llamarlo en vez de armar cada uno su propia lista de emails.

**Tech Stack:** Python, `pytest` para tests (`python -m pytest tests/ -v`).

## Global Constraints

- No se toca `reasignar_auditor.py`, `renovar_tareas.py`, ni `create_tasks.py` — resuelven assignees contra la API en vivo para asignar tareas, un codepath distinto del snapshot/CSV de solo lectura.
- No se toca ningún archivo de `panel/js` — el panel ya trata `responsable` como un string de display opaco; el cambio de contenido se refleja solo con el próximo snapshot.
- No se agrega un campo nuevo que preserve el correo por separado.
- No se cambia el separador `", "` para múltiples asignados.
- Todos los tests de Python corren con `python -m pytest tests/ -v` desde la raíz del repo.
- Baseline conocido antes de este plan: 190 passed, 1 failed (`tests/test_clickup_api.py::test_create_list_view_returns_existing_id_without_recreating`) — falla preexistente sin relación con este cambio (toca `clickup_api.py`, no `exportar_tareas.py` ni `generar_snapshot_panel.py`). No es parte de este plan arreglarla; no debe confundirse con una regresión introducida por esta tarea.

---

### Task 1: `responsables_str` compartido, usado por ambos scripts

**Files:**
- Modify: `exportar_tareas.py` (agregar función nueva junto a `_dropdown_option_name`/`_custom_field_value`, líneas 86-101; modificar `task_to_row`, líneas 103-127)
- Modify: `generar_snapshot_panel.py:24-27` (import), `generar_snapshot_panel.py:109` (`instance_to_dict`)
- Test: `tests/test_exportar_tareas.py`, `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Produces: `responsables_str(task: dict) -> str` en `exportar_tareas.py` — recibe el diccionario crudo de una tarea de ClickUp (con clave `"assignees"`, lista de dicts con `"username"`/`"email"` opcionales) y devuelve los nombres (o el correo como fallback) separados por `", "`. Nada más en este plan consume esta función más allá de los dos call sites de este mismo task.

- [ ] **Step 1: Escribir los tests que fallan, para `exportar_tareas.py`**

En `tests/test_exportar_tareas.py`, cambiar la línea 3 (import) de:
```python
from exportar_tareas import parse_checklist_item, parse_task_name, task_to_row, _sanitize_cell, _dropdown_option_name, _format_epoch_ms, build_excel_lookup, resolve_excel_def
```
a:
```python
from exportar_tareas import parse_checklist_item, parse_task_name, task_to_row, _sanitize_cell, _dropdown_option_name, _format_epoch_ms, build_excel_lookup, resolve_excel_def, responsables_str
```

Cambiar la línea 89 (dentro de `test_task_to_row_extracts_fields_and_expands_checklist`) de:
```python
    assert row["Responsable(s)"] == "controlinternoauditorcampo9@apolo.com.py"
```
a:
```python
    assert row["Responsable(s)"] == "José Fonteina"
```
(el fixture `_tarea_55_fixture()`, línea 39, ya trae `"username": "José Fonteina"` junto al email — no hace falta tocar el fixture).

Agregar estos dos tests nuevos al final del archivo:

```python
def test_responsables_str_falls_back_to_email_when_username_missing():
    task = {"assignees": [{"email": "auditor1@apolo.com.py"}]}
    assert responsables_str(task) == "auditor1@apolo.com.py"


def test_responsables_str_mixes_username_and_email_fallback_per_assignee():
    task = {"assignees": [
        {"username": "José Fonteina", "email": "controlinternoauditorcampo9@apolo.com.py"},
        {"email": "auditor2@apolo.com.py"},
    ]}
    assert responsables_str(task) == "José Fonteina, auditor2@apolo.com.py"
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: FAIL — `ImportError: cannot import name 'responsables_str'` (la función todavía no existe), y `test_task_to_row_extracts_fields_and_expands_checklist` fallaría igual una vez resuelto el import, porque `task_to_row` todavía arma el string solo con emails.

- [ ] **Step 3: Implementar `responsables_str` y usarla en `task_to_row`**

En `exportar_tareas.py`, agregar esta función después de `_dropdown_option_name` (línea 100, antes de `def task_to_row`):

```python
def responsables_str(task: dict) -> str:
    """Nombres de los asignados de una tarea (o el correo si un assignee no
    tiene username cargado en ClickUp), separados por coma."""
    nombres = [a.get("username") or a.get("email") for a in task.get("assignees", []) if a.get("username") or a.get("email")]
    return ", ".join(nombres)
```

En `task_to_row` (línea 103-127), eliminar la línea:
```python
    emails = [a["email"] for a in task.get("assignees", []) if a.get("email")]
```
y cambiar:
```python
        "Responsable(s)": ", ".join(emails),
```
por:
```python
        "Responsable(s)": responsables_str(task),
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: PASS — todos los tests del archivo, incluidos los 2 nuevos.

- [ ] **Step 5: Escribir el test que falla, para `generar_snapshot_panel.py`**

En `tests/test_generar_snapshot_panel.py`, agregar este test después de `test_instance_to_dict_responsable_joins_multiple_emails` (línea 159):

```python
def test_instance_to_dict_responsable_uses_username_when_present():
    tarea = _tarea_fixture()
    tarea["assignees"] = [{"username": "José Fonteina", "email": "controlinternoauditorcampo9@apolo.com.py"}]
    row = instance_to_dict(
        tarea, empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["responsable"] == "José Fonteina"
```

Los tests existentes `test_instance_to_dict_responsable_single_assignee` (línea 142) y `test_instance_to_dict_responsable_joins_multiple_emails` (línea 152) no cambian — sus fixtures no tienen `username`, así que siguen pasando por el fallback a `email`; ya ejercitan ese camino, no hace falta tocarlos.

- [ ] **Step 6: Correr el test nuevo y verificar que falla**

Run: `python -m pytest tests/test_generar_snapshot_panel.py::test_instance_to_dict_responsable_uses_username_when_present -v`
Expected: FAIL — `instance_to_dict` todavía arma `"responsable"` solo con `a["email"]`, así que devuelve `"controlinternoauditorcampo9@apolo.com.py"` en vez de `"José Fonteina"`.

- [ ] **Step 7: Usar `responsables_str` en `instance_to_dict`**

En `generar_snapshot_panel.py`, cambiar el import de la línea 24-27:
```python
from exportar_tareas import (
    parse_checklist_item, parse_task_name, _dropdown_option_name, _custom_field_value,
    build_excel_lookup, resolve_excel_def,
)
```
a:
```python
from exportar_tareas import (
    parse_checklist_item, parse_task_name, _dropdown_option_name, _custom_field_value,
    build_excel_lookup, resolve_excel_def, responsables_str,
)
```

Y en `instance_to_dict` (línea 109), cambiar:
```python
        "responsable": ", ".join(a["email"] for a in task.get("assignees", []) if a.get("email")),
```
por:
```python
        "responsable": responsables_str(task),
```

- [ ] **Step 8: Correr todos los tests de Python y verificar que pasan**

Run: `python -m pytest tests/ -v`
Expected: 193 passed, 1 failed — el mismo failure preexistente y no relacionado de `test_clickup_api.py` (ver Global Constraints), más los 3 tests nuevos de este task (2 en `test_exportar_tareas.py`, 1 en `test_generar_snapshot_panel.py`) pasando junto con el resto de la suite.

- [ ] **Step 9: Commit**

```bash
git add exportar_tareas.py generar_snapshot_panel.py tests/test_exportar_tareas.py tests/test_generar_snapshot_panel.py
git commit -m "feat: mostrar el nombre real del auditor (username de ClickUp) en vez del correo"
```
