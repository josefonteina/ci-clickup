# Reasignar auditor responsable — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `reasignar_auditor.py`, a standalone script that reassigns the responsible auditor on open ClickUp tasks when auditors rotate between sucursales, driven by a small Excel file of swaps.

**Architecture:** A new `update_task_assignees` method on `ClickUpClient` (PUT with `assignees.add`/`assignees.rem`) plus a new `reasignar_auditor.py` module built from small, independently-testable functions (`parse_swaps`, `find_folder_id`, `find_list_id`, `tasks_to_reassign`, `reassign_task`, `process_swap`) orchestrated by `main()`. Mirrors the existing style of `renovar_tareas.py`/`limpiar_tareas.py`: `client` and `members` are resolved once in `main()` and threaded through as parameters, business-logic functions take a `MagicMock`-able `client` so tests never touch HTTP.

**Tech Stack:** Python, `pandas`+`openpyxl` (Excel I/O, already a project dependency), `requests` (via existing `ClickUpClient`), `pytest`+`unittest.mock` for tests.

## Global Constraints

- Never creates folders or lists — `find_folder_id`/`find_list_id` only look up existing structure; if either is missing, log `[ERROR]` and skip that swap row.
- Never touches closed tasks (`status.type == "closed"`) — those are audit history.
- Never touches watchers or `ci_clickup.xlsx` — out of scope per spec.
- A row with an unknown email logs `[ERROR]` for that row and the run continues with the remaining rows — it must never abort the whole file.
- `--dry-run` must reach the same matching logic as a real run but must never call `update_task_assignees`.
- Co-responsables already on a task (assignees other than the old auditor) must remain untouched — only the old auditor's id is removed, only the new auditor's id is added.

---

### Task 1: `update_task_assignees` on `ClickUpClient`

**Files:**
- Modify: `clickup_api.py` (add method near `update_task_status`, line ~186)
- Test: `tests/test_clickup_api.py`

**Interfaces:**
- Produces: `ClickUpClient.update_task_assignees(self, task_id: str, add: list = None, rem: list = None) -> None` — PUT `/task/{task_id}` with body `{"assignees": {"add": add or [], "rem": rem or []}}`.

- [ ] **Step 1: Write the failing test**

Add to `tests/test_clickup_api.py`:

```python
def test_update_task_assignees_sends_add_and_rem(client):
    with patch('requests.Session.request', return_value=mock_response({})) as mock_req:
        client.update_task_assignees("task_1", add=[222], rem=[111])
    payload = mock_req.call_args_list[0][1]["json"]
    assert payload == {"assignees": {"add": [222], "rem": [111]}}

def test_update_task_assignees_defaults_empty_lists(client):
    with patch('requests.Session.request', return_value=mock_response({})) as mock_req:
        client.update_task_assignees("task_1")
    payload = mock_req.call_args_list[0][1]["json"]
    assert payload == {"assignees": {"add": [], "rem": []}}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_clickup_api.py -k update_task_assignees -v`
Expected: FAIL with `AttributeError: 'ClickUpClient' object has no attribute 'update_task_assignees'`

- [ ] **Step 3: Implement the method**

In `clickup_api.py`, add directly after `update_task_status` (line 186):

```python
    def update_task_assignees(self, task_id: str, add: list = None, rem: list = None) -> None:
        self._put(f"/task/{task_id}", {"assignees": {"add": add or [], "rem": rem or []}})
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_clickup_api.py -k update_task_assignees -v`
Expected: 2 passed

- [ ] **Step 5: Run the full test suite to check for regressions**

Run: `python -m pytest tests/ -v`
Expected: all tests pass (same count as before + 2)

- [ ] **Step 6: Commit**

```bash
git add clickup_api.py tests/test_clickup_api.py
git commit -m "feat: agregar update_task_assignees a ClickUpClient"
```

---

### Task 2: `parse_swaps` — leer el archivo de swaps

**Files:**
- Create: `reasignar_auditor.py`
- Test: `tests/test_reasignar_auditor.py`

