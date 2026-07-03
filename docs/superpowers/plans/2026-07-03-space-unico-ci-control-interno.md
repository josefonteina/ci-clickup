# Space Único CI CONTROL INTERNO Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hacer que todas las empresas del Excel (`APOLO IMPORT SA`, `NEOMARKET SA`, y cualquier futura) creen y lean sus tareas en un único Space de ClickUp fijo (`CI CONTROL INTERNO`) en vez de un Space por empresa.

**Architecture:** Se agrega una constante `CLICKUP_SPACE_NAME` en `renovar_tareas.py` (ya alberga los helpers compartidos `folder_name_for`/`list_name_for`). Los 4 scripts que hoy resuelven el Space por nombre de empresa (`create_tasks.py`, `renovar_tareas.py`, `exportar_tareas.py`, `limpiar_tareas.py`) pasan a resolverlo por esa constante. `exportar_tareas.py` y `limpiar_tareas.py` necesitan además un mecanismo nuevo para saber qué folder del Space compartido pertenece a qué empresa (antes lo sabían gratis porque el Space ya era exclusivo de una empresa) — se resuelve reconstruyendo el nombre de folder esperado por empresa+sucursal con el helper existente `folder_name_for` y comparándolo contra los folders reales.

**Tech Stack:** Python 3, pytest, `unittest.mock` (patch/MagicMock), sin llamadas reales a la API de ClickUp en tests.

## Global Constraints

- No se migra ningún dato de los Spaces viejos (`APOLO IMPORT SA`, `NEOMARKET SA`, `CONTROL INTERNO` histórico) — quedan intactos, fuera de alcance.
- Los folders de NEOMARKET SA mantienen su nombre actual sin prefijo de empresa (`PANEL BOX MINGA GUAZU`, `PANEL BOX SAN JOSE`) — decisión explícita del usuario, no se cambia `folder_name_for`.
- El nombre exacto del Space compartido es `CI CONTROL INTERNO` (debe coincidir letra por letra con el Space ya creado en ClickUp).
- El flag `--empresa` de los scripts sigue filtrando filas del Excel; deja de determinar el Space.
- No se resuelve en este trabajo el acceso faltante de `gtecontrolinterno@apolo.com.py` al nuevo Space — solo se documenta como limitación conocida.

---

### Task 1: Constante de Space compartido en `create_tasks.py` y `renovar_tareas.py`

**Files:**
- Modify: `renovar_tareas.py:59-61` (agregar constante después de `RESULTADO_OPTIONS`)
- Modify: `create_tasks.py:30-40` (importar constante), `create_tasks.py:133` (usarla)
- Modify: `renovar_tareas.py:445` (usarla en `main()`)
- Test: `tests/test_create_tasks.py`
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Produces: `renovar_tareas.CLICKUP_SPACE_NAME` (str, valor `"CI CONTROL INTERNO"`) — usado por `create_tasks.py`, `exportar_tareas.py` (Task 2) y `limpiar_tareas.py` (Task 3).

- [ ] **Step 1: Escribir el test que falla para `create_tasks.run()`**

Agregar al final de `tests/test_create_tasks.py`:

```python
def test_run_resolves_space_by_fixed_constant(monkeypatch):
    from unittest.mock import patch, MagicMock
    from renovar_tareas import CLICKUP_SPACE_NAME

    tarea = {
        "cod": 1, "nombre": "X", "empresa": "APOLO IMPORT SA", "sucursal": None,
        "sector": "", "correos": [], "criterios": [], "tipo": "", "area": "",
        "frecuencia": "Mensual", "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1}

    with patch("create_tasks.parse_excel", return_value=[tarea]), \
         patch("create_tasks.ClickUpClient", return_value=mock_client):
        create_tasks.run("APOLO IMPORT SA", 2026, "dummy.xlsx")

    mock_client.get_space_by_name.assert_called_once_with("team1", CLICKUP_SPACE_NAME)
```

`sucursal: None` hace que `_get_sucursales` devuelva `[]` y el loop de sucursales de `run()` no se ejecute — así el test aísla la línea de resolución de Space sin necesitar mockear todo el flujo de creación de listas/tareas.

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `python -m pytest tests/test_create_tasks.py::test_run_resolves_space_by_fixed_constant -v`
Expected: FAIL con `ImportError: cannot import name 'CLICKUP_SPACE_NAME' from 'renovar_tareas'`

