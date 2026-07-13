# Reasignar auditor sincronizado con `ci_clickup.xlsx` (sin `swaps.xlsx`) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `reasignar_auditor.py` deja de depender de un archivo `swaps.xlsx` y en su lugar compara directamente contra `ci_clickup.xlsx` — si el auditor asignado hoy en ClickUp para una sucursal no coincide con su `CORREO RESPONSABLE` agregado del Excel, lo reasigna.

**Architecture:** Tres funciones nuevas reemplazan el flujo de swaps: `expected_correos_by_sucursal` (agrupa el Excel por sucursal, igual que `_responsables_for_sucursal` de `create_tasks.py`), `open_subtareas` (trae las subtareas abiertas de una List) y `sync_sucursal` (compara cada subtarea contra el correo esperado, reasigna las que difieren, sincroniza guest access de la List si hubo cambios). `main()` se reescribe para leer `--excel` (+ `--empresa`/`--sucursal` opcionales) en vez de `--swaps`. Se elimina todo el código de swaps: `parse_swaps`, `SWAP_COLUMNS`, `process_swap`, `tasks_to_reassign`, `reassign_task`, `sync_list_guest_access`.

**Tech Stack:** Python 3, `requests` (vía `clickup_api.ClickUpClient`), `pandas`/`openpyxl` (ya encapsulado en `excel_parser.parse_excel`), `pytest` + `unittest.mock.MagicMock`/`patch` para tests (sin integración real contra ClickUp).

## Global Constraints

- Ninguna falla de `add_guest_to_list`/`remove_guest_from_list` debe abortar el script — se degrada a `[ACCIÓN MANUAL]` impreso por stdout y se continúa.
- `--dry-run` nunca debe llamar a `update_task_assignees`, `add_guest_to_list` ni `remove_guest_from_list`.
- Sin tests de integración contra ClickUp real — todo mockea `ClickUpClient` con `MagicMock` (patrón ya usado en `tests/test_create_tasks.py` y `tests/test_reasignar_auditor.py`) o `parse_excel` directo con `patch(..., return_value=[...])` (sin escribir archivos Excel reales), igual que `test_create_tasks.py`.
- `sys.stdout.reconfigure(encoding="utf-8")` al inicio de `main()` (ya establecido, sin cambios).
- La tarea contenedora nunca se toca — se identifica por `parent is None` y se excluye siempre de `open_subtareas`.
- Tareas cerradas (`status.type == "closed"`) nunca se tocan — historial de auditoría.
- Sin cambios a `update_task_assignees`, `add_guest_to_list`, `remove_guest_from_list` en `clickup_api.py` — ya existen con la firma correcta.

---

## Task 1: `expected_correos_by_sucursal` — agrupar el Excel por sucursal

**Files:**
- Modify: `reasignar_auditor.py` (agregar función nueva)
- Test: `tests/test_reasignar_auditor.py` (agregar tests + import + helper)

**Interfaces:**
- Consumes: nada nuevo (recibe `tasks: list[dict]`, el formato que devuelve `excel_parser.parse_excel` — dicts con claves `empresa`, `sucursal`, `correos`).
- Produces: `expected_correos_by_sucursal(tasks: list, empresa: str = None, sucursal: str = None) -> dict[tuple[str, str], list[str]]`.

- [ ] **Step 1: Escribir los tests que fallan**

Reemplazar la línea de import al inicio de `tests/test_reasignar_auditor.py`:

```python
import reasignar_auditor
from reasignar_auditor import parse_swaps, find_folder_id, find_list_id, tasks_to_reassign, reassign_task, process_swap
```

por:

```python
import reasignar_auditor
from reasignar_auditor import (
    parse_swaps, find_folder_id, find_list_id, tasks_to_reassign, reassign_task, process_swap,
    expected_correos_by_sucursal,
)
```

Agregar al final de `tests/test_reasignar_auditor.py`:

```python
def _tarea(empresa, sucursal, correos):
    return {"empresa": empresa, "sucursal": sucursal, "correos": correos}


def test_expected_correos_by_sucursal_agrupa_y_dedupe():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py", "b@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks)
    assert result == {("NEOMARKET SA", "BOX ABASTO"): ["a@apolo.com.py", "b@apolo.com.py"]}


def test_expected_correos_by_sucursal_filtra_por_empresa():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("APOLO IMPORT SA", "MATRIZ", ["c@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks, empresa="APOLO IMPORT SA")
    assert result == {("APOLO IMPORT SA", "MATRIZ"): ["c@apolo.com.py"]}


def test_expected_correos_by_sucursal_filtra_por_sucursal():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["b@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks, sucursal="BOX AHO AHO")
    assert result == {("NEOMARKET SA", "BOX AHO AHO"): ["b@apolo.com.py"]}


def test_expected_correos_by_sucursal_sin_correos_devuelve_lista_vacia():
    tasks = [_tarea("NEOMARKET SA", "BOX ABASTO", [])]
    result = expected_correos_by_sucursal(tasks)
    assert result == {("NEOMARKET SA", "BOX ABASTO"): []}


def test_expected_correos_by_sucursal_omite_filas_sin_sucursal():
    tasks = [_tarea("NEOMARKET SA", "", ["a@apolo.com.py"])]
    assert expected_correos_by_sucursal(tasks) == {}
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_reasignar_auditor.py -k expected_correos -v`
Expected: FAIL con `ImportError: cannot import name 'expected_correos_by_sucursal'`