**Interfaces:**
- Produces: `parse_swaps(path: str) -> list[dict]` — each dict has keys `empresa`, `sucursal`, `correo_anterior`, `correo_nuevo` (all `str`, stripped). Raises `ValueError` if any of `EMPRESA`, `SUCURSAL`, `CORREO_ANTERIOR`, `CORREO_NUEVO` is missing from the file's columns.
- Produces: `SWAP_COLUMNS = ["EMPRESA", "SUCURSAL", "CORREO_ANTERIOR", "CORREO_NUEVO"]` module-level constant.

- [ ] **Step 1: Write the failing tests**

Create `tests/test_reasignar_auditor.py`:

```python
import pytest
import pandas as pd
from reasignar_auditor import parse_swaps


def test_parse_swaps_returns_list_of_dicts(tmp_path):
    data = {
        "EMPRESA": ["APOLO IMPORT SA", "NEOMARKET SA"],
        "SUCURSAL": ["CDE", "BOX MINGA GUAZU"],
        "CORREO_ANTERIOR": ["a@apolo.com.py", "b@apolo.com.py"],
        "CORREO_NUEVO": ["c@apolo.com.py", "d@apolo.com.py"],
    }
    path = tmp_path / "swaps.xlsx"
    pd.DataFrame(data).to_excel(path, index=False)

    swaps = parse_swaps(str(path))

    assert swaps == [
        {"empresa": "APOLO IMPORT SA", "sucursal": "CDE",
         "correo_anterior": "a@apolo.com.py", "correo_nuevo": "c@apolo.com.py"},
        {"empresa": "NEOMARKET SA", "sucursal": "BOX MINGA GUAZU",
         "correo_anterior": "b@apolo.com.py", "correo_nuevo": "d@apolo.com.py"},
    ]


def test_parse_swaps_missing_column_raises_value_error(tmp_path):
    data = {
        "EMPRESA": ["APOLO IMPORT SA"],
        "SUCURSAL": ["CDE"],
        "CORREO_ANTERIOR": ["a@apolo.com.py"],
    }
    path = tmp_path / "swaps.xlsx"
    pd.DataFrame(data).to_excel(path, index=False)

    with pytest.raises(ValueError, match="CORREO_NUEVO"):
        parse_swaps(str(path))
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_reasignar_auditor.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'reasignar_auditor'`

- [ ] **Step 3: Create `reasignar_auditor.py` with `parse_swaps`**

```python
# -*- coding: utf-8 -*-
"""
Reasigna el auditor responsable de las tareas abiertas de una o varias
sucursales, para cuando los auditores rotan de tienda.

No toca: tareas cerradas (historial), tareas contenedoras (nunca tienen
assignee), watchers, ni ci_clickup.xlsx — la fuente de verdad para futuras
renovaciones se sigue editando a mano.

Uso:
  python reasignar_auditor.py --swaps swaps.xlsx --dry-run
  python reasignar_auditor.py --swaps swaps.xlsx

El archivo de swaps es un Excel con columnas:
  EMPRESA, SUCURSAL, CORREO_ANTERIOR, CORREO_NUEVO
"""

import argparse
import os
import sys
import pandas as pd
from dotenv import load_dotenv

from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()

SWAP_COLUMNS = ["EMPRESA", "SUCURSAL", "CORREO_ANTERIOR", "CORREO_NUEVO"]


def parse_swaps(path: str) -> list[dict]:
    df = pd.read_excel(path, header=0, engine="openpyxl")
    missing_cols = [c for c in SWAP_COLUMNS if c not in df.columns]
    if missing_cols:
        raise ValueError(f"Faltan columnas en el archivo de swaps: {missing_cols}")

    swaps = []
    for _, row in df.iterrows():
        swaps.append({
            "empresa": str(row["EMPRESA"]).strip(),
            "sucursal": str(row["SUCURSAL"]).strip(),
            "correo_anterior": str(row["CORREO_ANTERIOR"]).strip(),
            "correo_nuevo": str(row["CORREO_NUEVO"]).strip(),
        })
    return swaps
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_reasignar_auditor.py -v`
Expected: 2 passed