- [ ] **Step 3: Escribir el test que falla para `renovar_tareas.main()`**

Agregar al final de `tests/test_renovar_tareas.py`:

```python
def test_main_resolves_space_by_fixed_constant(monkeypatch):
    import sys
    from unittest.mock import patch, MagicMock
    import renovar_tareas

    tarea = {
        "cod": 1, "nombre": "X", "empresa": "APOLO IMPORT SA", "sucursal": None,
        "sector": "", "correos": [], "criterios": [], "tipo": "", "area": "",
        "frecuencia": "Mensual", "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")
    monkeypatch.setattr(sys, "argv", [
        "renovar_tareas.py", "--empresa", "APOLO IMPORT SA",
        "--anio", "2026", "--excel", "dummy.xlsx",
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1}

    with patch("renovar_tareas.parse_excel", return_value=[tarea]), \
         patch("renovar_tareas.ClickUpClient", return_value=mock_client):
        renovar_tareas.main()

    mock_client.get_space_by_name.assert_called_once_with("team1", renovar_tareas.CLICKUP_SPACE_NAME)
```

Misma lógica: `sucursal: None` deja `all_sucursales = []` y `target = []`, así que el `for sucursal in target:` de `main()` (línea 447) no se ejecuta y solo se ejercita la resolución de Space.

- [ ] **Step 4: Correr ambos tests y verificar que fallan**

Run: `python -m pytest tests/test_create_tasks.py::test_run_resolves_space_by_fixed_constant tests/test_renovar_tareas.py::test_main_resolves_space_by_fixed_constant -v`
Expected: ambos FAIL (el primero por `ImportError`, el segundo porque `mock_client.get_space_by_name` fue llamado con `"APOLO IMPORT SA"` en vez de la constante — de momento ni siquiera existe la constante, así que también es `ImportError` en el import del módulo `renovar_tareas` si Task 1 aún no tocó nada; confirmar que el mensaje de error apunta a la ausencia de `CLICKUP_SPACE_NAME` o al valor incorrecto pasado a `get_space_by_name`).

- [ ] **Step 5: Agregar la constante en `renovar_tareas.py`**

En `renovar_tareas.py`, inmediatamente después de la línea 60 (`RESULTADO_OPTIONS    = ["SIN ANOMALÍAS", "CON ANOMALÍAS"]`), agregar:

```python

CLICKUP_SPACE_NAME = "CI CONTROL INTERNO"
```

- [ ] **Step 6: Usar la constante en `renovar_tareas.py main()`**

En `renovar_tareas.py:445`, reemplazar:

```python
    space_id = client.get_space_by_name(team_id, args.empresa)
```

por:

```python
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
```

- [ ] **Step 7: Importar la constante y usarla en `create_tasks.py`**

En `create_tasks.py:30-40`, el bloque de import actual es:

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

Reemplazar por:

```python
from renovar_tareas import (
    CLICKUP_SPACE_NAME,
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

En `create_tasks.py:133`, reemplazar:

```python
    space_id = client.get_space_by_name(team_id, empresa)
```

por:

```python
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
```

- [ ] **Step 8: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_create_tasks.py tests/test_renovar_tareas.py -v`
Expected: PASS (todos, incluyendo los 2 nuevos)

- [ ] **Step 9: Correr la suite completa para descartar regresiones**

Run: `python -m pytest tests/ -v`
Expected: PASS (todos)

- [ ] **Step 10: Commit**

```bash
git add renovar_tareas.py create_tasks.py tests/test_create_tasks.py tests/test_renovar_tareas.py
git commit -m "feat: resolver Space por constante compartida en vez de por empresa"
```

---

### Task 2: `exportar_tareas.py` — resolver Space una sola vez y atribuir folders por empresa

**Files:**
- Modify: `exportar_tareas.py:24-30` (eliminar `sucursal_from_folder_name`, agregar `build_folder_lookup`)
- Modify: `exportar_tareas.py:101-156` (imports y `export()`)
- Test: `tests/test_exportar_tareas.py`

**Interfaces:**
- Consumes: `renovar_tareas.folder_name_for(empresa: str, sucursal: str, tareas: list[dict]) -> str`, `renovar_tareas.CLICKUP_SPACE_NAME` (de Task 1).
- Produces: `exportar_tareas.build_folder_lookup(all_tasks: list[dict]) -> dict[str, tuple[str, str]]` — mapea nombre de folder esperado a `(empresa, sucursal)`.

