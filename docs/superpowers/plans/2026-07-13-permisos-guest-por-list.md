# Permisos de auditores guest: acceso por List, no por Folder — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que los auditores guest de ClickUp solo vean las tareas de su sucursal activa, compartiendo acceso a nivel de List (no de Folder), automatizando ese sharing/revocación en los scripts que ya manejan creación y rotación de auditores.

**Architecture:** `clickup_api.py` gana dos métodos de bajo nivel (`add_guest_to_list`, `remove_guest_from_list`) que envuelven los endpoints de guest-sharing de ClickUp y devuelven `False` en vez de propagar cuando la API no está disponible (plan no Enterprise). `create_tasks.py` los usa al crear una List nueva; `reasignar_auditor.py` los usa en cada swap de auditor. Un script nuevo de solo lectura, `checklist_permisos.py`, genera el checklist para la limpieza manual inicial (quitar el Folder compartido, compartir cada List individualmente).

**Tech Stack:** Python 3, `requests`, `pandas`/`openpyxl` (Excel), `pytest` + `unittest.mock.MagicMock` para tests (sin integración real contra ClickUp).

## Global Constraints

- Nunca compartir a nivel de **Folder** con guests — el sharing siempre es a nivel de **List**.
- Ninguna falla de `add_guest_to_list`/`remove_guest_from_list` debe abortar un script — se degrada a un mensaje `[ACCIÓN MANUAL]` impreso por stdout y se continúa.
- `--dry-run` (en `reasignar_auditor.py`) nunca debe llamar a la API real, ni siquiera a los métodos de guest-sharing.
- Sin tests de integración contra ClickUp real — todos los tests mockean `requests.Session.request` (tests de `clickup_api.py`) o el propio `ClickUpClient` con `MagicMock` (tests de los scripts), siguiendo el patrón ya existente en `tests/test_clickup_api.py` y `tests/test_reasignar_auditor.py`.
- Cada script que imprime en stdout usa `sys.stdout.reconfigure(encoding="utf-8")` al inicio de `main()` (ya establecido en los scripts existentes, por la codificación de cmd.exe en Windows).
- Asume que una List (sucursal) tiene un solo auditor responsable a la vez — confirmado con el usuario, documentado como límite explícito del diseño.

---

## Task 1: `clickup_api.py` — métodos de guest-sharing por List

**Files:**
- Modify: `clickup_api.py` (agregar métodos después de `delete_list`, línea 202)
- Test: `tests/test_clickup_api.py` (agregar al final del archivo)

**Interfaces:**
- Produces: `ClickUpClient.add_guest_to_list(list_id: str, guest_id: int, permission_level: str = "view") -> bool`, `ClickUpClient.remove_guest_from_list(list_id: str, guest_id: int) -> bool`. Ambos devuelven `False` (nunca propagan excepción) si la llamada HTTP falla por cualquier motivo.

- [x] **Step 1: Escribir los tests que fallan**

Agregar al final de `tests/test_clickup_api.py`:

```python
def test_add_guest_to_list_returns_true_on_success(client):
    with patch('requests.Session.request', return_value=mock_response({})):
        result = client.add_guest_to_list("list_xyz", 222)
    assert result is True


def test_add_guest_to_list_sends_permission_level_and_endpoint(client):
    with patch('requests.Session.request', return_value=mock_response({})) as mock_req:
        client.add_guest_to_list("list_xyz", 222)
    url = mock_req.call_args_list[0][0][1]
    assert url == f"{BASE}/list/list_xyz/guest/222"
    assert mock_req.call_args_list[0][1]["json"] == {"permission_level": "view"}


def test_add_guest_to_list_returns_false_on_error(client):
    forbidden = MagicMock()
    forbidden.status_code = 403
    forbidden.raise_for_status.side_effect = requests.exceptions.HTTPError("403")
    with patch('requests.Session.request', return_value=forbidden):
        result = client.add_guest_to_list("list_xyz", 222)
    assert result is False


def test_remove_guest_from_list_returns_true_on_success(client):
    with patch('requests.Session.request', return_value=mock_response({})):
        result = client.remove_guest_from_list("list_xyz", 111)
    assert result is True


def test_remove_guest_from_list_calls_delete_on_correct_endpoint(client):
    with patch('requests.Session.request', return_value=mock_response({})) as mock_req:
        client.remove_guest_from_list("list_xyz", 111)
    method = mock_req.call_args_list[0][0][0]
    url = mock_req.call_args_list[0][0][1]
    assert method == "DELETE"
    assert url == f"{BASE}/list/list_xyz/guest/111"


def test_remove_guest_from_list_returns_false_on_error(client):
    forbidden = MagicMock()
    forbidden.status_code = 403
    forbidden.raise_for_status.side_effect = requests.exceptions.HTTPError("403")
    with patch('requests.Session.request', return_value=forbidden):
        result = client.remove_guest_from_list("list_xyz", 111)
    assert result is False
```