- [ ] **Step 3: Implementar la función**

En `reasignar_auditor.py`, agregar después de la línea `SWAP_COLUMNS = ["EMPRESA", "SUCURSAL", "CORREO_ANTERIOR", "CORREO_NUEVO"]` y antes de `def parse_swaps`:

```python


def expected_correos_by_sucursal(tasks: list, empresa: str = None, sucursal: str = None) -> dict:
    """Agrupa tasks (de parse_excel) por (empresa, sucursal) -> lista
    ordenada de correos unicos (union de CORREO RESPONSABLE de esas filas).
    Filtra por empresa/sucursal si se pasan."""
    if empresa:
        tasks = [t for t in tasks if t["empresa"] == empresa]
    if sucursal:
        tasks = [t for t in tasks if t["sucursal"] == sucursal]

    grouped = {}
    for t in tasks:
        if not t.get("sucursal"):
            continue
        key = (t["empresa"], t["sucursal"])
        grouped.setdefault(key, set()).update(t.get("correos", []))

    return {key: sorted(correos) for key, correos in sorted(grouped.items())}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_reasignar_auditor.py -v`
Expected: todos PASS (los preexistentes sin cambios + los 5 nuevos).

- [ ] **Step 5: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py
git commit -m "feat: agregar expected_correos_by_sucursal a reasignar_auditor.py"
```

---

## Task 2: `open_subtareas` — subtareas abiertas de una List

**Files:**
- Modify: `reasignar_auditor.py`
- Test: `tests/test_reasignar_auditor.py`

**Interfaces:**
- Consumes: `ClickUpClient.get_all_tasks(list_id, include_subtasks=True) -> list` (ya existente).
- Produces: `open_subtareas(client, list_id: str) -> list`.

- [ ] **Step 1: Escribir los tests que fallan**

Actualizar el import de `reasignar_auditor` en `tests/test_reasignar_auditor.py` agregando `open_subtareas`:

```python
from reasignar_auditor import (
    parse_swaps, find_folder_id, find_list_id, tasks_to_reassign, reassign_task, process_swap,
    expected_correos_by_sucursal, open_subtareas,
)
```

Agregar al final de `tests/test_reasignar_auditor.py`:

```python
def test_open_subtareas_excluye_cerradas():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "closed", [111])]
    assert open_subtareas(client, "list_1") == []


def test_open_subtareas_excluye_contenedora():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("SALA VENTA", "open", [], parent=None)]
    assert open_subtareas(client, "list_1") == []


def test_open_subtareas_incluye_abiertas_con_y_sin_assignees():
    client = MagicMock()
    client.get_all_tasks.return_value = [
        _task("Tarea 1", "open", [111]),
        _task("Tarea 2", "custom", []),
    ]
    result = open_subtareas(client, "list_1")
    assert [t["name"] for t in result] == ["Tarea 1", "Tarea 2"]


def test_open_subtareas_llama_get_all_tasks_con_include_subtasks():
    client = MagicMock()
    client.get_all_tasks.return_value = []
    open_subtareas(client, "list_xyz")
    client.get_all_tasks.assert_called_once_with("list_xyz", include_subtasks=True)
```

(`_task` ya está definido más arriba en el archivo — reutilizarlo, no duplicarlo.)

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_reasignar_auditor.py -k open_subtareas -v`
Expected: FAIL con `ImportError: cannot import name 'open_subtareas'`

- [ ] **Step 3: Implementar la función**

En `reasignar_auditor.py`, agregar después de `find_list_id` (después de su `return None`) y antes de `def tasks_to_reassign`:

```python


def open_subtareas(client, list_id: str) -> list:
    """Subtareas abiertas de una lista: excluye la contenedora (parent=None)
    y las tareas cerradas."""
    tasks = client.get_all_tasks(list_id, include_subtasks=True)
    return [
        t for t in tasks
        if t["status"]["type"] != "closed" and t.get("parent") is not None
    ]
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_reasignar_auditor.py -v`
Expected: todos PASS.