- [ ] **Step 1: Escribir los tests que fallan para `build_folder_lookup`**

En `tests/test_exportar_tareas.py`, reemplazar la línea 1 (import) de:

```python
from exportar_tareas import parse_checklist_item, sucursal_from_folder_name, parse_task_name, task_to_row, _sanitize_cell, _dropdown_option_name, _format_epoch_ms
```

por:

```python
from exportar_tareas import parse_checklist_item, build_folder_lookup, parse_task_name, task_to_row, _sanitize_cell, _dropdown_option_name, _format_epoch_ms
```

Reemplazar las líneas 16-21 (los dos tests de `sucursal_from_folder_name`):

```python
def test_sucursal_from_folder_name_with_empresa_prefix():
    assert sucursal_from_folder_name("PANEL APOLO IMPORT SA - CDE", "APOLO IMPORT SA") == "CDE"


def test_sucursal_from_folder_name_without_empresa_prefix():
    assert sucursal_from_folder_name("PANEL BOX MINGA GUAZU", "NEOMARKET SA") == "BOX MINGA GUAZU"
```

por:

```python
def test_build_folder_lookup_without_sector_includes_empresa_prefix():
    all_tasks = [
        {"empresa": "APOLO IMPORT SA", "sucursal": "CDE", "sector": "", "cod": 1, "nombre": "Conciliacion"},
    ]
    lookup = build_folder_lookup(all_tasks)
    assert lookup == {"PANEL APOLO IMPORT SA - CDE": ("APOLO IMPORT SA", "CDE")}


def test_build_folder_lookup_with_sector_excludes_empresa_prefix():
    all_tasks = [
        {"empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE", "sector": "SALA VENTA", "cod": 55, "nombre": "Arqueo"},
        {"empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE", "sector": "SALA VENTA", "cod": 65, "nombre": "Fondo fijo"},
    ]
    lookup = build_folder_lookup(all_tasks)
    assert lookup == {"PANEL BOX SAN JOSE": ("NEOMARKET SA", "BOX SAN JOSE")}


def test_build_folder_lookup_covers_multiple_empresas_in_shared_space():
    all_tasks = [
        {"empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE", "sector": "SALA VENTA", "cod": 55, "nombre": "Arqueo"},
        {"empresa": "APOLO IMPORT SA", "sucursal": "CDE", "sector": "", "cod": 1, "nombre": "Conciliacion"},
    ]
    lookup = build_folder_lookup(all_tasks)
    assert lookup == {
        "PANEL BOX SAN JOSE": ("NEOMARKET SA", "BOX SAN JOSE"),
        "PANEL APOLO IMPORT SA - CDE": ("APOLO IMPORT SA", "CDE"),
    }


def test_build_folder_lookup_ignores_rows_without_sucursal():
    all_tasks = [
        {"empresa": "APOLO IMPORT SA", "sucursal": None, "sector": "", "cod": 82, "nombre": "S/necesidad"},
    ]
    assert build_folder_lookup(all_tasks) == {}
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: FAIL con `ImportError: cannot import name 'build_folder_lookup' from 'exportar_tareas'`

- [ ] **Step 3: Reemplazar `sucursal_from_folder_name` por `build_folder_lookup` en `exportar_tareas.py`**

En `exportar_tareas.py:24-30`, reemplazar:

```python
def sucursal_from_folder_name(folder_name: str, empresa: str) -> str:
    prefix_con_empresa = f"PANEL {empresa} - "
    if folder_name.startswith(prefix_con_empresa):
        return folder_name[len(prefix_con_empresa):]
    if folder_name.startswith("PANEL "):
        return folder_name[len("PANEL "):]
    return folder_name
```

por:

```python
def build_folder_lookup(all_tasks: list) -> dict:
    """Mapea nombre de folder esperado (via folder_name_for) -> (empresa, sucursal).

    Necesario porque, con un Space compartido entre empresas, el nombre del
    folder ya no alcanza por si solo para saber a que empresa pertenece
    (los folders de NEOMARKET no llevan prefijo de empresa)."""
    combos = {}
    for t in all_tasks:
        if not t.get("empresa") or not t.get("sucursal"):
            continue
        combos.setdefault((t["empresa"], t["sucursal"]), []).append(t)
    return {
        folder_name_for(empresa, sucursal, tareas): (empresa, sucursal)
        for (empresa, sucursal), tareas in combos.items()
    }