- [ ] **Step 5: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py
git commit -m "feat: parsear archivo de swaps en reasignar_auditor.py"
```

---

### Task 3: `find_folder_id` y `find_list_id`

**Files:**
- Modify: `reasignar_auditor.py`
- Test: `tests/test_reasignar_auditor.py`

**Interfaces:**
- Consumes: `client.get_folders(space_id) -> list[dict]` (each `{"id": ..., "name": ...}`), `client.get_lists(folder_id) -> list[dict]` (each `{"id": ..., "name": ...}`) — both already exist in `clickup_api.py`.
- Produces: `find_folder_id(client, space_id: str, empresa: str) -> str | None`
- Produces: `find_list_id(client, folder_id: str, sucursal: str) -> str | None`

- [ ] **Step 1: Write the failing tests**

Add to `tests/test_reasignar_auditor.py`:

```python
from unittest.mock import MagicMock
from reasignar_auditor import find_folder_id, find_list_id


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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_reasignar_auditor.py -k "find_folder_id or find_list_id" -v`
Expected: FAIL with `ImportError: cannot import name 'find_folder_id'`

- [ ] **Step 3: Implement both functions**

Append to `reasignar_auditor.py` (after `parse_swaps`):

```python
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_reasignar_auditor.py -k "find_folder_id or find_list_id" -v`
Expected: 4 passed

- [ ] **Step 5: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py
git commit -m "feat: agregar find_folder_id y find_list_id a reasignar_auditor.py"
```

---

### Task 4: `tasks_to_reassign` — filtrar tareas abiertas del auditor anterior

**Files:**
- Modify: `reasignar_auditor.py`
- Test: `tests/test_reasignar_auditor.py`

**Interfaces:**
- Consumes: `client.get_all_tasks(list_id, include_subtasks=True) -> list[dict]` (already exists) — each task has `status: {"type": "open"|"custom"|"closed", ...}` and `assignees: [{"id": int, "email": str}, ...]`.
- Produces: `tasks_to_reassign(client, list_id: str, old_id: int) -> list[dict]` — subset of tasks that are not closed and have `old_id` among their assignee ids.

- [ ] **Step 1: Write the failing tests**

Add to `tests/test_reasignar_auditor.py`:

```python
from reasignar_auditor import tasks_to_reassign


def _task(name, status_type, assignee_ids):
    return {
        "id": f"id_{name}",
        "name": name,
        "status": {"type": status_type},
        "assignees": [{"id": aid, "email": f"{aid}@apolo.com.py"} for aid in assignee_ids],
    }


def test_tasks_to_reassign_includes_open_task_with_old_auditor():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    result = tasks_to_reassign(client, "list_1", old_id=111)
    assert [t["name"] for t in result] == ["Tarea 1"]
    client.get_all_tasks.assert_called_once_with("list_1", include_subtasks=True)


def test_tasks_to_reassign_excludes_closed_task():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "closed", [111])]
    assert tasks_to_reassign(client, "list_1", old_id=111) == []


def test_tasks_to_reassign_excludes_task_without_old_auditor():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [222])]
    assert tasks_to_reassign(client, "list_1", old_id=111) == []


def test_tasks_to_reassign_excludes_container_without_assignees():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("SALA VENTA", "open", [])]
    assert tasks_to_reassign(client, "list_1", old_id=111) == []


def test_tasks_to_reassign_includes_task_with_co_responsable():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111, 999])]
    result = tasks_to_reassign(client, "list_1", old_id=111)
    assert len(result) == 1
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_reasignar_auditor.py -k tasks_to_reassign -v`
Expected: FAIL with `ImportError: cannot import name 'tasks_to_reassign'`

- [ ] **Step 3: Implement the function**

Append to `reasignar_auditor.py`:

```python
def tasks_to_reassign(client, list_id: str, old_id: int) -> list:
    tasks = client.get_all_tasks(list_id, include_subtasks=True)
    return [
        task for task in tasks
        if task["status"]["type"] != "closed"
        and old_id in [a["id"] for a in task.get("assignees", [])]
    ]
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_reasignar_auditor.py -k tasks_to_reassign -v`
Expected: 5 passed