- [ ] **Step 5: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py
git commit -m "feat: agregar open_subtareas a reasignar_auditor.py"
```

---

## Task 3: `sync_sucursal` — reconciliar una sucursal contra el Excel

**Files:**
- Modify: `reasignar_auditor.py`
- Test: `tests/test_reasignar_auditor.py`

**Interfaces:**
- Consumes: `find_folder_id(client, space_id, empresa) -> str`, `find_list_id(client, folder_id, sucursal) -> str`, `open_subtareas(client, list_id) -> list` (Tasks 1-2 y ya existentes), `ClickUpClient.update_task_assignees(task_id, add=[...], rem=[...])`, `ClickUpClient.add_guest_to_list(list_id, guest_id) -> bool`, `ClickUpClient.remove_guest_from_list(list_id, guest_id) -> bool` (ya existentes).
- Produces: `sync_sucursal(client, empresa: str, sucursal: str, correos_esperados: list, members: dict, space_id: str, dry_run: bool = False) -> dict` con `{"reasignadas": int, "errores": int}`.

- [ ] **Step 1: Escribir los tests que fallan**

Actualizar el import de `reasignar_auditor` en `tests/test_reasignar_auditor.py` agregando `sync_sucursal`:

```python
from reasignar_auditor import (
    parse_swaps, find_folder_id, find_list_id, tasks_to_reassign, reassign_task, process_swap,
    expected_correos_by_sucursal, open_subtareas, sync_sucursal,
)
```

Agregar al final de `tests/test_reasignar_auditor.py`:

```python
SYNC_MEMBERS = {"111@apolo.com.py": 111, "222@apolo.com.py": 222}


def test_sync_sucursal_ya_coincide_no_llama_update():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.update_task_assignees.assert_not_called()


def test_sync_sucursal_sin_assignee_asigna_directo():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [])]
    client.add_guest_to_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[111], rem=[])


def test_sync_sucursal_auditor_distinto_remueve_y_agrega():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])


def test_sync_sucursal_co_responsables_asigna_todos():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    client.add_guest_to_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO",
                            ["111@apolo.com.py", "222@apolo.com.py"], SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[111, 222], rem=[111])


def test_sync_sucursal_sin_cambios_no_sincroniza_guest_access():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"], SYNC_MEMBERS, "space_1")

    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()


def test_sync_sucursal_con_cambios_comparte_y_revoca():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = True

    sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"], SYNC_MEMBERS, "space_1")

    client.add_guest_to_list.assert_called_once_with("l1", 222)
    client.remove_guest_from_list.assert_called_once_with("l1", 111)


def test_sync_sucursal_correo_no_encontrado_en_workspace_es_error():
    client = MagicMock()

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["desconocido@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_folders.assert_not_called()


def test_sync_sucursal_sin_correos_esperados_no_hace_nada():
    client = MagicMock()

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", [], SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.get_folders.assert_not_called()


def test_sync_sucursal_folder_inexistente_es_error():
    client = MagicMock()
    client.get_folders.return_value = []

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_lists.assert_not_called()


def test_sync_sucursal_list_inexistente_es_error():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = []

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_all_tasks.assert_not_called()


def test_sync_sucursal_dry_run_no_llama_api():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"],
                            SYNC_MEMBERS, "space_1", dry_run=True)

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_not_called()
    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_reasignar_auditor.py -k sync_sucursal -v`
Expected: FAIL con `ImportError: cannot import name 'sync_sucursal'`

- [ ] **Step 3: Implementar la función**

En `reasignar_auditor.py`, agregar después de `open_subtareas` y antes de `def tasks_to_reassign`:

```python


