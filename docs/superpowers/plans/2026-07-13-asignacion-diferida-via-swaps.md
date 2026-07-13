# Asignación diferida vía reasignar_auditor.py — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dejar de intentar asignar auditores al crear tareas (falla en silencio porque el guest todavía no tiene acceso a su List en este plan de ClickUp) — las tareas se crean sin asignado, y `reasignar_auditor.py` pasa a ser el único mecanismo de asignación, tanto para la primera asignación como para rotaciones futuras.

**Architecture:** `renovar_tareas.run()` gana un parámetro `assign: bool = True` que, en `False`, fuerza `assignee_ids=[]` sin resolver correos — usado solo por `create_tasks.py`. `renovar_tareas.py` (cron diario) sigue llamando sin ese flag (default `True`), sin cambio de comportamiento. `reasignar_auditor.py` gana la capacidad de aceptar `CORREO_ANTERIOR` vacío en `swaps.xlsx`, tratándolo como "sin auditor previo": busca subtareas abiertas sin ningún asignado en esa List (nunca la contenedora) y les asigna `CORREO_NUEVO` directo, sin intentar revocar nada. `checklist_permisos.py` se elimina — ya no encaja en este flujo.

**Contexto (por qué):** Se verificó contra el ClickUp real (recreación de NEOMARKET SA, 2026-07-13) que `update_task_assignees` devuelve **400 Bad Request** al intentar asignar un guest sin acceso a la List, y que `create_task` con un guest sin acceso simplemente crea la tarea con `assignees: []` sin error (falla en silencio). Como el sharing de List por API no funciona en este plan (confirmado, ver `CLAUDE.md`), la única secuencia que funciona es: crear sin asignar → compartir la List a mano → recién ahí asignar por API (ya con acceso).

## Global Constraints

- `renovar_tareas.py` corrido standalone (cron diario) debe mantener el comportamiento actual EXACTO (sigue asignando vía `CORREO RESPONSABLE`) — cero regresión.
- La tarea contenedora nunca se asigna, con o sin el flag nuevo — sin cambios ahí.
- `tasks_to_reassign` no debe reasignar tareas contenedoras aunque tengan `assignees` vacío — distinguir por `task.get("parent") is not None`.
- Sin tests de integración contra ClickUp real — mocks (`MagicMock` o `requests.Session.request` patcheado) en todos los tests, mismo patrón que el resto del proyecto.
- `sys.stdout.reconfigure(encoding="utf-8")` al inicio de `main()` en scripts que imprimen (ya establecido, sin cambios).

---

## Task 1: Eliminar `checklist_permisos.py`

**Files:**
- Delete: `checklist_permisos.py`
- Delete: `tests/test_checklist_permisos.py`
- Modify: `CLAUDE.md` (quitar las referencias al script)

**Interfaces:** Ninguna — este script no es consumido por ningún otro módulo del proyecto (`grep -r checklist_permisos *.py` fuera de su propio archivo y su test no debe devolver nada).

- [ ] **Step 1: Verificar que nada más lo importa**

Run: `grep -rn "checklist_permisos" --include="*.py" . `
Expected: solo aparece en `checklist_permisos.py` y `tests/test_checklist_permisos.py` — ningún otro archivo `.py` lo importa.

- [ ] **Step 2: Eliminar los dos archivos**

```bash
git rm checklist_permisos.py tests/test_checklist_permisos.py
```

- [ ] **Step 3: Quitar las referencias en `CLAUDE.md`**

Quitar del bloque de comandos bajo `## Cómo ejecutar`:

```bash
# Generar checklist de a quién compartir cada List (sucursal) de ClickUp
# (para la limpieza manual: sacar el acceso a nivel de Folder, compartir cada List por separado)
python checklist_permisos.py --excel ci_clickup.xlsx
python checklist_permisos.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
```

Y quitar la línea de `checklist_permisos.py` en la lista de archivos de `## Arquitectura` si existe una entrada para él (no la hay como línea de árbol de archivos — solo aparece en el bloque de comandos y en la sección de permisos, que se reescribe completa en Task 5).

- [ ] **Step 4: Correr la suite completa para confirmar que no quedó nada roto**