- [x] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_clickup_api.py -k guest -v`
Expected: FAIL con `AttributeError: 'ClickUpClient' object has no attribute 'add_guest_to_list'`

- [x] **Step 3: Implementar los métodos**

En `clickup_api.py`, agregar después de `delete_list` (línea 202, antes de `add_watcher`):

```python
    def _delete(self, path: str) -> None:
        r = self.session.request("DELETE", f"{self.BASE}{path}")
        r.raise_for_status()

    def add_guest_to_list(self, list_id: str, guest_id: int, permission_level: str = "view") -> bool:
        """Comparte una List con un guest. Devuelve False (sin excepción) si la
        API no lo permite (ej. endpoint exclusivo del plan Enterprise) — quien
        llama debe mostrar una instrucción manual en ese caso."""
        try:
            self._post(f"/list/{list_id}/guest/{guest_id}", {"permission_level": permission_level})
            return True
        except Exception:
            return False

    def remove_guest_from_list(self, list_id: str, guest_id: int) -> bool:
        """Revoca el acceso de un guest a una List. Mismo contrato de error que
        add_guest_to_list: devuelve False en vez de propagar."""
        try:
            self._delete(f"/list/{list_id}/guest/{guest_id}")
            return True
        except Exception:
            return False
```

- [x] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_clickup_api.py -k guest -v`
Expected: 6 tests PASS

- [x] **Step 5: Correr toda la suite de `test_clickup_api.py` para descartar regresiones**

Run: `python -m pytest tests/test_clickup_api.py -v`
Expected: todos PASS (sin cambios en el resto de los métodos)

- [x] **Step 6: Commit**

```bash
git add clickup_api.py tests/test_clickup_api.py
git commit -m "feat: agregar add_guest_to_list/remove_guest_from_list a ClickUpClient"
```

---

## Task 2: `reasignar_auditor.py` — sync de guest access en cada swap

**Files:**
- Modify: `reasignar_auditor.py` (nueva función + cambio en `process_swap`, líneas 108-118)
- Test: `tests/test_reasignar_auditor.py` (agregar tests)

**Interfaces:**
- Consumes: `ClickUpClient.add_guest_to_list(list_id, guest_id) -> bool`, `ClickUpClient.remove_guest_from_list(list_id, guest_id) -> bool` (Task 1).
- Produces: `sync_list_guest_access(client, list_id: str, sucursal: str, correo_anterior: str, correo_nuevo: str, old_id: int, new_id: int, dry_run: bool = False) -> None`.

- [x] **Step 1: Escribir los tests que fallan**

Agregar a `tests/test_reasignar_auditor.py`, después de `_swap` (línea 143) y antes de `test_process_swap_reassigns_matching_open_tasks`:

```python
def test_sync_list_guest_access_shares_new_and_revokes_old(capsys):
    client = MagicMock()
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = True

    reasignar_auditor.sync_list_guest_access(
        client, "list_1", "CDE", "a@apolo.com.py", "b@apolo.com.py",
        old_id=111, new_id=222,
    )

    client.add_guest_to_list.assert_called_once_with("list_1", 222)
    client.remove_guest_from_list.assert_called_once_with("list_1", 111)
    out = capsys.readouterr().out
    assert "[OK]" in out


def test_sync_list_guest_access_prints_manual_action_when_add_fails(capsys):
    client = MagicMock()
    client.add_guest_to_list.return_value = False
    client.remove_guest_from_list.return_value = True

    reasignar_auditor.sync_list_guest_access(
        client, "list_1", "CDE", "a@apolo.com.py", "b@apolo.com.py",
        old_id=111, new_id=222,
    )

    out = capsys.readouterr().out
    assert "[ACCIÓN MANUAL]" in out
    assert "CDE" in out
    assert "b@apolo.com.py" in out


def test_sync_list_guest_access_prints_manual_action_when_remove_fails(capsys):
    client = MagicMock()
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = False

    reasignar_auditor.sync_list_guest_access(
        client, "list_1", "CDE", "a@apolo.com.py", "b@apolo.com.py",
        old_id=111, new_id=222,
    )

    out = capsys.readouterr().out
    assert "[ACCIÓN MANUAL]" in out
    assert "a@apolo.com.py" in out


def test_sync_list_guest_access_dry_run_does_not_call_api(capsys):
    client = MagicMock()

    reasignar_auditor.sync_list_guest_access(
        client, "list_1", "CDE", "a@apolo.com.py", "b@apolo.com.py",
        old_id=111, new_id=222, dry_run=True,
    )

    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()
    out = capsys.readouterr().out
    assert "[DRY-RUN]" in out


def test_process_swap_syncs_list_guest_access_even_with_zero_tasks():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    client.get_all_tasks.return_value = []

    process_swap(_swap(), client, "space_1", MEMBERS)

    client.add_guest_to_list.assert_called_once_with("l1", 222)
    client.remove_guest_from_list.assert_called_once_with("l1", 111)


def test_process_swap_dry_run_reports_guest_sync_without_calling_api(capsys):
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    process_swap(_swap(), client, "space_1", MEMBERS, dry_run=True)

    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()
    out = capsys.readouterr().out
    assert "[DRY-RUN]" in out
```

- [x] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_reasignar_auditor.py -k "sync_list_guest_access or syncs_list_guest_access or dry_run_reports_guest_sync" -v`
Expected: FAIL con `AttributeError: module 'reasignar_auditor' has no attribute 'sync_list_guest_access'`

- [x] **Step 3: Implementar `sync_list_guest_access` y usarla en `process_swap`**

En `reasignar_auditor.py`, agregar la función nueva antes de `def process_swap` (línea 85):

```python
def sync_list_guest_access(client, list_id: str, sucursal: str,
                            correo_anterior: str, correo_nuevo: str,
                            old_id: int, new_id: int, dry_run: bool = False) -> None:
    """Comparte la List con el auditor nuevo y revoca el acceso del anterior.
    Si la API de guest-sharing no está disponible (plan no Enterprise), no
    aborta: imprime la instrucción manual equivalente."""
    if dry_run:
        print(f"  [DRY-RUN] Compartir List '{sucursal}' con {correo_nuevo} y revocar acceso de {correo_anterior}")
        return

    if client.add_guest_to_list(list_id, new_id):
        print(f"  [OK] List '{sucursal}' compartida con {correo_nuevo}")
    else:
        print(f"  [ACCIÓN MANUAL] Compartir la List '{sucursal}' con {correo_nuevo} desde la UI de ClickUp")

    if client.remove_guest_from_list(list_id, old_id):
        print(f"  [OK] Acceso de {correo_anterior} revocado de la List '{sucursal}'")
    else:
        print(f"  [ACCIÓN MANUAL] Revocar el acceso de {correo_anterior} a la List '{sucursal}' desde la UI de ClickUp")
```

Reemplazar dentro de `process_swap` (líneas 108-113):

```python
    if correo_anterior == correo_nuevo:
        print("  [--] Sin cambios (correo anterior == correo nuevo)")
        return {"reasignadas": 0, "errores": 0}

    old_id = members[correo_anterior]
    new_id = members[correo_nuevo]
```

por:

```python
    if correo_anterior == correo_nuevo:
        print("  [--] Sin cambios (correo anterior == correo nuevo)")
        return {"reasignadas": 0, "errores": 0}

    old_id = members[correo_anterior]
    new_id = members[correo_nuevo]

    sync_list_guest_access(client, list_id, sucursal, correo_anterior, correo_nuevo,
                            old_id, new_id, dry_run=dry_run)
