# Checklist por tarea para CRITERIOS/EVIDENCIA (NEOMARKET SA) — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reemplazar los campos de Lista `CRITERIOS T{cod}` (labels) y `EVIDENCIA {criterio}` (number) por un Checklist creado por tarea vía API, para que una tarea de ClickUp deje de mostrar los criterios/evidencia de otras tareas que comparten su misma lista de sector en NEOMARKET SA.

**Architecture:** `renovar_tareas.py::run()` crea, para cada tarea de ClickUp nueva, un checklist `"CRITERIOS"` con un item de texto por criterio (el texto incluye `— Evidencia: 0` como sufijo editable, salvo para "Sin anomalías"). `_setup_infra()` (renovar_tareas.py) y `run()` (create_tasks.py) dejan de crear los campos de Lista `CRITERIOS T{cod}`/`EVIDENCIA {criterio}`. Los campos genéricos (`TIPO DE TAREA`, `ÁREA DE CONTROL`, `COD. TAREA`, `FRECUENCIA`, `COMENTARIOS`, `RESULTADO`) no cambian.

**Tech Stack:** Python 3, `requests` (clickup_api.py), pytest.

## Global Constraints

- Spec de referencia: `docs/superpowers/specs/2026-07-01-neomarket-checklist-criterios-design.md`.
- Alcance: solo NEOMARKET SA. APOLO IMPORT SA no se toca (nunca agrupó por sector, no le aplica el problema).
- No se agregan tests de integración contra ClickUp real — es la convención existente del proyecto (ver `tests/`).
- `python -m pytest tests/ -v` debe usarse para verificar cada paso.
- **Baseline conocido:** al arrancar este plan, la suite tiene `37 passed, 1 failed` — el test que falla (`test_create_list_view_returns_existing_id_without_recreating` en `tests/test_clickup_api.py`) ya fallaba antes de este trabajo y es ajeno al cambio (no toca checklists ni campos de criterios). No lo arregles como parte de este plan; solo confirmá que sigue siendo el único fallo después de cada task.
- El shell del entorno es Windows (PowerShell/Git Bash) — usar `python`, no `python3`.

---

## Task 1: Helper `checklist_item_text`

**Files:**
- Modify: `renovar_tareas.py` (agregar función después de `_es_sin_anomalias`, línea 66)
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: `_es_sin_anomalias(criterio: str) -> bool` (ya existe en `renovar_tareas.py:64`)
- Produces: `checklist_item_text(criterio: str) -> str` — usado por Task 2 dentro de `run()`.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `tests/test_renovar_tareas.py`:

```python
def test_checklist_item_text_appends_evidencia_suffix():
    assert checklist_item_text("Sobrante") == "Sobrante — Evidencia: 0"


def test_checklist_item_text_sin_anomalias_has_no_suffix():
    assert checklist_item_text("Sin anomalías") == "Sin anomalías"


def test_checklist_item_text_sin_anomalias_case_insensitive_no_suffix():
    assert checklist_item_text("SIN ANOMALÍAS") == "SIN ANOMALÍAS"
```

Y actualizar el import en la línea 1 del mismo archivo para agregar `checklist_item_text`:

```python
from renovar_tareas import checklist_item_text, evidencia_field_name, _es_sin_anomalias, _group_by_list, folder_name_for, list_name_for
```

(La función `evidencia_field_name` se sigue importando por ahora — sus tests existentes no se toman hasta el Task 3, cuando se elimina la función junto con sus tests.)

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `python -m pytest tests/test_renovar_tareas.py -v -k checklist_item_text`
Expected: 3 `FAIL` con `ImportError: cannot import name 'checklist_item_text'`

- [ ] **Step 3: Implementar la función mínima**

En `renovar_tareas.py`, inmediatamente después de `_es_sin_anomalias` (después de la línea 65 `return " ".join(criterio.strip().lower().split()) == "sin anomalías"`), agregar:

```python


def checklist_item_text(criterio: str) -> str:
    if _es_sin_anomalias(criterio):
        return criterio
    return f"{criterio} — Evidencia: 0"
```

- [ ] **Step 4: Correr los tests para confirmar que pasan**