Run: `python -m pytest tests/ -q`
Expected: mismo resultado que antes de este cambio (144 passed, 1 failed — la falla pre-existente no relacionada de `test_create_list_view_returns_existing_id_without_recreating`), menos los 6 tests de `test_checklist_permisos.py` que ya no existen.

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md
git commit -m "chore: eliminar checklist_permisos.py, ya no aplica con asignacion diferida"
```

---

## Task 2: `renovar_tareas.py` — parámetro `assign` en `run()`

**Files:**
- Modify: `renovar_tareas.py`
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: nada nuevo.
- Produces: `run(tarea_def, año, desde=None, client=None, members=None, admin_id=None, list_id=None, container_id=None, field_ids=None, watcher_ids=None, assign=True)` — nuevo parámetro `assign`, default `True` (compatibilidad total con todos los llamadores existentes que no lo pasan).

- [ ] **Step 1: Escribir los tests que fallan**

Agregar a `tests/test_renovar_tareas.py`, después de `test_run_creates_subtask_scoped_to_its_own_container_not_siblings` (línea 388) y antes de `test_main_resolves_space_by_fixed_constant`:

```python
def test_run_assign_false_crea_sin_asignados_pese_a_correos_validos():
    from unittest.mock import patch

    class _FixedDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 6, 15, 10, 0, 0, tzinfo=tz)

    t = {
        "cod": 55, "nombre": "Arqueo riñoneras", "empresa": "NEOMARKET SA",
        "tipo": "CAMPO", "area": "Finanzas", "frecuencia": "Mensual",
        "correos": ["auditor@apolo.com.py"], "criterios": [],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }
    client = MagicMock()
    client.create_task.return_value = "sub_1"
    client.get_all_tasks.return_value = []

    with patch("renovar_tareas.datetime", _FixedDatetime):
        run(
            tarea_def=t, año=2026, desde=datetime(2026, 6, 1, tzinfo=timezone.utc),
            client=client, members={"auditor@apolo.com.py": 999}, admin_id=1,
            list_id="list_xyz", container_id="container_A",
            field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                       "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
            watcher_ids=[1],
            assign=False,
        )

    assert client.create_task.call_args.kwargs["assignee_ids"] == []


def test_run_assign_true_por_defecto_sigue_asignando_igual_que_antes():
    from unittest.mock import patch

    class _FixedDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 6, 15, 10, 0, 0, tzinfo=tz)

    t = {
        "cod": 55, "nombre": "Arqueo riñoneras", "empresa": "NEOMARKET SA",
        "tipo": "CAMPO", "area": "Finanzas", "frecuencia": "Mensual",
        "correos": ["auditor@apolo.com.py"], "criterios": [],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }
    client = MagicMock()
    client.create_task.return_value = "sub_1"
    client.get_all_tasks.return_value = []

    with patch("renovar_tareas.datetime", _FixedDatetime):
        run(
            tarea_def=t, año=2026, desde=datetime(2026, 6, 1, tzinfo=timezone.utc),
            client=client, members={"auditor@apolo.com.py": 999}, admin_id=1,
            list_id="list_xyz", container_id="container_A",
            field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                       "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
            watcher_ids=[1],
        )

    assert client.create_task.call_args.kwargs["assignee_ids"] == [999]


def test_run_bajo_demanda_assign_false_crea_sin_asignados():
    t = _tarea_bajo_demanda()
    client = MagicMock()
    client.create_task.return_value = "task_1"
    client.get_all_tasks.return_value = []

    run(
        tarea_def=t, año=2026,
        client=client, members={"auditor@apolo.com.py": 999}, admin_id=1,
        list_id="list_xyz", container_id="container_A",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        watcher_ids=[1],
        assign=False,
    )

    assert client.create_task.call_args.kwargs["assignee_ids"] == []
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_renovar_tareas.py -k assign_false -v`
Expected: FAIL con `TypeError: run() got an unexpected keyword argument 'assign'`

- [ ] **Step 3: Implementar el parámetro `assign`**

En `renovar_tareas.py`, reemplazar la firma y el cuerpo de `run()` (líneas 335-364, la parte antes de `periods = generate_periods(...)`):

```python
def run(tarea_def: dict, año: int, desde: datetime = None,
        client: ClickUpClient = None, members: dict = None,
        admin_id: int = None, list_id: str = None, container_id: str = None,
        field_ids: dict = None, watcher_ids: list = None, assign: bool = True):
    """
    Crea subtareas (una por período faltante) de UNA definición de tarea,
    dentro de su tarea contenedora (container_id).
    Requiere que client/members/admin_id/list_id/container_id/field_ids ya estén listos.
    assign=False fuerza assignee_ids=[] sin resolver correos — usado por create_tasks.py,
    que crea las tareas antes de que el auditor tenga acceso compartido a la List
    (ver CLAUDE.md, seccion Permisos de auditores guest).
    """
    if not all([client, members is not None, admin_id, list_id, container_id, field_ids]):
        raise ValueError("run() requiere client, members, admin_id, list_id, container_id y field_ids.")
    if watcher_ids is None:
        watcher_ids = [admin_id]

    t       = tarea_def
    empresa = t["empresa"]
    now     = datetime.now(timezone.utc)

    all_list_tasks  = client.get_all_tasks(list_id, include_subtasks=True)
    container_tasks = [task for task in all_list_tasks if task.get("parent") == container_id]
    existing_names  = {task["name"] for task in container_tasks}

    base_name = f"Tarea {t['cod']}: {t['nombre']}"

    if t["frecuencia"] == FRECUENCIA_BAJO_DEMANDA:
        _run_bajo_demanda(t, empresa, base_name, container_tasks, existing_names, now,
                           client, list_id, container_id, field_ids, members, watcher_ids,
                           assign=assign)
        return

    periods   = generate_periods(t["frecuencia"], año, now, desde=desde)