```

(El resto de `process_swap` — `tasks_to_reassign`, el loop de `reassign_task`, el resumen — queda sin cambios.)

- [x] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_reasignar_auditor.py -v`
Expected: todos PASS (los tests viejos de `process_swap` siguen pasando porque `MagicMock()` es truthy por defecto — `add_guest_to_list`/`remove_guest_from_list` "tienen éxito" salvo que un test configure explícitamente `return_value=False`)

- [x] **Step 5: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py
git commit -m "feat: sincronizar acceso de List al reasignar auditor entre sucursales"
```

---

## Task 3: `create_tasks.py` — compartir la List al crearla

**Files:**
- Modify: `create_tasks.py` (nuevos helpers + cambio en `run()`, línea 144)
- Test: `tests/test_create_tasks.py`

**Interfaces:**
- Consumes: `ClickUpClient.add_guest_to_list(list_id, guest_id) -> bool` (Task 1).
- Produces: `_responsables_for_sucursal(suc_tasks: list) -> list[str]`, `_share_list_with_responsables(client, list_id: str, sucursal: str, correos: list, members: dict) -> None`.

- [x] **Step 1: Escribir los tests que fallan**

Agregar a `tests/test_create_tasks.py`:

```python
def test_responsables_for_sucursal_returns_sorted_unique_emails():
    suc_tasks = [
        {"correos": ["b@apolo.com.py", "a@apolo.com.py"]},
        {"correos": ["a@apolo.com.py"]},
    ]
    assert create_tasks._responsables_for_sucursal(suc_tasks) == ["a@apolo.com.py", "b@apolo.com.py"]


def test_share_list_with_responsables_calls_add_guest_for_each_known_email(capsys):
    from unittest.mock import MagicMock
    client = MagicMock()
    client.add_guest_to_list.return_value = True
    members = {"a@apolo.com.py": 111, "b@apolo.com.py": 222}

    create_tasks._share_list_with_responsables(client, "list_1", "CDE",
                                                ["a@apolo.com.py", "b@apolo.com.py"], members)

    client.add_guest_to_list.assert_any_call("list_1", 111)
    client.add_guest_to_list.assert_any_call("list_1", 222)
    out = capsys.readouterr().out
    assert "[OK]" in out


def test_share_list_with_responsables_warns_on_unknown_email(capsys):
    from unittest.mock import MagicMock
    client = MagicMock()
    members = {}

    create_tasks._share_list_with_responsables(client, "list_1", "CDE", ["x@apolo.com.py"], members)

    client.add_guest_to_list.assert_not_called()
    out = capsys.readouterr().out
    assert "[WARN]" in out


def test_share_list_with_responsables_prints_manual_action_on_api_failure(capsys):
    from unittest.mock import MagicMock
    client = MagicMock()
    client.add_guest_to_list.return_value = False
    members = {"a@apolo.com.py": 111}

    create_tasks._share_list_with_responsables(client, "list_1", "CDE", ["a@apolo.com.py"], members)

    out = capsys.readouterr().out
    assert "[ACCIÓN MANUAL]" in out