Run: `python -m pytest tests/test_renovar_tareas.py -v -k checklist_item_text`
Expected: 3 `PASS`

- [ ] **Step 5: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: agregar checklist_item_text para items de checklist de criterios"
```

---

## Task 2: Crear el checklist al crear cada tarea de ClickUp

**Files:**
- Modify: `renovar_tareas.py:267-289` (función `run()`, loop `for period_start, period_end in to_create`)

**Interfaces:**
- Consumes: `checklist_item_text(criterio: str) -> str` (Task 1), `client.create_checklist(task_id: str, name: str) -> str` y `client.add_checklist_item(task_id: str, checklist_id: str, item_name: str) -> None` (ya existen en `clickup_api.py:173-177`).
- Produces: efecto secundario en ClickUp (no una función nueva) — cada tarea nueva creada por `run()` recibe un checklist `"CRITERIOS"` con un item por `t["criterios"]`.

No hay test automatizado para este paso: `run()` no está cubierta por tests unitarios en el proyecto (requiere un `ClickUpClient` real, y la convención existente es no mockear la integración contra ClickUp — ver `tests/test_renovar_tareas.py`, que solo prueba funciones puras). La verificación es de regresión (paso 2) más la verificación manual del Task 6.

- [ ] **Step 1: Modificar el loop de creación de tareas**

En `renovar_tareas.py`, dentro de `run()`, el bloque actual (líneas 267-289):

```python
    for period_start, period_end in to_create:
        label     = period_label(t["frecuencia"], period_start)
        task_name = f"{base_name} - {label}"
        try:
            task_id = client.create_task(
                list_id=list_id,
                name=task_name,
                assignee_ids=assignee_ids,
                start_ms=int(period_start.timestamp() * 1000),
                due_ms=int(period_end.timestamp() * 1000),
                private=True,
                custom_fields=cf_values,
                description=description,
            )
            for wid in watcher_ids:
                client.add_watcher(task_id, wid)
            print(f"  [OK] {task_name}")
            created += 1
            existing_names.add(task_name)

        except Exception as e:
            print(f"  [ERROR] {task_name}: {e}")
            errors += 1
```

pasa a:

```python
    for period_start, period_end in to_create:
        label     = period_label(t["frecuencia"], period_start)
        task_name = f"{base_name} - {label}"
        try:
            task_id = client.create_task(
                list_id=list_id,
                name=task_name,
                assignee_ids=assignee_ids,
                start_ms=int(period_start.timestamp() * 1000),
                due_ms=int(period_end.timestamp() * 1000),
                private=True,
                custom_fields=cf_values,
                description=description,
            )
            if t.get("criterios"):
                checklist_id = client.create_checklist(task_id, "CRITERIOS")
                for criterio in t["criterios"]:
                    client.add_checklist_item(task_id, checklist_id, checklist_item_text(criterio))
            for wid in watcher_ids:
                client.add_watcher(task_id, wid)
            print(f"  [OK] {task_name}")
            created += 1
            existing_names.add(task_name)

        except Exception as e:
            print(f"  [ERROR] {task_name}: {e}")
            errors += 1
```

- [ ] **Step 2: Correr toda la suite para confirmar que no hay regresión**

Run: `python -m pytest tests/ -v`
Expected: `37 passed, 1 failed` (el mismo fallo pre-existente de `test_create_list_view_returns_existing_id_without_recreating`, listado en Global Constraints — ningún test nuevo debe fallar)

- [ ] **Step 3: Commit**

```bash
git add renovar_tareas.py
git commit -m "feat: crear checklist CRITERIOS por tarea al crear cada periodo"
```

---

## Task 3: Eliminar creación de campos de Lista CRITERIOS/EVIDENCIA en `renovar_tareas.py`

**Files:**
- Modify: `renovar_tareas.py:55-61` (eliminar `criterios_field_name` y `evidencia_field_name`)
- Modify: `renovar_tareas.py:298-319` (función `_setup_infra`, eliminar el loop de creación de campos por criterio)
- Test: `tests/test_renovar_tareas.py` (eliminar tests de `evidencia_field_name`, actualizar import)

**Interfaces:**
- Consumes: nada nuevo.
- Produces: `_setup_infra(client, space_id, empresa, sucursal, group) -> (list_id, field_ids)` sigue con la misma firma y valor de retorno; internamente ya no crea `CRITERIOS T{cod}`/`EVIDENCIA {criterio}`.

- [ ] **Step 1: Eliminar los tests de `evidencia_field_name`**

En `tests/test_renovar_tareas.py`, eliminar estas 3 funciones (líneas 4-14 del archivo original):

```python
def test_evidencia_field_name_simple_criterio():
    assert evidencia_field_name("Faltante") == "EVIDENCIA FALTANTE"