```

- [ ] **Step 4: Correr los tests de `build_folder_lookup` y verificar que siguen fallando (falta el import de `folder_name_for`)**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: FAIL con `NameError: name 'folder_name_for' is not defined`

- [ ] **Step 5: Importar `folder_name_for` y `CLICKUP_SPACE_NAME`, y reescribir `export()`**

En `exportar_tareas.py:101-112`, el bloque de imports actual es:

```python
import argparse
import os
import sys
from datetime import date

import pandas as pd
from dotenv import load_dotenv

from clickup_api import ClickUpClient
from excel_parser import parse_excel

load_dotenv()
```

Reemplazar por:

```python
import argparse
import os
import sys
from datetime import date

import pandas as pd
from dotenv import load_dotenv

from clickup_api import ClickUpClient
from excel_parser import parse_excel
from renovar_tareas import folder_name_for, CLICKUP_SPACE_NAME

load_dotenv()
```

En `exportar_tareas.py:132-156`, la función `export()` actual es:

```python
def export(excel_path: str, output_path: str = None) -> str:
    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]
    client = ClickUpClient(api_key)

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

Reemplazar por:

```python
def export(excel_path: str, output_path: str = None) -> str:
    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]
    client = ClickUpClient(api_key)

    all_tasks = parse_excel(excel_path)
    excel_lookup = {(t["empresa"], t["cod"]): t for t in all_tasks}
    folder_lookup = build_folder_lookup(all_tasks)

    print(f"\nExportando Space '{CLICKUP_SPACE_NAME}'...")
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    rows = []
    for folder in client.get_folders(space_id):
        attribution = folder_lookup.get(folder["name"])
        if attribution is None:
            print(f"  [WARN] Folder '{folder['name']}' no reconocido en el Excel — se omite del export.")
            continue
        empresa, sucursal = attribution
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

- [ ] **Step 6: Correr los tests de `build_folder_lookup` y verificar que pasan**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: PASS (todos)

- [ ] **Step 7: Escribir el test que falla para el comportamiento de `export()` con Space compartido**

Agregar al final de `tests/test_exportar_tareas.py`:

```python
def test_export_skips_unrecognized_folder_and_resolves_space_once(monkeypatch, tmp_path, capsys):
    from unittest.mock import patch, MagicMock
    import exportar_tareas

    excel_tasks = [{
        "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE", "sector": "SALA VENTA",
        "cod": 55, "nombre": "Arqueo", "tipo": "CAMPO", "area": "Finanzas",
        "frecuencia": "Semanal", "correos": [], "criterios": [],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }]

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [
        {"id": "f_ok", "name": "PANEL BOX SAN JOSE"},
        {"id": "f_unknown", "name": "PANEL DESCONOCIDO"},
    ]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "SALA VENTA"}]
    mock_client.get_all_tasks.return_value = []

    output_path = str(tmp_path / "out.csv")

    with patch("exportar_tareas.parse_excel", return_value=excel_tasks), \
         patch("exportar_tareas.ClickUpClient", return_value=mock_client):
        exportar_tareas.export("dummy.xlsx", output_path=output_path)

    mock_client.get_space_by_name.assert_called_once_with("team1", exportar_tareas.CLICKUP_SPACE_NAME)
    mock_client.get_lists.assert_called_once_with("f_ok")
    out = capsys.readouterr().out
    assert "PANEL DESCONOCIDO" in out
    assert "no reconocido" in out
```

- [ ] **Step 8: Correr el test y verificar que pasa (o diagnosticar si falla)**

Run: `python -m pytest tests/test_exportar_tareas.py::test_export_skips_unrecognized_folder_and_resolves_space_once -v`
Expected: PASS. Si falla, es porque el Step 5 no quedó bien aplicado (revisar que `export()` ya no tenga el loop `for empresa in empresas:` viejo).

- [ ] **Step 9: Correr la suite completa**

Run: `python -m pytest tests/ -v`
Expected: PASS (todos)

- [ ] **Step 10: Commit**

```bash
git add exportar_tareas.py tests/test_exportar_tareas.py
git commit -m "feat: exportar_tareas.py resuelve Space una sola vez y atribuye folders por empresa"
```

---

### Task 3: `limpiar_tareas.py` — filtrar folders por empresa antes de borrar (fix de seguridad)

**Files:**
- Modify: `limpiar_tareas.py` (agregar `--excel`, función `folders_for_empresa`, filtro en `main()`)
- Test: `tests/test_limpiar_tareas.py` (archivo nuevo)

**Interfaces:**
- Consumes: `renovar_tareas.folder_name_for`, `renovar_tareas.CLICKUP_SPACE_NAME`, `excel_parser.parse_excel` (ya usado en el resto del proyecto).
- Produces: `limpiar_tareas.folders_for_empresa(excel_path: str, empresa: str) -> set[str]`.

- [ ] **Step 1: Escribir los tests que fallan**

Crear `tests/test_limpiar_tareas.py`:

```python
from unittest.mock import patch, MagicMock