```

Reemplazar el cálculo de `assignee_ids` en el resto de `run()` (líneas 379-382):

```python
    assignee_ids = [members[e] for e in t["correos"] if e in members]
    missing      = [e for e in t["correos"] if e not in members]
    if missing:
        print(f"  [WARN] Correos no encontrados: {missing}")
```

por:

```python
    if assign:
        assignee_ids = [members[e] for e in t["correos"] if e in members]
        missing      = [e for e in t["correos"] if e not in members]
        if missing:
            print(f"  [WARN] Correos no encontrados: {missing}")
    else:
        assignee_ids = []
```

Actualizar `_run_bajo_demanda` (líneas 272-302) para aceptar y respetar el mismo flag:

```python
def _run_bajo_demanda(t: dict, empresa: str, base_name: str, container_tasks: list,
                       existing_names: set, now: datetime,
                       client: ClickUpClient, list_id: str, container_id: str,
                       field_ids: dict, members: dict, watcher_ids: list,
                       assign: bool = True) -> None:
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    print(f"\n[{now_str}] '{base_name}' [S/necesidad]")

    prefix = f"{base_name} - "
    mis_instancias = [task for task in container_tasks if task["name"].startswith(prefix)]
    if any(task["status"]["type"] != "closed" for task in mis_instancias):
        print("  [--] Ya hay una instancia abierta, no se crea otra.")
        return

    hoy = now.strftime("%Y-%m-%d")
    task_name = f"{base_name} - {hoy}"
    if task_name in existing_names:
        print(f"  [--] Ya se creó una instancia hoy ({task_name}).")
        return

    if assign:
        assignee_ids = [members[e] for e in t["correos"] if e in members]
        missing      = [e for e in t["correos"] if e not in members]
        if missing:
            print(f"  [WARN] Correos no encontrados: {missing}")
    else:
        assignee_ids = []

    cf_values   = build_custom_field_values(t, field_ids)
    description = build_doc_content(t, empresa)
    start_ms    = int(now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp() * 1000)

    ok = _crear_tarea(t, empresa, task_name, start_ms, None,
                       client, list_id, container_id, assignee_ids, cf_values, description, watcher_ids)
    print(f"  Resumen: {1 if ok else 0} creada | {0 if ok else 1} error.")
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: todos PASS, incluidos los 3 nuevos y todos los preexistentes sin cambios (el default `assign=True` preserva el comportamiento actual byte a byte).