def test_run_shares_new_list_with_responsables_from_excel(monkeypatch):
    from unittest.mock import patch, MagicMock

    tareas = [
        {"cod": 70, "nombre": "Arqueo caja fuerte", "empresa": "NEOMARKET SA", "sucursal": "BOX MINGA GUAZU",
         "sector": "", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": ["auditor9@apolo.com.py"], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")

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
         patch("create_tasks.renovar_run"):
        create_tasks.run("NEOMARKET SA", 2026, "dummy.xlsx")

    mock_client.add_guest_to_list.assert_called_once_with("list_1", 9)
```

- [x] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_create_tasks.py -k "responsables_for_sucursal or share_list_with_responsables or shares_new_list" -v`
Expected: FAIL con `AttributeError: module 'create_tasks' has no attribute '_responsables_for_sucursal'`

- [x] **Step 3: Implementar los helpers y usarlos en `run()`**

En `create_tasks.py`, agregar después de `_get_sucursales` (línea 51), antes de `def dry_run`:

```python
def _responsables_for_sucursal(suc_tasks: list) -> list:
    correos = set()
    for t in suc_tasks:
        correos.update(t.get("correos", []))
    return sorted(correos)


def _share_list_with_responsables(client, list_id: str, sucursal: str,
                                   correos: list, members: dict) -> None:
    for correo in correos:
        guest_id = members.get(correo)
        if guest_id is None:
            print(f"  [WARN] Responsable '{correo}' no encontrado en el workspace — no se pudo compartir la List.")
            continue
        if client.add_guest_to_list(list_id, guest_id):
            print(f"  [OK] List '{sucursal}' compartida con {correo}")
        else:
            print(f"  [ACCIÓN MANUAL] Compartir la List '{sucursal}' con {correo} desde la UI de ClickUp")
```

Reemplazar dentro de `run()` (línea 144):

```python
        list_id = client.create_list(folder_id, s)
```

por:

```python
        list_id = client.create_list(folder_id, s)
        _share_list_with_responsables(client, list_id, s, _responsables_for_sucursal(suc_tasks), members)
```

- [x] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_create_tasks.py -v`
Expected: todos PASS

- [x] **Step 5: Commit**

```bash
git add create_tasks.py tests/test_create_tasks.py
git commit -m "feat: compartir la List con sus responsables al crear una sucursal nueva"
```

---

## Task 4: `checklist_permisos.py` — checklist de limpieza manual inicial

> **Superseded (2026-07-13):** `checklist_permisos.py` se implementó y commiteó según esta task, pero el plan posterior `2026-07-13-asignacion-diferida-via-swaps.md` (Task 1) lo eliminó — dejó de encajar una vez que la asignación se movió por completo a `reasignar_auditor.py`. Ver ese plan para el detalle de la eliminación.

**Files:**
- Create: `checklist_permisos.py`
- Test: `tests/test_checklist_permisos.py`

**Interfaces:**
- Consumes: `excel_parser.parse_excel(path: str) -> list[dict]` (ya existente, devuelve dicts con `empresa`, `sucursal`, `correos`).
- Produces: `build_checklist(tasks: list, empresa: str = None) -> dict[tuple[str, str], list[str]]`, `print_checklist(checklist: dict) -> None`, `main() -> None`.

- [x] **Step 1: Escribir los tests que fallan**

Crear `tests/test_checklist_permisos.py`:

```python
import sys
from unittest.mock import patch

import checklist_permisos


def _tarea(empresa, sucursal, correos):
    return {"empresa": empresa, "sucursal": sucursal, "correos": correos}


def test_build_checklist_agrupa_por_sucursal_y_junta_correos_unicos():
    tasks = [
        _tarea("NEOMARKET SA", "CDE", ["a@apolo.com.py"]),
        _tarea("NEOMARKET SA", "CDE", ["b@apolo.com.py", "a@apolo.com.py"]),
    ]
    checklist = checklist_permisos.build_checklist(tasks)
    assert checklist == {("NEOMARKET SA", "CDE"): ["a@apolo.com.py", "b@apolo.com.py"]}


def test_build_checklist_filtra_por_empresa():
    tasks = [
        _tarea("NEOMARKET SA", "CDE", ["a@apolo.com.py"]),
        _tarea("APOLO IMPORT SA", "MATRIZ", ["c@apolo.com.py"]),
    ]
    checklist = checklist_permisos.build_checklist(tasks, empresa="APOLO IMPORT SA")
    assert checklist == {("APOLO IMPORT SA", "MATRIZ"): ["c@apolo.com.py"]}


def test_build_checklist_omite_filas_sin_sucursal():
    tasks = [_tarea("NEOMARKET SA", "", ["a@apolo.com.py"])]
    checklist = checklist_permisos.build_checklist(tasks)
    assert checklist == {}


def test_print_checklist_lists_sucursal_and_correos(capsys):
    checklist = {("NEOMARKET SA", "CDE"): ["a@apolo.com.py", "b@apolo.com.py"]}
    checklist_permisos.print_checklist(checklist)
    out = capsys.readouterr().out
    assert "NEOMARKET SA" in out
    assert "CDE" in out
    assert "a@apolo.com.py, b@apolo.com.py" in out


def test_print_checklist_flags_sucursal_sin_responsable(capsys):
    checklist = {("NEOMARKET SA", "CDE"): []}
    checklist_permisos.print_checklist(checklist)
    out = capsys.readouterr().out
    assert "sin responsable" in out


def test_main_reads_excel_and_prints_checklist(monkeypatch, capsys):
    tasks = [_tarea("NEOMARKET SA", "CDE", ["a@apolo.com.py"])]
    monkeypatch.setattr(sys, "argv", ["checklist_permisos.py", "--excel", "dummy.xlsx"])

    with patch("checklist_permisos.parse_excel", return_value=tasks):
        checklist_permisos.main()

    out = capsys.readouterr().out
    assert "CDE" in out
    assert "a@apolo.com.py" in out
```

- [x] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_checklist_permisos.py -v`
Expected: FAIL con `ModuleNotFoundError: No module named 'checklist_permisos'`

- [x] **Step 3: Implementar `checklist_permisos.py`**

Crear `checklist_permisos.py`:

```python
# -*- coding: utf-8 -*-
"""
Genera el checklist de a quién compartir cada List (sucursal) de ClickUp,
para la limpieza manual de permisos: sacar el acceso a nivel de Folder que
hoy tienen todos los auditores guest, y compartir cada List individualmente
solo con su responsable vigente según el Excel.

No toca ClickUp — es de solo lectura sobre el Excel.

Uso:
  python checklist_permisos.py --excel ci_clickup.xlsx
  python checklist_permisos.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
"""

import argparse
import sys

from excel_parser import parse_excel


def build_checklist(tasks: list, empresa: str = None) -> dict:
    """Agrupa por (empresa, sucursal) -> lista ordenada de correos únicos."""
    if empresa:
        tasks = [t for t in tasks if t["empresa"] == empresa]

    grouped = {}
    for t in tasks:
        if not t.get("sucursal"):
            continue
        key = (t["empresa"], t["sucursal"])
        grouped.setdefault(key, set()).update(t.get("correos", []))

    return {key: sorted(correos) for key, correos in sorted(grouped.items())}


def print_checklist(checklist: dict) -> None:
    print("\nChecklist de permisos por List (sucursal):\n")
    for (empresa, sucursal), correos in checklist.items():
        correos_str = ", ".join(correos) if correos else "(sin responsable en el Excel)"
        print(f"  [{empresa}] List '{sucursal}' -> compartir solo con: {correos_str}")
    print(f"\nTotal: {len(checklist)} sucursales.")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(
        description="Genera el checklist de a quién compartir cada List (sucursal) de ClickUp"
    )
    parser.add_argument("--excel", required=True)
    parser.add_argument("--empresa", default=None)
    args = parser.parse_args()

    tasks = parse_excel(args.excel)
    checklist = build_checklist(tasks, empresa=args.empresa)
    print_checklist(checklist)


if __name__ == "__main__":
    main()
```

- [x] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_checklist_permisos.py -v`
Expected: todos PASS

- [x] **Step 5: Commit**

```bash
git add checklist_permisos.py tests/test_checklist_permisos.py
git commit -m "feat: agregar checklist_permisos.py para guiar la limpieza manual de permisos"
```

---

## Task 5: `CLAUDE.md` — documentar el modelo de permisos

> **Superseded (2026-07-13):** la sección de `CLAUDE.md` escrita según esta task fue reescrita por completo por el plan posterior `2026-07-13-asignacion-diferida-via-swaps.md` (Task 5), que documenta el flujo invertido (crear sin asignar → compartir List a mano → asignar vía `reasignar_auditor.py`). El contenido vigente hoy en `CLAUDE.md` es el de ese plan, no el de abajo.

**Files:**
- Modify: `CLAUDE.md`

**Interfaces:**
- Consumes: nada (solo documentación).
- Produces: nada (no afecta código ni tests de otras tareas).

- [x] **Step 1: Agregar el comando de `checklist_permisos.py` a "Cómo ejecutar"**

En el bloque de comandos bajo `## Cómo ejecutar`, después del bloque de `reasignar_auditor.py` y antes de `# Tests`, agregar:

```bash
# Generar checklist de a quién compartir cada List (sucursal) de ClickUp
# (para la limpieza manual: sacar el acceso a nivel de Folder, compartir cada List por separado)
python checklist_permisos.py --excel ci_clickup.xlsx
python checklist_permisos.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
```

- [x] **Step 2: Agregar la sección nueva sobre el modelo de permisos**

Insertar, después de la línea `Helpers en \`renovar_tareas.py\`: ...` (fin de la sección "Estructura por sector (NEOMARKET SA)") y antes de `## Frecuencia "S/necesidad" (tareas a demanda)`:

```markdown
## Permisos de auditores guest: acceso por List, no por Folder

Los auditores están dados de alta en el workspace de ClickUp como **Guests**. El acceso compartido debe darse siempre a nivel de **List** (una sucursal), nunca a nivel de **Folder** (una empresa) — el acceso a Folder se hereda automáticamente a todas las Lists de adentro, exponiendo las tareas de todas las sucursales (y sus auditores) a cualquier guest que tenga ese acceso. El flag `"private": True` con el que se crean las tareas no evita esto: solo protege frente a alguien sin ningún acceso al contenedor, no frente a un guest que ya tiene acceso al Folder.

- `create_tasks.py` comparte automáticamente cada List nueva con el/los correo(s) de `CORREO RESPONSABLE` de esa sucursal (`_share_list_with_responsables`).
- `reasignar_auditor.py` (`sync_list_guest_access`, llamado desde `process_swap`) comparte la List con el auditor nuevo y revoca el acceso del anterior en cada swap — corre siempre, incluso si no hay tareas abiertas para reasignar en ese momento.
- Ambos dependen de `ClickUpClient.add_guest_to_list` / `remove_guest_from_list`, que devuelven `False` (sin excepción) si la API no lo permite — en ese caso el script imprime `[ACCIÓN MANUAL]` con la List y el correo exactos, y sigue con el resto del trabajo sin abortar.
- Asume que **una List tiene un solo auditor responsable a la vez** (confirmado: no hay sectores de una misma sucursal con auditores distintos simultáneos) — si esto cambiara, compartir toda la List ya no alcanzaría para aislar la privacidad entre auditores de una misma sucursal.
- Limpieza inicial (una sola vez, manual): quitar el acceso a nivel de Folder que hoy tienen los auditores guest y compartir cada List individualmente con su responsable vigente. `checklist_permisos.py` genera esa lista a partir del Excel para no tener que revisarlo sucursal por sucursal a mano.
```

- [x] **Step 3: Agregar el quirk de la API a "Quirks conocidos de la API ClickUp v2"**

Agregar al final de esa lista de bullets:

```markdown
- `Add Guest To List` / `Remove Guest From List` (`POST`/`DELETE /list/{list_id}/guest/{guest_id}`): son endpoints exclusivos del **plan Enterprise** de ClickUp — en planes inferiores devuelven error y hay que compartir/revocar manualmente desde la UI. `ClickUpClient.add_guest_to_list`/`remove_guest_from_list` devuelven `False` en ese caso en vez de propagar la excepción.
```

- [x] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar modelo de permisos guest por List en CLAUDE.md"
```

---

## Fuera de alcance (heredado del spec)

- Automatizar la limpieza inicial de Folder (quitar el acceso actual de todos los guests) — es manual, una sola vez, guiada por `checklist_permisos.py`.
- Resolver el caso "varios auditores por sucursal" — confirmado que no ocurre hoy.
- Detectar o validar el plan de ClickUp del workspace de forma programática.
- Cambios al modelo de Members/watchers (`CLICKUP_ADMIN_EMAIL`, `CLICKUP_WATCHER_EMAILS`).
- Resolver si `get_members` incluye Guests contra el workspace real — si no los incluye, `members.get(correo)` devuelve `None` y tanto `_share_list_with_responsables` como `process_swap` (que ya falla antes por "Correos no encontrados en el workspace") lo reportan como `[WARN]`/`[ERROR]` en vez de fallar en silencio. Verificar esto contra el workspace real queda para cuando se ejecute este plan, no bloquea la implementación (el contrato ya maneja el caso `None`).