import limpiar_tareas


def _excel_dos_empresas():
    return [
        {"empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE", "sector": "SALA VENTA", "cod": 55, "nombre": "Arqueo"},
        {"empresa": "APOLO IMPORT SA", "sucursal": "CDE", "sector": "", "cod": 1, "nombre": "Conciliacion"},
    ]


def test_folders_for_empresa_without_sector_uses_empresa_prefix():
    with patch("limpiar_tareas.parse_excel", return_value=_excel_dos_empresas()):
        names = limpiar_tareas.folders_for_empresa("dummy.xlsx", "APOLO IMPORT SA")
    assert names == {"PANEL APOLO IMPORT SA - CDE"}


def test_folders_for_empresa_with_sector_excludes_other_empresa():
    with patch("limpiar_tareas.parse_excel", return_value=_excel_dos_empresas()):
        names = limpiar_tareas.folders_for_empresa("dummy.xlsx", "NEOMARKET SA")
    assert names == {"PANEL BOX SAN JOSE"}
    assert "PANEL APOLO IMPORT SA - CDE" not in names


def test_main_sin_sucursal_no_borra_folders_de_otra_empresa(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "NEOMARKET SA", "--excel", "dummy.xlsx",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [
                {"id": "f_neo", "name": "PANEL BOX SAN JOSE"},
                {"id": "f_apolo", "name": "PANEL APOLO IMPORT SA - CDE"},
            ]}
        return {"lists": [{"id": "l1", "name": "SALA VENTA"}]}

    mock_client._get.side_effect = fake_get

    with patch("limpiar_tareas.parse_excel", return_value=_excel_dos_empresas()), \
         patch("limpiar_tareas.ClickUpClient", return_value=mock_client):
        limpiar_tareas.main()

    mock_client.delete_list.assert_called_once_with("l1")
    out = capsys.readouterr().out
    assert "PANEL APOLO IMPORT SA - CDE" not in out
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_limpiar_tareas.py -v`
Expected: FAIL con `AttributeError: module 'limpiar_tareas' has no attribute 'folders_for_empresa'` (y el tercer test falla además por `SystemExit` al faltar `--excel` en el parser actual).

- [ ] **Step 3: Reescribir `limpiar_tareas.py`**

Reemplazar el contenido completo del archivo por:

```python
# -*- coding: utf-8 -*-
"""
Elimina todas las listas (y sus tareas en cascada) de los folders de una
empresa, dentro del Space compartido `CI CONTROL INTERNO`.
Matchea folders nombrados `PANEL {SUCURSAL}` (empresas con SECTOR en el
Excel) o `PANEL {EMPRESA} - {SUCURSAL}` (sin SECTOR, ej. APOLO IMPORT SA),
filtrados primero por los folders que le pertenecen a `--empresa` (el Space
es compartido por varias empresas, así que este filtro es obligatorio antes
de aplicar `--sucursal` para no borrar folders de otra empresa).

Uso:
  python limpiar_tareas.py --empresa "APOLO IMPORT SA" --excel ci_clickup.xlsx
  python limpiar_tareas.py --empresa "APOLO IMPORT SA" --excel ci_clickup.xlsx --sucursal CDE
"""

import argparse
import os
from dotenv import load_dotenv
from clickup_api import ClickUpClient
from excel_parser import parse_excel
from renovar_tareas import folder_name_for, CLICKUP_SPACE_NAME

load_dotenv()