def sync_sucursal(client, empresa: str, sucursal: str, correos_esperados: list,
                   members: dict, space_id: str, dry_run: bool = False) -> dict:
    """Reconcilia una sucursal: reasigna sus subtareas abiertas al/los
    correo(s) esperado(s) del Excel cuando difieren de lo asignado hoy en
    ClickUp, y sincroniza el guest access de la List si hubo cambios."""
    print(f"\n{empresa} / {sucursal}: correo esperado = {correos_esperados or '(ninguno)'}")

    if not correos_esperados:
        print("  [--] Sin CORREO RESPONSABLE definido en el Excel")
        return {"reasignadas": 0, "errores": 0}

    missing = [e for e in correos_esperados if e not in members]
    if missing:
        print(f"  [ERROR] Correos no encontrados en el workspace: {missing}")
        return {"reasignadas": 0, "errores": 1}

    folder_id = find_folder_id(client, space_id, empresa)
    if folder_id is None:
        print(f"  [ERROR] No existe el folder '{empresa}'")
        return {"reasignadas": 0, "errores": 1}

    list_id = find_list_id(client, folder_id, sucursal)
    if list_id is None:
        print(f"  [ERROR] No existe la lista '{sucursal}' en el folder '{empresa}'")
        return {"reasignadas": 0, "errores": 1}

    desired_ids    = [members[e] for e in correos_esperados]
    desired_emails = set(correos_esperados)

    reasignadas = errores = 0
    ids_seen_before = set()

    for task in open_subtareas(client, list_id):
        assignees      = task.get("assignees", [])
        current_emails = {a["email"] for a in assignees}
        current_ids    = [a["id"] for a in assignees]
        ids_seen_before.update(current_ids)

        if current_emails == desired_emails:
            continue

        if dry_run:
            print(f"  [DRY-RUN] {task['name']}")
            reasignadas += 1
            continue

        try:
            client.update_task_assignees(task["id"], add=desired_ids, rem=current_ids)
            print(f"  [OK] {task['name']}")
            reasignadas += 1
        except Exception as e:
            print(f"  [ERROR] {task['name']}: {e}")
            errores += 1

    if reasignadas > 0 and not dry_run:
        for correo, new_id in zip(correos_esperados, desired_ids):
            if client.add_guest_to_list(list_id, new_id):
                print(f"  [OK] List '{sucursal}' compartida con {correo}")
            else:
                print(f"  [ACCIÓN MANUAL] Compartir la List '{sucursal}' con {correo} desde la UI de ClickUp")

        reverse_members = {v: k for k, v in members.items()}
        for old_id in sorted(ids_seen_before - set(desired_ids)):
            correo_old = reverse_members.get(old_id, str(old_id))
            if client.remove_guest_from_list(list_id, old_id):
                print(f"  [OK] Acceso de List revocado para {correo_old} en '{sucursal}'")
            else:
                print(f"  [ACCIÓN MANUAL] Revocar el acceso de {correo_old} a la List '{sucursal}' desde la UI de ClickUp")

    print(f"  Resumen: {reasignadas} reasignadas | {errores} errores.")
    return {"reasignadas": reasignadas, "errores": errores}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_reasignar_auditor.py -v`
Expected: todos PASS.

- [ ] **Step 5: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py
git commit -m "feat: agregar sync_sucursal a reasignar_auditor.py"
```

---

## Task 4: `main()` sin `swaps.xlsx` + eliminar código muerto

**Files:**
- Modify: `reasignar_auditor.py` (reescritura completa del archivo)
- Modify: `tests/test_reasignar_auditor.py` (reescritura completa del archivo)

**Interfaces:**
- Consumes: `excel_parser.parse_excel(path: str) -> list[dict]` (ya existente), `expected_correos_by_sucursal`, `sync_sucursal` (Tasks 1 y 3).
- Produces: `main()` con nueva firma de CLI (`--excel`, `--empresa`, `--sucursal`, `--dry-run`).
- Se elimina: `parse_swaps`, `SWAP_COLUMNS`, `process_swap`, `tasks_to_reassign`, `reassign_task`, `sync_list_guest_access`.

- [ ] **Step 1: Escribir los tests que fallan**

Reemplazar el contenido completo de `tests/test_reasignar_auditor.py` por:

```python
from unittest.mock import MagicMock, patch
import reasignar_auditor
from reasignar_auditor import (
    expected_correos_by_sucursal,
    find_folder_id,
    find_list_id,
    open_subtareas,
    sync_sucursal,
)


def _tarea(empresa, sucursal, correos):
    return {"empresa": empresa, "sucursal": sucursal, "correos": correos}


def test_expected_correos_by_sucursal_agrupa_y_dedupe():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py", "b@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks)
    assert result == {("NEOMARKET SA", "BOX ABASTO"): ["a@apolo.com.py", "b@apolo.com.py"]}


def test_expected_correos_by_sucursal_filtra_por_empresa():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("APOLO IMPORT SA", "MATRIZ", ["c@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks, empresa="APOLO IMPORT SA")
    assert result == {("APOLO IMPORT SA", "MATRIZ"): ["c@apolo.com.py"]}


def test_expected_correos_by_sucursal_filtra_por_sucursal():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["b@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks, sucursal="BOX AHO AHO")
    assert result == {("NEOMARKET SA", "BOX AHO AHO"): ["b@apolo.com.py"]}


def test_expected_correos_by_sucursal_sin_correos_devuelve_lista_vacia():
    tasks = [_tarea("NEOMARKET SA", "BOX ABASTO", [])]
    result = expected_correos_by_sucursal(tasks)
    assert result == {("NEOMARKET SA", "BOX ABASTO"): []}


def test_expected_correos_by_sucursal_omite_filas_sin_sucursal():
    tasks = [_tarea("NEOMARKET SA", "", ["a@apolo.com.py"])]
    assert expected_correos_by_sucursal(tasks) == {}


def test_find_folder_id_returns_id_on_exact_match():
    client = MagicMock()
    client.get_folders.return_value = [
        {"id": "f_apolo", "name": "APOLO IMPORT SA"},
        {"id": "f_neo", "name": "NEOMARKET SA"},
    ]
    assert find_folder_id(client, "space_1", "NEOMARKET SA") == "f_neo"


def test_find_folder_id_returns_none_when_not_found():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f_apolo", "name": "APOLO IMPORT SA"}]
    assert find_folder_id(client, "space_1", "EMPRESA INEXISTENTE") is None


def test_find_list_id_returns_id_on_exact_match():
    client = MagicMock()
    client.get_lists.return_value = [
        {"id": "l_cde", "name": "CDE"},
        {"id": "l_matriz", "name": "MATRIZ"},
    ]
    assert find_list_id(client, "folder_1", "CDE") == "l_cde"


def test_find_list_id_returns_none_when_not_found():
    client = MagicMock()
    client.get_lists.return_value = [{"id": "l_cde", "name": "CDE"}]
    assert find_list_id(client, "folder_1", "SUCURSAL INEXISTENTE") is None


def _task(name, status_type, assignee_ids, parent="container_1"):
    return {
        "id": f"id_{name}",
        "name": name,
        "status": {"type": status_type},
        "assignees": [{"id": aid, "email": f"{aid}@apolo.com.py"} for aid in assignee_ids],
        "parent": parent,
    }


def test_open_subtareas_excluye_cerradas():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "closed", [111])]
    assert open_subtareas(client, "list_1") == []


def test_open_subtareas_excluye_contenedora():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("SALA VENTA", "open", [], parent=None)]
    assert open_subtareas(client, "list_1") == []


def test_open_subtareas_incluye_abiertas_con_y_sin_assignees():
    client = MagicMock()
    client.get_all_tasks.return_value = [
        _task("Tarea 1", "open", [111]),
        _task("Tarea 2", "custom", []),
    ]
    result = open_subtareas(client, "list_1")
    assert [t["name"] for t in result] == ["Tarea 1", "Tarea 2"]


def test_open_subtareas_llama_get_all_tasks_con_include_subtasks():
    client = MagicMock()
    client.get_all_tasks.return_value = []
    open_subtareas(client, "list_xyz")
    client.get_all_tasks.assert_called_once_with("list_xyz", include_subtasks=True)


SYNC_MEMBERS = {"111@apolo.com.py": 111, "222@apolo.com.py": 222}


def test_sync_sucursal_ya_coincide_no_llama_update():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.update_task_assignees.assert_not_called()


def test_sync_sucursal_sin_assignee_asigna_directo():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [])]
    client.add_guest_to_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[111], rem=[])


def test_sync_sucursal_auditor_distinto_remueve_y_agrega():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])


def test_sync_sucursal_co_responsables_asigna_todos():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    client.add_guest_to_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO",
                            ["111@apolo.com.py", "222@apolo.com.py"], SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[111, 222], rem=[111])


def test_sync_sucursal_sin_cambios_no_sincroniza_guest_access():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"], SYNC_MEMBERS, "space_1")

    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()


def test_sync_sucursal_con_cambios_comparte_y_revoca():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = True

    sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"], SYNC_MEMBERS, "space_1")

    client.add_guest_to_list.assert_called_once_with("l1", 222)
    client.remove_guest_from_list.assert_called_once_with("l1", 111)


def test_sync_sucursal_correo_no_encontrado_en_workspace_es_error():
    client = MagicMock()

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["desconocido@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_folders.assert_not_called()


def test_sync_sucursal_sin_correos_esperados_no_hace_nada():
    client = MagicMock()

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", [], SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.get_folders.assert_not_called()


def test_sync_sucursal_folder_inexistente_es_error():
    client = MagicMock()
    client.get_folders.return_value = []

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_lists.assert_not_called()


def test_sync_sucursal_list_inexistente_es_error():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = []

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_all_tasks.assert_not_called()


def test_sync_sucursal_dry_run_no_llama_api():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"],
                            SYNC_MEMBERS, "space_1", dry_run=True)

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_not_called()
    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()


def test_main_reasigna_segun_excel_y_reporta_total(monkeypatch, capsys):
    import sys

    tareas = [_tarea("NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"])]

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", ["reasignar_auditor.py", "--excel", "dummy.xlsx"])

    mock_client = MagicMock()
    mock_client.get_members.return_value = SYNC_MEMBERS
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    mock_client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    mock_client.add_guest_to_list.return_value = True
    mock_client.remove_guest_from_list.return_value = True

    with patch("reasignar_auditor.parse_excel", return_value=tareas), \
         patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])
    out = capsys.readouterr().out
    assert "Total: 1 reasignadas | 0 errores." in out


def test_main_dry_run_no_llama_update(monkeypatch):
    import sys

    tareas = [_tarea("NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"])]

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", ["reasignar_auditor.py", "--excel", "dummy.xlsx", "--dry-run"])

    mock_client = MagicMock()
    mock_client.get_members.return_value = SYNC_MEMBERS
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    mock_client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    with patch("reasignar_auditor.parse_excel", return_value=tareas), \
         patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.update_task_assignees.assert_not_called()


def test_main_filtra_por_empresa_y_sucursal(monkeypatch):
    import sys

    tareas = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"]),
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["222@apolo.com.py"]),
    ]

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "reasignar_auditor.py", "--excel", "dummy.xlsx",
        "--empresa", "NEOMARKET SA", "--sucursal", "BOX ABASTO",
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = SYNC_MEMBERS
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    mock_client.get_all_tasks.return_value = []

    with patch("reasignar_auditor.parse_excel", return_value=tareas), \
         patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.get_lists.assert_called_once_with("f1")
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_reasignar_auditor.py -v`
Expected: FAIL — errores de colección (`ImportError`/`AttributeError`) porque `reasignar_auditor.py` todavía expone `parse_swaps`/`tasks_to_reassign`/etc. con el `main()` viejo (`--swaps` en vez de `--excel`), y los tests de `test_main_*` fallan porque `main()` no acepta `--excel`.