- [ ] **Step 5: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py
git commit -m "feat: agregar tasks_to_reassign a reasignar_auditor.py"
```

---

### Task 5: `reassign_task` — aplicar (o simular) la reasignación de una tarea

**Files:**
- Modify: `reasignar_auditor.py`
- Test: `tests/test_reasignar_auditor.py`

**Interfaces:**
- Consumes: `client.update_task_assignees(task_id, add: list, rem: list) -> None` (Task 1).
- Produces: `reassign_task(client, task: dict, old_id: int, new_id: int, dry_run: bool = False) -> bool` — `True` on success (or dry-run), `False` if `update_task_assignees` raised.

- [ ] **Step 1: Write the failing tests**

Add to `tests/test_reasignar_auditor.py`:

```python
from reasignar_auditor import reassign_task


def test_reassign_task_calls_update_task_assignees():
    client = MagicMock()
    task = _task("Tarea 1", "open", [111])
    ok = reassign_task(client, task, old_id=111, new_id=222)
    assert ok is True
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])


def test_reassign_task_dry_run_does_not_call_api():
    client = MagicMock()
    task = _task("Tarea 1", "open", [111])
    ok = reassign_task(client, task, old_id=111, new_id=222, dry_run=True)
    assert ok is True
    client.update_task_assignees.assert_not_called()


def test_reassign_task_returns_false_on_api_error():
    client = MagicMock()
    client.update_task_assignees.side_effect = Exception("boom")
    task = _task("Tarea 1", "open", [111])
    ok = reassign_task(client, task, old_id=111, new_id=222)
    assert ok is False
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_reasignar_auditor.py -k reassign_task -v`
Expected: FAIL with `ImportError: cannot import name 'reassign_task'`

- [ ] **Step 3: Implement the function**

Append to `reasignar_auditor.py`:

```python
def reassign_task(client, task: dict, old_id: int, new_id: int, dry_run: bool = False) -> bool:
    if dry_run:
        print(f"  [DRY-RUN] {task['name']}")
        return True
    try:
        client.update_task_assignees(task["id"], add=[new_id], rem=[old_id])
        print(f"  [OK] {task['name']}")
        return True
    except Exception as e:
        print(f"  [ERROR] {task['name']}: {e}")
        return False
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_reasignar_auditor.py -k reassign_task -v`
Expected: 3 passed

- [ ] **Step 5: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py
git commit -m "feat: agregar reassign_task a reasignar_auditor.py"
```

---

### Task 6: `process_swap` — orquestar una fila del archivo de swaps

**Files:**
- Modify: `reasignar_auditor.py`
- Test: `tests/test_reasignar_auditor.py`

**Interfaces:**
- Consumes: `find_folder_id`, `find_list_id`, `tasks_to_reassign`, `reassign_task` (all above), `members: dict[str, int]` (email → user id, same shape as `ClickUpClient.get_members()`).
- Produces: `process_swap(swap: dict, client, space_id: str, members: dict, dry_run: bool = False) -> dict` returning `{"reasignadas": int, "errores": int}`. `swap` has the shape produced by `parse_swaps` (keys `empresa`, `sucursal`, `correo_anterior`, `correo_nuevo`).

Order of checks (must match exactly, per spec): folder exists → list exists → both emails known → same-email no-op → fetch+reassign matching tasks.

- [ ] **Step 1: Write the failing tests**

Add to `tests/test_reasignar_auditor.py`:

```python
from reasignar_auditor import process_swap

MEMBERS = {"a@apolo.com.py": 111, "b@apolo.com.py": 222}


def _swap(empresa="APOLO IMPORT SA", sucursal="CDE",
          correo_anterior="a@apolo.com.py", correo_nuevo="b@apolo.com.py"):
    return {"empresa": empresa, "sucursal": sucursal,
            "correo_anterior": correo_anterior, "correo_nuevo": correo_nuevo}


def test_process_swap_reassigns_matching_open_tasks():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    result = process_swap(_swap(), client, "space_1", MEMBERS)

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])


def test_process_swap_missing_folder_is_error_and_skips():
    client = MagicMock()
    client.get_folders.return_value = []

    result = process_swap(_swap(), client, "space_1", MEMBERS)

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_lists.assert_not_called()


def test_process_swap_missing_list_is_error_and_skips():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = []

    result = process_swap(_swap(), client, "space_1", MEMBERS)

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_all_tasks.assert_not_called()


def test_process_swap_unknown_email_is_error_and_skips():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]

    result = process_swap(_swap(correo_nuevo="desconocido@apolo.com.py"), client, "space_1", MEMBERS)

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_all_tasks.assert_not_called()


def test_process_swap_same_email_is_noop():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]

    result = process_swap(_swap(correo_nuevo="a@apolo.com.py"), client, "space_1", MEMBERS)

    assert result == {"reasignadas": 0, "errores": 0}
    client.get_all_tasks.assert_not_called()


def test_process_swap_no_matching_tasks_is_not_an_error():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [999])]

    result = process_swap(_swap(), client, "space_1", MEMBERS)

    assert result == {"reasignadas": 0, "errores": 0}


def test_process_swap_dry_run_does_not_call_update():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    result = process_swap(_swap(), client, "space_1", MEMBERS, dry_run=True)

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_not_called()
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_reasignar_auditor.py -k process_swap -v`
Expected: FAIL with `ImportError: cannot import name 'process_swap'`

- [ ] **Step 3: Implement the function**

Append to `reasignar_auditor.py`:

```python
def process_swap(swap: dict, client, space_id: str, members: dict, dry_run: bool = False) -> dict:
    empresa         = swap["empresa"]
    sucursal        = swap["sucursal"]
    correo_anterior = swap["correo_anterior"]
    correo_nuevo    = swap["correo_nuevo"]

    print(f"\n{empresa} / {sucursal}: {correo_anterior} -> {correo_nuevo}")

    folder_id = find_folder_id(client, space_id, empresa)
    if folder_id is None:
        print(f"  [ERROR] No existe el folder '{empresa}'")
        return {"reasignadas": 0, "errores": 1}

    list_id = find_list_id(client, folder_id, sucursal)
    if list_id is None:
        print(f"  [ERROR] No existe la lista '{sucursal}' en el folder '{empresa}'")
        return {"reasignadas": 0, "errores": 1}

    missing = [e for e in (correo_anterior, correo_nuevo) if e not in members]
    if missing:
        print(f"  [ERROR] Correos no encontrados en el workspace: {missing}")
        return {"reasignadas": 0, "errores": 1}

    if correo_anterior == correo_nuevo:
        print("  [--] Sin cambios (correo anterior == correo nuevo)")
        return {"reasignadas": 0, "errores": 0}

    old_id = members[correo_anterior]
    new_id = members[correo_nuevo]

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

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_reasignar_auditor.py -k process_swap -v`
Expected: 7 passed

- [ ] **Step 5: Run the full test suite to check for regressions**

Run: `python -m pytest tests/ -v`
Expected: all tests pass

- [ ] **Step 6: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py
git commit -m "feat: agregar process_swap a reasignar_auditor.py"
```

---

### Task 7: `main()` — CLI, y documentación en CLAUDE.md

**Files:**
- Modify: `reasignar_auditor.py`
- Modify: `CLAUDE.md`
- Test: `tests/test_reasignar_auditor.py`

**Interfaces:**
- Consumes: `parse_swaps`, `process_swap`, `ClickUpClient` (constructed with `os.environ["CLICKUP_API_KEY"]`), `CLICKUP_SPACE_NAME` (imported from `renovar_tareas`).
- Produces: `main()` — no return value; reads `--swaps` (required) and `--dry-run` (flag) from `sys.argv`, prints a final `Total: N reasignadas | M errores.` line.

- [ ] **Step 1: Write the failing test**

Add to `tests/test_reasignar_auditor.py`:

```python
from unittest.mock import patch
import reasignar_auditor