def test_evidencia_field_name_collapses_newline():
    criterio = "Diferencia entre Declaración vs sistema\nMonto Gs."
    assert evidencia_field_name(criterio) == "EVIDENCIA DIFERENCIA ENTRE DECLARACIÓN VS SISTEMA MONTO GS."


def test_evidencia_field_name_collapses_multiple_spaces():
    assert evidencia_field_name("Sobrante   de   caja") == "EVIDENCIA SOBRANTE DE CAJA"
```

Y actualizar la línea de import (línea 1) quitando `evidencia_field_name`:

```python
from renovar_tareas import checklist_item_text, _es_sin_anomalias, _group_by_list, folder_name_for, list_name_for
```

- [ ] **Step 2: Correr la suite para confirmar que sigue en el mismo baseline**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: todos los tests restantes `PASS` (ya no existen los 3 de `evidencia_field_name`)

- [ ] **Step 3: Eliminar las funciones `criterios_field_name` y `evidencia_field_name`**

En `renovar_tareas.py`, eliminar (líneas 55-61):

```python
def criterios_field_name(cod) -> str:
    return f"CRITERIOS T{cod}"


def evidencia_field_name(criterio: str) -> str:
    normalizado = " ".join(criterio.upper().split())
    return f"EVIDENCIA {normalizado}"


```

(Deja intacta la línea siguiente, `def _es_sin_anomalias(criterio: str) -> bool:`.)

- [ ] **Step 4: Eliminar el loop de creación de campos en `_setup_infra`**

El bloque actual de `_setup_infra` (líneas 298-319):

```python
def _setup_infra(client, space_id, empresa, sucursal, group: list[dict]) -> tuple:
    """Devuelve (list_id, field_ids) para un grupo de tarea_defs que comparten una lista."""
    folder_name = folder_name_for(empresa, sucursal, group)
    folder_id   = client.get_or_create_folder(space_id, folder_name)
    list_name   = list_name_for(group)
    list_id     = client.create_list(folder_id, list_name)

    field_ids = {}
    for fname, ftype in CUSTOM_FIELDS_DEF:
        field_ids[fname] = client.create_custom_field(list_id, fname, ftype)

    for tarea_def in group:
        if tarea_def.get("criterios"):
            client.create_labels_field(list_id, criterios_field_name(tarea_def["cod"]), tarea_def["criterios"])
        for criterio in tarea_def.get("criterios", []):
            if _es_sin_anomalias(criterio):
                continue
            client.create_custom_field(list_id, evidencia_field_name(criterio), "number")

    client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)
    client.create_list_view(list_id)
    return list_id, field_ids
```

pasa a:

```python
def _setup_infra(client, space_id, empresa, sucursal, group: list[dict]) -> tuple:
    """Devuelve (list_id, field_ids) para un grupo de tarea_defs que comparten una lista."""
    folder_name = folder_name_for(empresa, sucursal, group)
    folder_id   = client.get_or_create_folder(space_id, folder_name)
    list_name   = list_name_for(group)
    list_id     = client.create_list(folder_id, list_name)

    field_ids = {}
    for fname, ftype in CUSTOM_FIELDS_DEF:
        field_ids[fname] = client.create_custom_field(list_id, fname, ftype)

    client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)
    client.create_list_view(list_id)
    return list_id, field_ids