- [ ] **Step 3: Reescribir `reasignar_auditor.py` completo**

Reemplazar el contenido completo de `reasignar_auditor.py` por:

```python
# -*- coding: utf-8 -*-
"""
Reasigna el auditor responsable de las tareas abiertas de una o varias
sucursales, comparando directamente contra ci_clickup.xlsx: si el auditor
asignado hoy en ClickUp no coincide con el CORREO RESPONSABLE del Excel para
esa sucursal, lo reasigna.

No toca: tareas cerradas (historial), tareas contenedoras (nunca tienen
assignee), watchers, ni ci_clickup.xlsx — es de solo lectura sobre el Excel.

Uso:
  python reasignar_auditor.py --excel ci_clickup.xlsx --dry-run
  python reasignar_auditor.py --excel ci_clickup.xlsx
  python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
  python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA" --sucursal "BOX ABASTO"
"""

import argparse
import os
import sys
from dotenv import load_dotenv

from excel_parser import parse_excel
from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()


def expected_correos_by_sucursal(tasks: list, empresa: str = None, sucursal: str = None) -> dict:
    """Agrupa tasks (de parse_excel) por (empresa, sucursal) -> lista
    ordenada de correos unicos (union de CORREO RESPONSABLE de esas filas).
    Filtra por empresa/sucursal si se pasan."""
    if empresa:
        tasks = [t for t in tasks if t["empresa"] == empresa]
    if sucursal:
        tasks = [t for t in tasks if t["sucursal"] == sucursal]

    grouped = {}
    for t in tasks:
        if not t.get("sucursal"):
            continue
        key = (t["empresa"], t["sucursal"])
        grouped.setdefault(key, set()).update(t.get("correos", []))

    return {key: sorted(correos) for key, correos in sorted(grouped.items())}


def find_folder_id(client, space_id: str, empresa: str) -> str:
    for folder in client.get_folders(space_id):
        if folder["name"] == empresa:
            return folder["id"]
    return None


def find_list_id(client, folder_id: str, sucursal: str) -> str:
    for lst in client.get_lists(folder_id):
        if lst["name"] == sucursal:
            return lst["id"]
    return None


def open_subtareas(client, list_id: str) -> list:
    """Subtareas abiertas de una lista: excluye la contenedora (parent=None)
    y las tareas cerradas."""
    tasks = client.get_all_tasks(list_id, include_subtasks=True)
    return [
        t for t in tasks
        if t["status"]["type"] != "closed" and t.get("parent") is not None
    ]


def sync_sucursal(client, empresa: str, sucursal: str, correos_esperados: list,
                   members: dict, space_id: str, dry_run: bool = False) -> dict:
    """Reconcilia una sucursal: reasigna sus subtareas abiertas al/los
    correo(s) esperado(s) del Excel cuando difieren de lo asignado hoy en
    ClickUp, y sincroniza el guest access de la List si hubo cambios."""
    print(f"\n{empresa} / {sucursal}: correo esperado = {correos_esperados or '(ninguno)'}")

    if not correos_esperados:
        print("  [--] Sin CORREO RESPONSABLE definido en el Excel")
        return {"reasignadas": 0, "errores": 0}

    missing = [e for e in correos_esperados if e not in members]
    if missing:
        print(f"  [ERROR] Correos no encontrados en el workspace: {missing}")
        return {"reasignadas": 0, "errores": 1}

    folder_id = find_folder_id(client, space_id, empresa)
    if folder_id is None:
        print(f"  [ERROR] No existe el folder '{empresa}'")
        return {"reasignadas": 0, "errores": 1}

    list_id = find_list_id(client, folder_id, sucursal)
    if list_id is None:
        print(f"  [ERROR] No existe la lista '{sucursal}' en el folder '{empresa}'")
        return {"reasignadas": 0, "errores": 1}

    desired_ids    = [members[e] for e in correos_esperados]
    desired_emails = set(correos_esperados)

    reasignadas = errores = 0
    ids_seen_before = set()

    for task in open_subtareas(client, list_id):
        assignees      = task.get("assignees", [])
        current_emails = {a["email"] for a in assignees}
        current_ids    = [a["id"] for a in assignees]
        ids_seen_before.update(current_ids)

        if current_emails == desired_emails:
            continue

        if dry_run:
            print(f"  [DRY-RUN] {task['name']}")
            reasignadas += 1
            continue

        try:
            client.update_task_assignees(task["id"], add=desired_ids, rem=current_ids)
            print(f"  [OK] {task['name']}")
            reasignadas += 1
        except Exception as e:
            print(f"  [ERROR] {task['name']}: {e}")
            errores += 1

    if reasignadas > 0 and not dry_run:
        for correo, new_id in zip(correos_esperados, desired_ids):
            if client.add_guest_to_list(list_id, new_id):
                print(f"  [OK] List '{sucursal}' compartida con {correo}")
            else:
                print(f"  [ACCIÓN MANUAL] Compartir la List '{sucursal}' con {correo} desde la UI de ClickUp")

        reverse_members = {v: k for k, v in members.items()}
        for old_id in sorted(ids_seen_before - set(desired_ids)):
            correo_old = reverse_members.get(old_id, str(old_id))
            if client.remove_guest_from_list(list_id, old_id):
                print(f"  [OK] Acceso de List revocado para {correo_old} en '{sucursal}'")
            else:
                print(f"  [ACCIÓN MANUAL] Revocar el acceso de {correo_old} a la List '{sucursal}' desde la UI de ClickUp")

    print(f"  Resumen: {reasignadas} reasignadas | {errores} errores.")
    return {"reasignadas": reasignadas, "errores": errores}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(
        description="Reasignar auditor responsable por sucursal, sincronizado con ci_clickup.xlsx"
    )
    parser.add_argument("--excel",    required=True)
    parser.add_argument("--empresa",  default=None)
    parser.add_argument("--sucursal", default=None)
    parser.add_argument("--dry-run",  action="store_true")
    args = parser.parse_args()

    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    members  = client.get_members(team_id)
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    tasks   = parse_excel(args.excel)
    grouped = expected_correos_by_sucursal(tasks, empresa=args.empresa, sucursal=args.sucursal)

    total_reasignadas = total_errores = 0
    for (empresa, sucursal), correos in grouped.items():
        result = sync_sucursal(client, empresa, sucursal, correos, members, space_id, dry_run=args.dry_run)
        total_reasignadas += result["reasignadas"]
        total_errores += result["errores"]

    print(f"\nTotal: {total_reasignadas} reasignadas | {total_errores} errores.")


if __name__ == "__main__":
    main()
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_reasignar_auditor.py -v`
Expected: todos PASS (27 tests — 5 de `expected_correos_by_sucursal`, 4 de `find_folder_id`/`find_list_id`, 4 de `open_subtareas`, 11 de `sync_sucursal`, 3 de `main`).