def test_main_processes_all_swaps_and_prints_total(monkeypatch, tmp_path, capsys):
    import sys

    data = {
        "EMPRESA": ["APOLO IMPORT SA"],
        "SUCURSAL": ["CDE"],
        "CORREO_ANTERIOR": ["a@apolo.com.py"],
        "CORREO_NUEVO": ["b@apolo.com.py"],
    }
    swaps_path = tmp_path / "swaps.xlsx"
    pd.DataFrame(data).to_excel(swaps_path, index=False)

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "reasignar_auditor.py", "--swaps", str(swaps_path),
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"a@apolo.com.py": 111, "b@apolo.com.py": 222}
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    mock_client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    with patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])
    out = capsys.readouterr().out
    assert "Total: 1 reasignadas | 0 errores." in out


def test_main_dry_run_does_not_call_update(monkeypatch, tmp_path, capsys):
    import sys

    data = {
        "EMPRESA": ["APOLO IMPORT SA"],
        "SUCURSAL": ["CDE"],
        "CORREO_ANTERIOR": ["a@apolo.com.py"],
        "CORREO_NUEVO": ["b@apolo.com.py"],
    }
    swaps_path = tmp_path / "swaps.xlsx"
    pd.DataFrame(data).to_excel(swaps_path, index=False)

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "reasignar_auditor.py", "--swaps", str(swaps_path), "--dry-run",
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"a@apolo.com.py": 111, "b@apolo.com.py": 222}
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    mock_client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    with patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.update_task_assignees.assert_not_called()
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_reasignar_auditor.py -k test_main -v`
Expected: FAIL with `AttributeError: module 'reasignar_auditor' has no attribute 'main'`

- [ ] **Step 3: Implement `main()`**

Append to `reasignar_auditor.py`:

```python
def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Reasignar auditor responsable por sucursal")
    parser.add_argument("--swaps", required=True,
                        help="Excel con columnas EMPRESA, SUCURSAL, CORREO_ANTERIOR, CORREO_NUEVO")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    members  = client.get_members(team_id)
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    swaps = parse_swaps(args.swaps)

    total_reasignadas = total_errores = 0
    for swap in swaps:
        result = process_swap(swap, client, space_id, members, dry_run=args.dry_run)
        total_reasignadas += result["reasignadas"]
        total_errores += result["errores"]

    print(f"\nTotal: {total_reasignadas} reasignadas | {total_errores} errores.")


if __name__ == "__main__":
    main()
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_reasignar_auditor.py -v`
Expected: all tests in the file pass (20 total: 2 parse_swaps + 4 find_* + 5 tasks_to_reassign + 3 reassign_task + 7 process_swap + 2 main)

- [ ] **Step 5: Run the full project test suite**

Run: `python -m pytest tests/ -v`
Expected: all tests pass, no regressions

- [ ] **Step 6: Document the script in `CLAUDE.md`**

In `CLAUDE.md`, under the "Cómo ejecutar" section (after the `exportar_tareas.py` examples), add:

```markdown
# Reasignar auditor responsable de una o varias sucursales (rotación de auditores)
# swaps.xlsx: columnas EMPRESA, SUCURSAL, CORREO_ANTERIOR, CORREO_NUEVO
python reasignar_auditor.py --swaps swaps.xlsx --dry-run
python reasignar_auditor.py --swaps swaps.xlsx
```

Also add `reasignar_auditor.py` to the "Arquitectura" file tree (after `exportar_tareas.py`):

```
reasignar_auditor.py                   → reasigna el auditor responsable de tareas abiertas cuando rota de sucursal (lee swaps.xlsx)
```

- [ ] **Step 7: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py CLAUDE.md
git commit -m "feat: agregar CLI reasignar_auditor.py y documentar en CLAUDE.md"
```

---

## Manual verification (post-implementation, not automated)

Once merged, before relying on this in production:

1. Run `python reasignar_auditor.py --swaps swaps.xlsx --dry-run` against a real (small, low-risk) sucursal swap and confirm the printed task list matches what's expected in the ClickUp UI.
2. Run it for real on that same sucursal and confirm in ClickUp that: the new auditor is now assigned, the old auditor is removed, any co-responsable is untouched, and closed tasks were not modified.