```

- [ ] **Step 5: Correr toda la suite para confirmar que no hay regresión**

Run: `python -m pytest tests/ -v`
Expected: `37 passed, 1 failed` (40 tras el Task 1 - 3 tests eliminados de `evidencia_field_name` = 37; el mismo fallo pre-existente de Global Constraints)

- [ ] **Step 6: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "fix: eliminar campos de Lista CRITERIOS/EVIDENCIA compartidos entre tareas de un sector"
```

---

## Task 4: Eliminar creación de campos de Lista CRITERIOS/EVIDENCIA en `create_tasks.py`

**Files:**
- Modify: `create_tasks.py:30-43` (import de `renovar_tareas`)
- Modify: `create_tasks.py:141-165` (función `run()`)

**Interfaces:**
- Consumes: `CUSTOM_FIELDS_DEF`, `_group_by_list`, `folder_name_for`, `list_name_for`, `RESULTADO_FIELD_NAME`, `RESULTADO_OPTIONS`, `generate_periods`, `period_label`, `run as renovar_run` (sin cambios de firma, ya existían).
- Produces: nada nuevo — `run()` mantiene su firma pública `run(empresa, año, excel_path, sucursal=None, desde=None, delete_old=True)`.

No hay tests automatizados de `create_tasks.py` en el proyecto (no existe `tests/test_create_tasks.py`); la verificación es de regresión (paso 3) y el dry-run manual del Task 5.

- [ ] **Step 1: Actualizar el import**

En `create_tasks.py`, el bloque actual (líneas 30-43):

```python
from renovar_tareas import (
    CUSTOM_FIELDS_DEF,
    criterios_field_name,
    evidencia_field_name,
    _es_sin_anomalias,
    _group_by_list,
    folder_name_for,
    list_name_for,
    RESULTADO_FIELD_NAME,
    RESULTADO_OPTIONS,
    generate_periods,
    period_label,
    run as renovar_run,
)
```

pasa a:

```python
from renovar_tareas import (
    CUSTOM_FIELDS_DEF,
    _group_by_list,
    folder_name_for,
    list_name_for,
    RESULTADO_FIELD_NAME,
    RESULTADO_OPTIONS,
    generate_periods,
    period_label,
    run as renovar_run,
)
```

- [ ] **Step 2: Simplificar la creación de campos en `run()`**

El bloque actual (líneas 141-165):

```python
            print("  Creando campos personalizados...")
            field_ids = {}
            for fname, ftype in CUSTOM_FIELDS_DEF:
                field_ids[fname] = client.create_custom_field(list_id, fname, ftype)

            vista_fields = []
            for tarea_def in group:
                if tarea_def.get("criterios"):
                    fname = criterios_field_name(tarea_def["cod"])
                    print(f"  Creando campo '{fname}' ({len(tarea_def['criterios'])} criterios)...")
                    criterio_id, _ = client.create_labels_field(list_id, fname, tarea_def["criterios"])
                    vista_fields.append(criterio_id)
                for criterio in tarea_def.get("criterios", []):
                    if _es_sin_anomalias(criterio):
                        continue
                    fname = evidencia_field_name(criterio)
                    print(f"  Creando campo '{fname}'...")
                    vista_fields.append(client.create_custom_field(list_id, fname, "number"))

            print(f"  Creando campo '{RESULTADO_FIELD_NAME}'...")
            resultado_id = client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)
            vista_fields.append(resultado_id)

            print("  Creando/actualizando vista 'Vista CI'...")
            client.create_list_view(list_id, custom_field_ids=vista_fields)
```

pasa a:

```python
            print("  Creando campos personalizados...")
            field_ids = {}
            for fname, ftype in CUSTOM_FIELDS_DEF:
                field_ids[fname] = client.create_custom_field(list_id, fname, ftype)

            print(f"  Creando campo '{RESULTADO_FIELD_NAME}'...")
            resultado_id = client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)

            print("  Creando/actualizando vista 'Vista CI'...")
            client.create_list_view(list_id, custom_field_ids=[resultado_id])
```

- [ ] **Step 3: Correr toda la suite para confirmar que no hay regresión**