- [ ] **Step 5: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: agregar parametro assign a run() para crear tareas sin asignar"
```

---

## Task 3: `create_tasks.py` — crear sin asignar

**Files:**
- Modify: `create_tasks.py`
- Test: `tests/test_create_tasks.py`

**Interfaces:**
- Consumes: `renovar_tareas.run(..., assign=False)` (Task 2).

- [ ] **Step 1: Escribir el test que falla**

Agregar a `tests/test_create_tasks.py`:

```python
def test_run_calls_renovar_run_with_assign_false():
    from unittest.mock import patch, MagicMock

    tareas = [
        {"cod": 70, "nombre": "Arqueo caja fuerte", "empresa": "NEOMARKET SA", "sucursal": "BOX MINGA GUAZU",
         "sector": "", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": ["auditor9@apolo.com.py"], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    import os
    os.environ["CLICKUP_API_KEY"] = "key"
    os.environ["CLICKUP_TEAM_ID"] = "team1"
    os.environ["CLICKUP_ADMIN_EMAIL"] = "admin@apolo.com.py"

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1, "auditor9@apolo.com.py": 9}
    mock_client.get_or_create_folder.return_value = "folder_1"
    mock_client.create_list.return_value = "list_1"
    mock_client.create_custom_field.return_value = "field_1"
    mock_client.create_dropdown_field.return_value = "resultado_1"
    mock_client.get_all_tasks.return_value = []
    mock_client.create_task.return_value = "container_1"
    mock_client.add_guest_to_list.return_value = True

    with patch("create_tasks.parse_excel", return_value=tareas), \
         patch("create_tasks.ClickUpClient", return_value=mock_client), \
         patch("create_tasks.renovar_run") as mock_renovar_run:
        create_tasks.run("NEOMARKET SA", 2026, "dummy.xlsx")

    assert mock_renovar_run.call_args.kwargs["assign"] is False
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `python -m pytest tests/test_create_tasks.py -k assign_false -v`
Expected: FAIL — `renovar_run` se llama sin `assign` en sus kwargs (`KeyError: 'assign'`).

- [ ] **Step 3: Pasar `assign=False` en el call site**

En `create_tasks.py`, dentro de `run()`, el bloque actual (líneas 162-175):

```python
            for tarea_def in group:
                print("    Creando subtareas por periodo...")
                renovar_run(
                    tarea_def=tarea_def,
                    año=año,
                    desde=desde,
                    client=client,
                    members=members,
                    admin_id=admin_id,
                    list_id=list_id,
                    container_id=container_id,
                    field_ids=field_ids,
                    watcher_ids=watcher_ids,
                )
```

pasa a:

```python
            for tarea_def in group:
                print("    Creando subtareas por periodo...")
                renovar_run(
                    tarea_def=tarea_def,
                    año=año,
                    desde=desde,
                    client=client,
                    members=members,
                    admin_id=admin_id,
                    list_id=list_id,
                    container_id=container_id,
                    field_ids=field_ids,
                    watcher_ids=watcher_ids,
                    assign=False,
                )
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_create_tasks.py -v`
Expected: todos PASS.

- [ ] **Step 5: Commit**

```bash
git add create_tasks.py tests/test_create_tasks.py
git commit -m "feat: create_tasks.py crea las subtareas sin asignar auditor"
```

---

## Task 4: `reasignar_auditor.py` — soportar `CORREO_ANTERIOR` vacío (primera asignación)

**Files:**
- Modify: `reasignar_auditor.py`
- Test: `tests/test_reasignar_auditor.py`

**Interfaces:**
- Produces: `parse_swaps` tolera `CORREO_ANTERIOR` vacío/NaN → `correo_anterior: ""` en el dict. `tasks_to_reassign(client, list_id, old_id)` acepta `old_id=None` → matchea subtareas (no contenedoras) abiertas sin ningún asignado. `reassign_task(client, task, old_id, new_id, dry_run=False)` acepta `old_id=None` → `rem=[]`. `sync_list_guest_access(..., old_id, new_id, dry_run=False)` acepta `old_id=None` → omite el intento de revocar.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar a `tests/test_reasignar_auditor.py`. Primero, actualizar el helper `_task` (línea 71-77) para aceptar `parent` (default `"container_1"`, representando una subtarea normal — los tests existentes de `tasks_to_reassign` no pasan `parent`, así que quedan con ese default y siguen comportándose igual):

```python
def _task(name, status_type, assignee_ids, parent="container_1"):
    return {
        "id": f"id_{name}",
        "name": name,
        "status": {"type": status_type},
        "assignees": [{"id": aid, "email": f"{aid}@apolo.com.py"} for aid in assignee_ids],
        "parent": parent,
    }
```

Actualizar `test_tasks_to_reassign_excludes_container_without_assignees` (línea 100-103) para reflejar que ahora la exclusión de contenedoras se hace explícitamente por `parent=None`, no solo por assignees vacíos:

```python
def test_tasks_to_reassign_excludes_container_without_assignees():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("SALA VENTA", "open", [], parent=None)]
    assert tasks_to_reassign(client, "list_1", old_id=111) == []
```

Agregar, después de `test_tasks_to_reassign_includes_task_with_co_responsable` (línea 106-111):

```python
def test_tasks_to_reassign_con_old_id_none_matchea_subtareas_sin_asignar():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [])]
    result = tasks_to_reassign(client, "list_1", old_id=None)
    assert [t["name"] for t in result] == ["Tarea 1"]


def test_tasks_to_reassign_con_old_id_none_excluye_contenedora_sin_asignar():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("SALA VENTA", "open", [], parent=None)]
    assert tasks_to_reassign(client, "list_1", old_id=None) == []


def test_tasks_to_reassign_con_old_id_none_excluye_tareas_ya_asignadas():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [999])]
    assert tasks_to_reassign(client, "list_1", old_id=None) == []
```

Agregar tests para `reassign_task` con `old_id=None`, después de `test_reassign_task_returns_false_on_api_error` (línea 129-134):

```python
def test_reassign_task_con_old_id_none_no_intenta_remover_nada():
    client = MagicMock()
    task = _task("Tarea 1", "open", [])
    ok = reassign_task(client, task, old_id=None, new_id=222)
    assert ok is True
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[])
```

Agregar tests para `sync_list_guest_access` con `old_id=None`, junto a los demás tests de esa función:

```python
def test_sync_list_guest_access_old_id_none_no_intenta_revocar(capsys):
    client = MagicMock()
    client.add_guest_to_list.return_value = True

    reasignar_auditor.sync_list_guest_access(
        client, "list_1", "CDE", "", "b@apolo.com.py",
        old_id=None, new_id=222,
    )

    client.add_guest_to_list.assert_called_once_with("list_1", 222)
    client.remove_guest_from_list.assert_not_called()
```

Agregar tests para `parse_swaps` tolerando `CORREO_ANTERIOR` vacío, junto a `test_parse_swaps_returns_list_of_dicts`:

```python
def test_parse_swaps_tolera_correo_anterior_vacio(tmp_path):
    data = {
        "EMPRESA": ["NEOMARKET SA"],
        "SUCURSAL": ["BOX ABASTO"],
        "CORREO_ANTERIOR": [None],
        "CORREO_NUEVO": ["c@apolo.com.py"],
    }
    path = tmp_path / "swaps.xlsx"
    pd.DataFrame(data).to_excel(path, index=False)

    swaps = parse_swaps(str(path))

    assert swaps == [
        {"empresa": "NEOMARKET SA", "sucursal": "BOX ABASTO",
         "correo_anterior": "", "correo_nuevo": "c@apolo.com.py"},
    ]
```

Agregar un test de integración de `process_swap` con `CORREO_ANTERIOR` vacío, junto a los demás tests de `process_swap`:

```python
def test_process_swap_correo_anterior_vacio_asigna_directo():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 50: Arqueos de Tesorería - Julio 2026", "open", [])]
    members = {"c@apolo.com.py": 222}

    swap = {"empresa": "NEOMARKET SA", "sucursal": "BOX ABASTO",
            "correo_anterior": "", "correo_nuevo": "c@apolo.com.py"}

    result = process_swap(swap, client, "space_1", members)

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with(
        "id_Tarea 50: Arqueos de Tesorería - Julio 2026", add=[222], rem=[]
    )
    client.remove_guest_from_list.assert_not_called()
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_reasignar_auditor.py -k "old_id_none or correo_anterior_vacio" -v`
Expected: varios FAIL — `tasks_to_reassign`/`reassign_task`/`sync_list_guest_access` no aceptan `None` todavía, `parse_swaps` no tolera celda vacía, `process_swap` no maneja `correo_anterior=""`.

- [ ] **Step 3: Implementar el soporte para `old_id=None` / `correo_anterior` vacío**

En `reasignar_auditor.py`, reemplazar `parse_swaps` (líneas 32-46):

```python
def parse_swaps(path: str) -> list[dict]:
    df = pd.read_excel(path, header=0, engine="openpyxl")
    missing_cols = [c for c in SWAP_COLUMNS if c not in df.columns]
    if missing_cols:
        raise ValueError(f"Faltan columnas en el archivo de swaps: {missing_cols}")

    swaps = []
    for _, row in df.iterrows():
        anterior_raw = row.get("CORREO_ANTERIOR")
        correo_anterior = str(anterior_raw).strip() if pd.notna(anterior_raw) else ""
        swaps.append({
            "empresa": str(row["EMPRESA"]).strip(),
            "sucursal": str(row["SUCURSAL"]).strip(),
            "correo_anterior": correo_anterior,
            "correo_nuevo": str(row["CORREO_NUEVO"]).strip(),
        })
    return swaps
```

Reemplazar `tasks_to_reassign` (líneas 63-69):

```python
def tasks_to_reassign(client, list_id: str, old_id: int) -> list:
    """old_id=None: primera asignación — matchea subtareas abiertas SIN ningún
    asignado (nunca la contenedora, identificada por parent=None). old_id=int:
    rotación normal — matchea subtareas donde old_id ya es assignee."""
    tasks = client.get_all_tasks(list_id, include_subtasks=True)
    matches = []
    for task in tasks:
        if task["status"]["type"] == "closed":
            continue
        if task.get("parent") is None:
            continue
        assignee_ids = [a["id"] for a in task.get("assignees", [])]
        if old_id is None:
            if not assignee_ids:
                matches.append(task)
        elif old_id in assignee_ids:
            matches.append(task)
    return matches
```

Reemplazar `reassign_task` (líneas 72-82), solo la línea de `update_task_assignees`:

```python
def reassign_task(client, task: dict, old_id: int, new_id: int, dry_run: bool = False) -> bool:
    if dry_run:
        print(f"  [DRY-RUN] {task['name']}")
        return True
    try:
        rem = [old_id] if old_id is not None else []
        client.update_task_assignees(task["id"], add=[new_id], rem=rem)
        print(f"  [OK] {task['name']}")
        return True
    except Exception as e:
        print(f"  [ERROR] {task['name']}: {e}")
        return False
```

Reemplazar `sync_list_guest_access` completo:

```python
def sync_list_guest_access(client, list_id: str, sucursal: str,
                            correo_anterior: str, correo_nuevo: str,
                            old_id: int, new_id: int, dry_run: bool = False) -> None:
    """Comparte la List con el auditor nuevo y revoca el acceso del anterior.
    old_id=None (primera asignación, sin auditor previo): solo comparte, no
    intenta revocar nada. Si la API de guest-sharing no está disponible (plan
    no Enterprise), no aborta: imprime la instrucción manual equivalente."""
    if dry_run:
        if old_id is None:
            print(f"  [DRY-RUN] Compartir List '{sucursal}' con {correo_nuevo} (sin auditor anterior)")
        else:
            print(f"  [DRY-RUN] Compartir List '{sucursal}' con {correo_nuevo} y revocar acceso de {correo_anterior}")
        return

    if client.add_guest_to_list(list_id, new_id):
        print(f"  [OK] List '{sucursal}' compartida con {correo_nuevo}")
    else:
        print(f"  [ACCIÓN MANUAL] Compartir la List '{sucursal}' con {correo_nuevo} desde la UI de ClickUp")

    if old_id is None:
        return

    if client.remove_guest_from_list(list_id, old_id):
        print(f"  [OK] Acceso de List revocado para {correo_anterior} en '{sucursal}' (verificar que no quede acceso heredado de Folder)")
    else:
        print(f"  [ACCIÓN MANUAL] Revocar el acceso de {correo_anterior} a la List '{sucursal}' desde la UI de ClickUp")
```

Actualizar `process_swap` (líneas 85-128) para tratar `correo_anterior == ""` como "sin auditor previo" en vez de pasar por el chequeo de "correo no encontrado en el workspace" y el chequeo de "mismo correo":

```python
def process_swap(swap: dict, client, space_id: str, members: dict, dry_run: bool = False) -> dict:
    empresa         = swap["empresa"]
    sucursal        = swap["sucursal"]
    correo_anterior = swap["correo_anterior"]
    correo_nuevo    = swap["correo_nuevo"]

    print(f"\n{empresa} / {sucursal}: {correo_anterior or '(sin asignar)'} -> {correo_nuevo}")

    folder_id = find_folder_id(client, space_id, empresa)
    if folder_id is None:
        print(f"  [ERROR] No existe el folder '{empresa}'")
        return {"reasignadas": 0, "errores": 1}

    list_id = find_list_id(client, folder_id, sucursal)
    if list_id is None:
        print(f"  [ERROR] No existe la lista '{sucursal}' en el folder '{empresa}'")
        return {"reasignadas": 0, "errores": 1}

    correos_a_validar = [e for e in (correo_anterior, correo_nuevo) if e]
    missing = [e for e in correos_a_validar if e not in members]
    if missing:
        print(f"  [ERROR] Correos no encontrados en el workspace: {missing}")
        return {"reasignadas": 0, "errores": 1}

    if correo_anterior and correo_anterior == correo_nuevo:
        print("  [--] Sin cambios (correo anterior == correo nuevo)")
        return {"reasignadas": 0, "errores": 0}

    old_id = members[correo_anterior] if correo_anterior else None
    new_id = members[correo_nuevo]

    sync_list_guest_access(client, list_id, sucursal, correo_anterior, correo_nuevo,
                            old_id, new_id, dry_run=dry_run)

    tasks = tasks_to_reassign(client, list_id, old_id)
    if not tasks:
        print("  [--] 0 tareas abiertas con ese auditor")
        return {"reasignadas": 0, "errores": 0}

    reasignadas = errores = 0
    for task in tasks:
        if reassign_task(client, task, old_id, new_id, dry_run=dry_run):
            reasignadas += 1
        else:
            errores += 1

    print(f"  Resumen: {reasignadas} reasignadas | {errores} errores.")
    return {"reasignadas": reasignadas, "errores": errores}
```

- [ ] **Step 4: Correr la suite completa de `reasignar_auditor.py` y verificar que pasa**

Run: `python -m pytest tests/test_reasignar_auditor.py -v`
Expected: todos PASS, incluidos los preexistentes (el helper `_task` con `parent="container_1"` por default preserva el comportamiento de los tests viejos de `tasks_to_reassign`, que nunca inspeccionaban `parent`).

- [ ] **Step 5: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py
git commit -m "feat: reasignar_auditor.py soporta CORREO_ANTERIOR vacio para primera asignacion"
```

---

## Task 5: `CLAUDE.md` — documentar el nuevo flujo

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Reescribir la sección "Permisos de auditores guest: acceso por List, no por Folder"**

Reemplazar la sección completa (desde `## Permisos de auditores guest...` hasta antes de `## Frecuencia "S/necesidad"`) por:

```markdown
## Permisos de auditores guest: acceso por List, no por Folder

Los auditores están dados de alta en el workspace de ClickUp como **Guests**. El acceso compartido debe darse siempre a nivel de **List** (una sucursal), nunca a nivel de **Folder** (una empresa) — el acceso a Folder se hereda automáticamente a todas las Lists de adentro, exponiendo las tareas de todas las sucursales (y sus auditores) a cualquier guest que tenga ese acceso. El flag `"private": True` con el que se crean las tareas no evita esto: solo protege frente a alguien sin ningún acceso al contenedor, no frente a un guest que ya tiene acceso al Folder.

**Confirmado en este workspace (2026-07-13):** ni el sharing de List por API (`add_guest_to_list`/`remove_guest_from_list`) ni la asignación directa de un guest sin acceso a la List funcionan de punta a punta en este plan de ClickUp:
- `update_task_assignees` (usado por `reasignar_auditor.py`) devuelve **400 Bad Request** si el guest no tiene la List compartida — no fallo silencioso, error real (atrapado, no rompe el script).
- `create_task` con un guest sin acceso a la List crea la tarea igual, pero con `assignees: []` — falla en silencio, sin error.

Por eso el flujo se invirtió: **las tareas se crean siempre sin asignar, y la asignación se hace después, vía `reasignar_auditor.py`, una vez que el guest ya tiene la List compartida.**

- `create_tasks.py` crea las subtareas con `renovar_tareas.run(..., assign=False)` — nunca intenta asignar auditor al crear. `renovar_tareas.py` (cron diario) sigue llamando a `run()` sin ese flag (`assign=True` por default) — los períodos nuevos de una sucursal ya establecida se asignan igual que siempre, porque para entonces el auditor ya tiene la List compartida.
- `reasignar_auditor.py` es el único mecanismo de asignación. Soporta dos casos según `swaps.xlsx`:
  - `CORREO_ANTERIOR` con valor: rotación normal — reasigna las tareas abiertas de ese auditor al nuevo.
  - `CORREO_ANTERIOR` **vacío**: primera asignación — busca subtareas abiertas de esa List sin ningún asignado (nunca la contenedora) y les asigna `CORREO_NUEVO` directo, sin intentar revocar nada.
- `sync_list_guest_access` (llamado desde `process_swap`) intenta compartir la List con el auditor nuevo (y revocar la del anterior, si lo hay) vía `ClickUpClient.add_guest_to_list`/`remove_guest_from_list` — ambos devuelven `False` (sin excepción) si la API no lo permite, y el script imprime `[ACCIÓN MANUAL]` con la List y el correo exactos, sin abortar.
- Asume que **una List tiene un solo auditor responsable a la vez** (confirmado: no hay sectores de una misma sucursal con auditores distintos simultáneos).
- **Flujo recomendado, en este orden** (compartir SIEMPRE antes de asignar, porque la asignación falla con 400 si el guest todavía no tiene acceso):
  1. `python create_tasks.py --empresa "X" --anio 2026 --excel ci_clickup.xlsx` (o esperar a que `renovar_tareas.py` cree el período) — la tarea queda sin asignar.
  2. Compartir manualmente la List con el auditor correspondiente en la UI de ClickUp (el sharing por API no funciona en este plan).
  3. `python reasignar_auditor.py --swaps swaps.xlsx` con `CORREO_ANTERIOR` vacío para una primera asignación, o con el correo real para una rotación — asigna la(s) tarea(s) ahora que el guest ya tiene acceso.
  4. Si es una rotación (había un auditor anterior), revocarle manualmente el acceso a la List en la UI.
  5. Actualizar `CORREO RESPONSABLE` en `ci_clickup.xlsx` para esa fila/sucursal — si no se hace, la próxima corrida de `renovar_tareas.py` sigue intentando asignar (y fallando en silencio) al auditor viejo en los períodos nuevos.
- Limpieza inicial (una sola vez, manual): quitar el acceso a nivel de Folder que hoy tienen los auditores guest y compartir cada List individualmente con su responsable vigente.
- **Riesgo sin verificar:** `permission_level="view"` (el default de `add_guest_to_list`) asume que el guest no necesita edición a nivel de List porque ya edita sus propias tareas asignadas — esto no está verificado contra el ClickUp real. Si un auditor no puede tildar su checklist o cambiar `5 RESULTADO` con ese nivel de permiso, hay que subir el nivel (ej. a `"edit"`) en el default de `add_guest_to_list` (`clickup_api.py`).
```

- [ ] **Step 2: Actualizar el comentario del bloque de `reasignar_auditor.py` en "Cómo ejecutar"**

Reemplazar:

```bash
# Reasignar auditor responsable de una o varias sucursales (rotación de auditores)
# swaps.xlsx: columnas EMPRESA, SUCURSAL, CORREO_ANTERIOR, CORREO_NUEVO
# El plan de ClickUp de este workspace no soporta compartir/revocar List por API (confirmado,
# ver seccion "Permisos de auditores guest") -> el output incluye [ACCION MANUAL] con la List
# y los correos exactos para hacerlo a mano en la UI despues de correr esto.
python reasignar_auditor.py --swaps swaps.xlsx --dry-run
python reasignar_auditor.py --swaps swaps.xlsx
```

por:

```bash
# Reasignar auditor responsable de una o varias sucursales (primera asignacion o rotacion)
# swaps.xlsx: columnas EMPRESA, SUCURSAL, CORREO_ANTERIOR, CORREO_NUEVO
# CORREO_ANTERIOR vacio = primera asignacion (la tarea se creo sin asignar, ver seccion
# "Permisos de auditores guest"). El plan de ClickUp de este workspace no soporta compartir
# List por API (confirmado) -> el output incluye [ACCION MANUAL] con la List y los correos
# exactos para compartir/revocar a mano en la UI ANTES de que la asignacion funcione.
python reasignar_auditor.py --swaps swaps.xlsx --dry-run
python reasignar_auditor.py --swaps swaps.xlsx
```

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar flujo de asignacion diferida via reasignar_auditor.py"
```

## Fuera de alcance

- Arreglar las 11 tareas ya creadas sin asignar en NEOMARKET SA (BOX ABASTO, BOX ARATIRI, BOX CAPIATA R1, BOX LUQUE, BOX MARIANO, BOX MOG, BOX SAN JOSE, CD VILLA ELISA, CPA PANADERIA, LJ GRAL AQUINO, MATRIZ) — se corrige aparte, después de este plan, una vez que el usuario comparta las Lists a mano.
- Verificar `permission_level="view"` contra el ClickUp real — riesgo ya documentado, pendiente de prueba en producción.
- Cambios a `excel_parser.py`, `doc_builder.py`, `exportar_tareas.py` — no consumen `assign` ni el nuevo comportamiento de `reasignar_auditor.py`.