def folders_for_empresa(excel_path: str, empresa: str) -> set:
    """Nombres de folder que pertenecen a esta empresa, segun el Excel."""
    tasks = parse_excel(excel_path)
    empresa_tasks = [t for t in tasks if t["empresa"] == empresa]
    sucursales = sorted(set(t["sucursal"] for t in empresa_tasks if t.get("sucursal")))
    names = set()
    for sucursal in sucursales:
        suc_tasks = [t for t in empresa_tasks if t["sucursal"] == sucursal]
        names.add(folder_name_for(empresa, sucursal, suc_tasks))
    return names


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--empresa",  required=True)
    parser.add_argument("--excel",    required=True)
    parser.add_argument("--sucursal", default=None)
    args = parser.parse_args()

    api_key  = os.environ["CLICKUP_API_KEY"]
    team_id  = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
    folders  = client._get(f"/space/{space_id}/folder")["folders"]

    empresa_folder_names = folders_for_empresa(args.excel, args.empresa)

    def _matches_sucursal(folder_name: str, sucursal: str) -> bool:
        return folder_name == f"PANEL {sucursal}" or folder_name.endswith(f"- {sucursal}")

    target_folders = [
        f for f in folders
        if f["name"] in empresa_folder_names
        and (args.sucursal is None or _matches_sucursal(f["name"], args.sucursal))
    ]

    if not target_folders:
        print("No se encontraron folders con ese criterio.")
        return

    for folder in target_folders:
        print(f"\nFolder: {folder['name']}")
        lists = client._get(f"/folder/{folder['id']}/list").get("lists", [])
        for lst in lists:
            print(f"  Eliminando lista '{lst['name']}' ({lst['id']}) ...", end=" ")
            client.delete_list(lst["id"])
            print("OK")

    print("\nLimpieza completa. Corré renovar_tareas.py para recrear las tareas.")


if __name__ == "__main__":
    main()
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_limpiar_tareas.py -v`
Expected: PASS (los 3 tests)

- [ ] **Step 5: Correr la suite completa**

Run: `python -m pytest tests/ -v`
Expected: PASS (todos)

- [ ] **Step 6: Commit**

```bash
git add limpiar_tareas.py tests/test_limpiar_tareas.py
git commit -m "fix: limpiar_tareas.py filtra folders por empresa antes de borrar (Space compartido)"
```

---

### Task 4: Documentar el Space compartido en `CLAUDE.md`

**Files:**
- Modify: `CLAUDE.md`

**Interfaces:** N/A (solo documentación).

- [ ] **Step 1: Actualizar la sección "Estado actual en ClickUp"**

Reemplazar el bloque completo (desde `## Estado actual en ClickUp` hasta la línea `Statuses: **PENDIENTE** (open) → **EN EJECUCIÓN** (custom) → **EJECUTADO** (closed)`) por:

```markdown
## Estado actual en ClickUp

**Space único `CI CONTROL INTERNO`:** todas las empresas del Excel comparten este Space (resuelto por nombre fijo vía la constante `CLICKUP_SPACE_NAME` en `renovar_tareas.py`, no por el nombre de la empresa). El flag `--empresa` de los scripts sigue filtrando filas del Excel, pero ya no determina el Space.

- `APOLO IMPORT SA`: folders por sucursal `PANEL APOLO IMPORT SA - CDE`, `PANEL APOLO IMPORT SA - MATRIZ`, `PANEL APOLO IMPORT SA - VILLA ELISA`, listas `Tarea {cod}: {nombre}`.
- `NEOMARKET SA`: folders por sucursal `PANEL BOX MINGA GUAZU`, `PANEL BOX SAN JOSE` (sin prefijo de empresa — decisión deliberada; ver riesgo abajo), listas por SECTOR (`SALA VENTA`, `DEPOSITO`) — varias tareas comparten una misma lista (ver "Estructura por sector" abajo).
  - ⚠️ Riesgo aceptado: si en el futuro se agrega una tercera empresa con una sucursal de nombre igual a una de NEOMARKET, habría colisión de nombre de folder dentro del mismo Space.
  - ⚠️ `gtecontrolinterno@apolo.com.py` no tiene acceso al Space `CI CONTROL INTERNO` — falla al intentar agregarlo como watcher (400 "must have access to all lists"). Esto afecta a **todas** las tareas nuevas de **ambas** empresas (antes solo afectaba a NEOMARKET, cuando cada empresa tenía su propio Space), que quedan con `controlinternoauditorcampo9@apolo.com.py` como único watcher hasta que se le dé acceso al Space nuevo.

**Spaces legacy (sin uso, sin datos migrados):** `APOLO IMPORT SA` (Space `90176219637`), `NEOMARKET SA` (Space `90176217379`) y `CONTROL INTERNO` (Space `90176162847`, ya documentado como vacío desde antes de este cambio). Ninguno de los tres recibe tareas nuevas; su historial no se migró a `CI CONTROL INTERNO`.

Por defecto cada lista = una definición de tarea; cada tarea en la lista = un período. Excepción: si el Excel trae columna `SECTOR` para una fila (hoy solo NEOMARKET SA), la lista pasa a ser el sector y agrupa varias definiciones de tarea — ver "Estructura por sector" más abajo.
Statuses: **PENDIENTE** (open) → **EN EJECUCIÓN** (custom) → **EJECUTADO** (closed)
```