Run: `python -m pytest tests/ -v`
Expected: `37 passed, 1 failed` (mismo resultado que al final del Task 3 — `create_tasks.py` no tiene tests propios, así que el conteo no cambia; nota: una versión anterior de este plan decía "34 passed" por un error aritmético que no contaba los 3 tests de `checklist_item_text` agregados en el Task 1)

- [ ] **Step 4: Verificar que el módulo importa sin errores**

Run: `python -c "import create_tasks"`
Expected: sin output ni traceback (import silencioso exitoso)

- [ ] **Step 5: Commit**

```bash
git add create_tasks.py
git commit -m "fix: eliminar campos de Lista CRITERIOS/EVIDENCIA compartidos en create_tasks.py"
```

---

## Task 5: Dry-run de validación y migración de NEOMARKET SA

**Files:** ninguno (solo ejecución de comandos existentes contra el Excel y ClickUp real)

**Interfaces:** ninguna nueva — usa los entry points ya existentes `limpiar_tareas.py` y `create_tasks.py`.

- [ ] **Step 1: Dry-run para confirmar que el agrupamiento por sector no cambió**

Run: `python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --dry-run`
Expected: mismo output que antes de este plan — folders `PANEL BOX MINGA GUAZU` / `PANEL BOX SAN JOSE`, listas por sector (`SALA VENTA`, `DEPOSITO`), sin mención a campos CRITERIOS/EVIDENCIA (el dry-run nunca los imprimió, solo cuenta de criterios por tarea — sin cambios ahí).

- [ ] **Step 2: Eliminar las listas/tareas existentes de NEOMARKET SA**

⚠️ Acción destructiva contra ClickUp real — confirmar con el usuario antes de ejecutar.

Run: `python limpiar_tareas.py --empresa "NEOMARKET SA"`
Expected: log de folders/listas eliminados en el Space de NEOMARKET SA, sin errores.

- [ ] **Step 3: Recrear NEOMARKET SA con la nueva estructura**

Run: `python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-06-26`
Expected: log de folders/listas/tareas creadas, `[OK]` por cada tarea, sin `[ERROR]`.

- [ ] **Step 4: Verificación manual en ClickUp**

Abrir en el navegador una tarea de la lista `SALA VENTA` (ej. "Tarea 55: ... - 2026-06-26") y confirmar:
- Tiene un checklist `CRITERIOS` con items como `"Sobrante — Evidencia: 0"`.
- **No** aparecen campos `CRITERIOS T65`, `CRITERIOS T130`, ni `EVIDENCIA` de otras tareas de la misma lista en la sección de Custom Fields del detalle de tarea.
- Los campos genéricos (`TIPO DE TAREA`, `ÁREA DE CONTROL`, `COD. TAREA`, `FRECUENCIA`, `COMENTARIOS`, `RESULTADO`) siguen presentes con su valor propio.

- [ ] **Step 5: Commit (si hubo algún ajuste manual de código durante la verificación)**

Si la verificación manual no requirió cambios de código, no hay commit en este paso — el plan termina en el Task 4. Si se detectó algo a corregir, documentarlo y volver a un task anterior en vez de parchear ad-hoc.

---

## Self-Review

- **Cobertura del spec:** Cambio 1 (helper) → Task 1. Cambio 2 (wiring en `run()`) → Task 2. Cambio 3 (eliminar campos de Lista en `_setup_infra` y `create_tasks.py`) → Tasks 3-4. Migración → Task 5. Testing → Tasks 1 y 3. Fuera de alcance (APOLO, filtros por evidencia, RESULTADO/campos genéricos) → no se tocan en ningún task, consistente con el spec.
- **Placeholders:** ninguno — todos los steps tienen código completo o comandos exactos con output esperado.
- **Consistencia de tipos/firmas:** `checklist_item_text(criterio: str) -> str` se usa igual en Task 1 (definición) y Task 2 (uso en `run()`). `_setup_infra(client, space_id, empresa, sucursal, group) -> (list_id, field_ids)` mantiene su firma entre Task 3 y sus consumidores (`renovar_tareas.py::main()`, no modificado en este plan). `create_checklist`/`add_checklist_item` se usan con la firma exacta ya documentada en `clickup_api.py`.