Run: `python -m pytest tests/ -q`
Expected: ninguna falla nueva — la única falla debe seguir siendo la preexistente y no relacionada de `test_create_list_view_returns_existing_id_without_recreating`. El conteo total de la suite baja respecto a las corridas anteriores (el archivo pasó de 35 tests con `swaps.xlsx` a 27 sin él, un reemplazo neto de -8), eso es esperado — lo que importa es que no aparezcan fallas nuevas.

- [ ] **Step 5: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py
git commit -m "feat: reasignar_auditor.py sincroniza contra ci_clickup.xlsx en vez de swaps.xlsx"
```

---

## Task 5: `CLAUDE.md` — documentar el nuevo flujo sin `swaps.xlsx`

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Actualizar el bloque de comandos en "Cómo ejecutar"**

Reemplazar:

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

por:

```bash
# Reasignar auditor responsable, sincronizado con CORREO RESPONSABLE de ci_clickup.xlsx
# (sin archivo de swaps: compara el auditor asignado hoy en ClickUp contra el Excel,
# y reasigna las sucursales donde difieren). El plan de ClickUp de este workspace no
# soporta compartir List por API (confirmado) -> el output incluye [ACCION MANUAL] con
# la List y los correos exactos para compartir/revocar a mano en la UI.
python reasignar_auditor.py --excel ci_clickup.xlsx --dry-run
python reasignar_auditor.py --excel ci_clickup.xlsx
python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA" --sucursal "BOX ABASTO"
```

- [ ] **Step 2: Actualizar la sección "Permisos de auditores guest"**

Reemplazar el bloque de bullets (desde `- \`create_tasks.py\` crea las subtareas...` hasta `- Limpieza inicial...`, sin tocar el bullet final de "Riesgo sin verificar") por:

```markdown
- `create_tasks.py` crea las subtareas con `renovar_tareas.run(..., assign=True)` — resuelve `CORREO RESPONSABLE` del Excel y asigna directo al crear, igual que `renovar_tareas.py` (cron diario). **Riesgo aceptado (2026-07-13, revertido a pedido):** si la List todavía no fue compartida con el guest en la UI (ver `_share_list_with_responsables` abajo, que también puede caer en `[ACCIÓN MANUAL]`), la asignación falla en silencio (`assignees: []`) sin ningún error — en ese caso hay que compartir la List a mano y correr `reasignar_auditor.py --excel ci_clickup.xlsx` para esa sucursal (ya detecta el assignee vacío como una diferencia contra el Excel, sin declarar nada aparte). `create_tasks.py --dry-run` no detecta este caso porque no toca ClickUp.
- `reasignar_auditor.py` es el mecanismo para corregir asignaciones fallidas en silencio y para rotaciones — ya no usa un archivo de swaps: agrupa `CORREO RESPONSABLE` de `ci_clickup.xlsx` por sucursal (`expected_correos_by_sucursal`) y compara ese correo esperado contra el assignee actual de cada subtarea abierta de esa List (`sync_sucursal`). Si difieren (incluida una subtarea sin ningún assignee), reasigna. No hace falta declarar quién era el auditor anterior — se detecta solo comparando contra ClickUp.
- Si hubo al menos una reasignación en una List, `sync_sucursal` sincroniza también el guest access: comparte la List con los correos esperados y revoca a los que se quedaron sin ninguna tarea asignada ahí, vía `ClickUpClient.add_guest_to_list`/`remove_guest_from_list` — ambos devuelven `False` (sin excepción) si la API no lo permite, y el script imprime `[ACCIÓN MANUAL]` con la List y el correo exactos, sin abortar.
- Asume que **una List tiene un solo auditor responsable a la vez** (confirmado: no hay sectores de una misma sucursal con auditores distintos simultáneos) — si `CORREO RESPONSABLE` varía entre filas de una misma sucursal, el correo esperado es la unión de todas (puede reasignar de más si esto no fuera realmente así).
- **Flujo recomendado:**
  1. `python create_tasks.py --empresa "X" --anio 2026 --excel ci_clickup.xlsx` — intenta compartir la List y asignar en el mismo paso; si el guest ya tenía acceso previo a la List, queda asignado sin pasos extra.
  2. `python reasignar_auditor.py --excel ci_clickup.xlsx` (o acotado con `--empresa`/`--sucursal`) — corrige cualquier sucursal donde el assignee de ClickUp no coincida con el Excel (asignación fallida en silencio, rotación de auditor, etc.).
  3. Si `sync_sucursal` cae en `[ACCIÓN MANUAL]` al compartir/revocar la List, hacerlo a mano en la UI de ClickUp.
  4. `CORREO RESPONSABLE` en `ci_clickup.xlsx` es la única fuente de verdad — actualizarlo ahí antes de correr `reasignar_auditor.py` para que la sucursal quede sincronizada con el auditor correcto.
- Limpieza inicial (una sola vez, manual): quitar el acceso a nivel de Folder que hoy tienen los auditores guest y compartir cada List individualmente con su responsable vigente.
```

- [ ] **Step 3: Correr la suite completa para confirmar que nada se rompió con el cambio de docs**

Run: `python -m pytest tests/ -q`
Expected: mismo resultado que al final de la Task 4 (ninguna falla nueva, solo la preexistente no relacionada) — `CLAUDE.md` no es código, este step es solo una red de seguridad.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar reasignar_auditor.py sincronizado con ci_clickup.xlsx en vez de swaps.xlsx"
```

## Fuera de alcance

- No actualiza `ci_clickup.xlsx` — sigue siendo de solo lectura.
- No resuelve el caso de varios auditores simultáneos dentro de una misma sucursal (ya documentado como no aplicable hoy — si `CORREO RESPONSABLE` varía entre filas de una misma sucursal, se toma la unión como correo esperado).
- No crea folders/listas nuevas — solo opera sobre estructura ya existente en ClickUp.
- No cambia `update_task_assignees`, `add_guest_to_list` ni `remove_guest_from_list` en `clickup_api.py` — ya tienen la firma correcta.
- El archivo `swaps.xlsx` (si existe en el filesystem del usuario) no se borra — simplemente deja de ser consumido por ningún script.