- [ ] **Step 2: Actualizar el quirk de `get_space_by_name` en "Quirks conocidos de la API ClickUp v2"**

Reemplazar:

```markdown
- `GET /team/{team_id}/space`: se usa para resolver el Space por nombre de empresa — el nombre del Space debe coincidir exactamente con la columna EMPRESA del Excel; si no existe, el script falla con ValueError en vez de crearlo.
```

por:

```markdown
- `GET /team/{team_id}/space`: se usa para resolver el Space por nombre fijo (`CLICKUP_SPACE_NAME` en `renovar_tareas.py`, hoy `CI CONTROL INTERNO`), no por el nombre de la empresa — el nombre debe coincidir exactamente con el Space en ClickUp; si no existe, el script falla con ValueError en vez de crearlo.
```

- [ ] **Step 3: Actualizar la sección "Agregar una nueva empresa"**

En el paso 4 de esa sección, después de la línea `Se crea automáticamente folders \`PANEL {EMPRESA} - {SUCURSAL}\` con listas \`Tarea {cod}: {nombre}\` por cada tarea.`, agregar:

```markdown
   El Space (`CI CONTROL INTERNO`) ya existe y es compartido por todas las empresas — no hace falta crear uno nuevo.
```

- [ ] **Step 4: Actualizar los ejemplos de uso de `limpiar_tareas.py` en la sección "Cómo ejecutar"**

`limpiar_tareas.py` ahora requiere `--excel` (agregado en Task 3). Reemplazar:

```markdown
# Eliminar todas las tareas y listas de una empresa (útil para resetear)
python limpiar_tareas.py --empresa "APOLO IMPORT SA"
python limpiar_tareas.py --empresa "APOLO IMPORT SA" --sucursal CDE
```

por:

```markdown
# Eliminar todas las tareas y listas de una empresa (útil para resetear)
python limpiar_tareas.py --empresa "APOLO IMPORT SA" --excel ci_clickup.xlsx
python limpiar_tareas.py --empresa "APOLO IMPORT SA" --excel ci_clickup.xlsx --sucursal CDE
```

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar Space unico CI CONTROL INTERNO"
```

## Self-Review

**Spec coverage:**
- Constante compartida `CLICKUP_SPACE_NAME` → Task 1, Step 5. ✓
- `create_tasks.py` y `renovar_tareas.py main()` usando la constante → Task 1, Steps 6-7. ✓
- `exportar_tareas.py` resolviendo Space una vez + atribución por folder → Task 2. ✓
- Fix de seguridad en `limpiar_tareas.py` (filtro por empresa antes de `--sucursal`) → Task 3. ✓
- Documentación en `CLAUDE.md` (estado nuevo, spaces legacy, limitación de watcher ampliada, quirk de `get_space_by_name`) → Task 4. ✓
- Riesgo aceptado de nombres de folder de NEOMARKET sin prefijo → documentado en Task 4, Step 1. ✓
- Sin migración de datos viejos → reflejado en Global Constraints y en Task 4 (Spaces legacy). ✓

**Placeholder scan:** sin TBD/TODO, todo código completo en cada step.

**Type consistency:** `folder_name_for(empresa: str, sucursal: str, tareas: list[dict]) -> str` se usa con la misma firma en `create_tasks.py`, `renovar_tareas.py`, y ahora en `exportar_tareas.build_folder_lookup` y `limpiar_tareas.folders_for_empresa` (Tasks 2 y 3) — consistente en los 4 archivos. `CLICKUP_SPACE_NAME` se importa con el mismo nombre en los 3 módulos que la consumen.
