# Export de tareas ClickUp a CSV — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Crear `exportar_tareas.py`, un script que recorre todas las empresas del Excel en ClickUp (Space → Folder → Lista → Tarea) y genera un único CSV con una fila por tarea/período, incluyendo columnas dinámicas `Criterio N`/`Evidencia N` parseadas desde el checklist "CRITERIOS" de cada tarea.

**Architecture:** `clickup_api.py` se extiende con 3 métodos de lectura (`get_folders`, `get_lists`, `get_task_detail`) y reintento con backoff en `_get` para 429. `exportar_tareas.py` (nuevo) separa una capa pura y testeable (parseo de nombres/checklist, construcción de la fila a partir de un dict de tarea ya obtenido) de la capa de orquestación de red (recorrer Spaces/Folders/Listas/Tareas y escribir el CSV con pandas).

**Tech Stack:** Python 3, `requests` (clickup_api.py), `pandas` + `openpyxl` (lectura/escritura de datos tabulares, ya usado en `excel_parser.py`), pytest.

## Global Constraints

- Spec de referencia: `docs/superpowers/specs/2026-07-01-exportar-tareas-csv-design.md`.
- Alcance: todas las empresas presentes en `ci_clickup.xlsx` en un único CSV (columna `Empresa`), no un archivo por empresa ni un `.xlsx`.
- Solo se lee el formato checklist "CRITERIOS" — no hay soporte para los campos viejos `CRITERIOS T{cod}`/`EVIDENCIA {criterio}`. Una tarea sin checklist "CRITERIOS" simplemente no aporta columnas `Criterio N`/`Evidencia N`.
- Todas las fechas se formatean en UTC (`datetime.fromtimestamp(ms/1000, tz=timezone.utc)`), igual que el resto del proyecto (`renovar_tareas.py` usa `timezone.utc` explícitamente) — nunca hora local, para que el resultado no dependa de la zona horaria de la máquina que corre el script.
- `_get` en `clickup_api.py` reintenta hasta 3 intentos totales en un 429 (espera 1s tras el primer fallo, 2s tras el segundo); si el tercer intento también falla, propaga la excepción normalmente.
- Sin tests de integración contra ClickUp real (convención existente del proyecto) — las funciones de red se verifican con mocks de `requests.Session.request`, igual que el resto de `tests/test_clickup_api.py`.
- Baseline de tests al arrancar este plan: `37 passed, 1 failed` (la falla, `test_create_list_view_returns_existing_id_without_recreating` en `tests/test_clickup_api.py`, es pre-existente y no relacionada — no la toques).
- El shell del entorno es Windows (PowerShell/Git Bash) — usar `python`, no `python3`.

---

## Task 1: Extender `clickup_api.py` — `get_folders`, `get_lists`, `get_task_detail` y reintento en 429

**Files:**
- Modify: `clickup_api.py` (agregar `import time`; reescribir `_get`; agregar `get_folders`, `get_lists`, `get_task_detail`; refactorizar `get_or_create_folder` y `create_list` para reusar los dos primeros)
- Test: `tests/test_clickup_api.py`

**Interfaces:**
- Consumes: nada nuevo — usa `self.session`, `self.BASE`, ya existentes.
- Produces: `get_folders(space_id: str) -> list[dict]`, `get_lists(folder_id: str) -> list[dict]`, `get_task_detail(task_id: str) -> dict` — usados por `exportar_tareas.py` en el Task 4.

- [ ] **Step 1: Escribir los tests de reintento en 429 (fallan primero)**

Agregar al inicio de `tests/test_clickup_api.py`, después de `import pytest` (línea 1), un import de `requests`:

```python
import requests
```

Y al final del archivo:

```python
def test_get_retries_on_429_then_succeeds(client, monkeypatch):
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    too_many = MagicMock()
    too_many.status_code = 429
    too_many.raise_for_status.side_effect = requests.exceptions.HTTPError("429")
    success = mock_response({"folders": []})
    with patch('requests.Session.request', side_effect=[too_many, success]) as mock_req:
        result = client.get_folders("space_1")
    assert result == []
    assert len(mock_req.call_args_list) == 2


def test_get_raises_after_exhausting_retries_on_429(client, monkeypatch):
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    always_429 = MagicMock()
    always_429.status_code = 429
    always_429.raise_for_status.side_effect = requests.exceptions.HTTPError("429")
    with patch('requests.Session.request', return_value=always_429) as mock_req:
        with pytest.raises(requests.exceptions.HTTPError):
            client.get_folders("space_1")
    assert len(mock_req.call_args_list) == 3


def test_get_folders_returns_list(client):
    data = {"folders": [{"id": "f1", "name": "PANEL BOX MINGA GUAZU"}]}
    with patch('requests.Session.request', return_value=mock_response(data)):
        folders = client.get_folders("space_1")
    assert folders == [{"id": "f1", "name": "PANEL BOX MINGA GUAZU"}]


def test_get_lists_returns_list(client):
    data = {"lists": [{"id": "l1", "name": "SALA VENTA"}]}
    with patch('requests.Session.request', return_value=mock_response(data)):
        lists = client.get_lists("folder_1")
    assert lists == [{"id": "l1", "name": "SALA VENTA"}]


def test_get_task_detail_returns_raw_task(client):
    data = {"id": "task_1", "name": "Tarea 55: X - Semana 26 2026", "custom_fields": []}
    with patch('requests.Session.request', return_value=mock_response(data)):
        task = client.get_task_detail("task_1")
    assert task == data
```

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `python -m pytest tests/test_clickup_api.py -v -k "retries_on_429 or exhausting_retries or get_folders_returns or get_lists_returns or get_task_detail"`
Expected: 5 `FAIL` — los primeros dos por `AttributeError: 'ClickUpClient' object has no attribute 'get_folders'` (aún no reintenta ni existe el método), los otros tres por `AttributeError: ... has no attribute 'get_folders'/'get_lists'/'get_task_detail'`.

- [ ] **Step 3: Implementar — reescribir `_get` con reintento**

En `clickup_api.py`, agregar `import time` como primera línea del archivo (antes de `import requests`):

```python
import time
import requests
```

Reemplazar el método `_get` actual (líneas 19-22):

```python
    def _get(self, path: str) -> dict:
        r = self.session.request("GET", f"{self.BASE}{path}")
        r.raise_for_status()
        return r.json()
```

por:

```python
    def _get(self, path: str) -> dict:
        for attempt in range(3):
            r = self.session.request("GET", f"{self.BASE}{path}")
            if r.status_code == 429 and attempt < 2:
                time.sleep(2 ** attempt)
                continue
            r.raise_for_status()
            return r.json()
```

- [ ] **Step 4: Implementar — `get_folders`, `get_lists`, `get_task_detail`, y refactorizar los llamadores existentes**

Reemplazar `get_or_create_folder` y `create_list` (líneas 51-66 del archivo original):

```python
    def get_or_create_folder(self, space_id: str, name: str) -> str:
        folders = self._get(f"/space/{space_id}/folder")["folders"]
        for f in folders:
            if f["name"] == name:
                return f["id"]
        return self._post(f"/space/{space_id}/folder", {"name": name})["id"]

    def create_list(self, folder_id: str, name: str) -> str:
        lists = self._get(f"/folder/{folder_id}/list").get("lists", [])
        for l in lists:
            if l["name"] == name:
                return l["id"]
        list_id = self._post(f"/folder/{folder_id}/list", {"name": name})["id"]
        # POST ignores statuses — must apply via PUT with override_statuses
        self.update_list_statuses(list_id)
        return list_id
```

por:

```python
    def get_folders(self, space_id: str) -> list:
        return self._get(f"/space/{space_id}/folder")["folders"]

    def get_lists(self, folder_id: str) -> list:
        return self._get(f"/folder/{folder_id}/list").get("lists", [])

    def get_or_create_folder(self, space_id: str, name: str) -> str:
        folders = self.get_folders(space_id)
        for f in folders:
            if f["name"] == name:
                return f["id"]
        return self._post(f"/space/{space_id}/folder", {"name": name})["id"]

    def create_list(self, folder_id: str, name: str) -> str:
        lists = self.get_lists(folder_id)
        for l in lists:
            if l["name"] == name:
                return l["id"]
        list_id = self._post(f"/folder/{folder_id}/list", {"name": name})["id"]
        # POST ignores statuses — must apply via PUT with override_statuses
        self.update_list_statuses(list_id)
        return list_id
```

Agregar `get_task_detail` inmediatamente después de `get_all_tasks` (después de la línea que hoy termina en `return tasks` dentro de `get_all_tasks`, antes de `update_list_statuses`):

```python
    def get_task_detail(self, task_id: str) -> dict:
        return self._get(f"/task/{task_id}")
```

- [ ] **Step 5: Correr los tests para confirmar que pasan**

Run: `python -m pytest tests/test_clickup_api.py -v`
Expected: `42 passed, 1 failed` (37 del baseline + 5 nuevos; la única falla sigue siendo `test_create_list_view_returns_existing_id_without_recreating`, pre-existente)

- [ ] **Step 6: Commit**

```bash
git add clickup_api.py tests/test_clickup_api.py
git commit -m "feat: agregar get_folders/get_lists/get_task_detail y reintento en 429"
```

---

## Task 2: Helpers puros de parseo en `exportar_tareas.py`

**Files:**
- Create: `exportar_tareas.py`
- Test: `tests/test_exportar_tareas.py`

**Interfaces:**
- Consumes: nada.
- Produces: `parse_checklist_item(item_name: str) -> tuple[str, str | None]`, `sucursal_from_folder_name(folder_name: str, empresa: str) -> str`, `parse_task_name(name: str) -> tuple[str, str, str]` — usados por `task_to_row` en el Task 3 y por la orquestación en el Task 4.

- [ ] **Step 1: Escribir los tests que fallan**

Crear `tests/test_exportar_tareas.py`:

```python
from exportar_tareas import parse_checklist_item, sucursal_from_folder_name, parse_task_name


def test_parse_checklist_item_with_evidencia_suffix():
    assert parse_checklist_item("Sobrante — Evidencia: 3") == ("Sobrante", "3")


def test_parse_checklist_item_sin_anomalias_no_suffix():
    assert parse_checklist_item("Sin anomalías") == ("Sin anomalías", None)


def test_parse_checklist_item_unmatched_text_returns_none_evidencia():
    assert parse_checklist_item("texto editado manualmente") == ("texto editado manualmente", None)


def test_sucursal_from_folder_name_with_empresa_prefix():
    assert sucursal_from_folder_name("PANEL APOLO IMPORT SA - CDE", "APOLO IMPORT SA") == "CDE"


def test_sucursal_from_folder_name_without_empresa_prefix():
    assert sucursal_from_folder_name("PANEL BOX MINGA GUAZU", "NEOMARKET SA") == "BOX MINGA GUAZU"


def test_parse_task_name_simple():
    result = parse_task_name("Tarea 55: Arqueo en riñoneras - Semana 26 2026")
    assert result == ("55", "Arqueo en riñoneras", "Semana 26 2026")


def test_parse_task_name_with_internal_hyphen_in_nombre():
    result = parse_task_name("Tarea 2: Conciliación Banco-Efectivo - Enero 2026")
    assert result == ("2", "Conciliación Banco-Efectivo", "Enero 2026")
```

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: 7 `FAIL` con `ModuleNotFoundError: No module named 'exportar_tareas'`

- [ ] **Step 3: Implementar los helpers**

Crear `exportar_tareas.py`:

```python
# -*- coding: utf-8 -*-
"""
Exporta a CSV todas las tareas de Control Interno cargadas en ClickUp,
para todas las empresas del Excel, con una fila por tarea/periodo.

Uso:
  python exportar_tareas.py --excel ci_clickup.xlsx
  python exportar_tareas.py --excel ci_clickup.xlsx --output reporte_ci_2026-07-01.csv
"""

import re


def parse_checklist_item(item_name: str) -> tuple:
    m = re.match(r"^(.*) — Evidencia: (\d+)$", item_name)
    if m:
        return m.group(1), m.group(2)
    return item_name, None


def sucursal_from_folder_name(folder_name: str, empresa: str) -> str:
    prefix_con_empresa = f"PANEL {empresa} - "
    if folder_name.startswith(prefix_con_empresa):
        return folder_name[len(prefix_con_empresa):]
    if folder_name.startswith("PANEL "):
        return folder_name[len("PANEL "):]
    return folder_name


def parse_task_name(name: str) -> tuple:
    prefix, periodo = name.rsplit(" - ", 1)
    cod_str, nombre = prefix.removeprefix("Tarea ").split(": ", 1)
    return cod_str, nombre, periodo
```

- [ ] **Step 4: Correr los tests para confirmar que pasan**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: `7 passed`

- [ ] **Step 5: Commit**

```bash
git add exportar_tareas.py tests/test_exportar_tareas.py
git commit -m "feat: agregar helpers de parseo para exportar_tareas.py"
```

---

## Task 3: `task_to_row` — construir una fila a partir de una tarea ya obtenida

**Files:**
- Modify: `exportar_tareas.py`
- Test: `tests/test_exportar_tareas.py`

**Interfaces:**
- Consumes: `parse_checklist_item`, `parse_task_name` (Task 2).
- Produces: `task_to_row(task: dict, empresa: str, sucursal: str, list_name: str) -> dict` — usado por la orquestación del Task 4. El dict devuelto tiene siempre las claves fijas (`"Empresa"`, `"Sucursal"`, `"Sector/Lista"`, `"Cod. Tarea"`, `"Nombre"`, `"Periodo"`, `"Tipo de Tarea"`, `"Área de Control"`, `"Frecuencia"`, `"Resultado"`, `"Comentarios"`, `"Responsable(s)"`, `"Status"`, `"Fecha Inicio"`, `"Fecha Vencimiento"`, `"Fecha Actualización/Cierre"`) y, solo si la tarea tiene un checklist llamado `"CRITERIOS"`, claves `"Criterio 1"`/`"Evidencia 1"` .. `"Criterio K"`/`"Evidencia K"` (K = cantidad de items de esa tarea).

- [ ] **Step 1: Escribir los tests que fallan**

Agregar a `tests/test_exportar_tareas.py`, actualizando el import de la línea 1:

```python
from exportar_tareas import parse_checklist_item, sucursal_from_folder_name, parse_task_name, task_to_row
```

Y al final del archivo:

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
            {"id": "f1", "name": "AREA DE CONTROL", "type": "short_text", "value": "Finanzas"},
            {"id": "f2", "name": "COD. TAREA", "type": "number", "value": "55"},
            {"id": "f3", "name": "COMENTARIOS", "type": "text"},
            {"id": "f4", "name": "FRECUENCIA", "type": "short_text", "value": "Semanal"},
            {"id": "f5", "name": "RESULTADO", "type": "drop_down"},
            {"id": "f6", "name": "TIPO DE TAREA", "type": "short_text", "value": "CAMPO"},
        ],
        "checklists": [
            {
                "id": "chk1", "name": "CRITERIOS",
                "items": [
                    {"id": "i1", "name": "Faltante — Evidencia: 0"},
                    {"id": "i2", "name": "Incumplimiento de procedimientos — Evidencia: 0"},
                    {"id": "i3", "name": "Sobrante — Evidencia: 0"},
                    {"id": "i4", "name": "Sin anomalías"},
                ],
            }
        ],
    }


def test_task_to_row_extracts_fields_and_expands_checklist():
    row = task_to_row(_tarea_55_fixture(), empresa="NEOMARKET SA", sucursal="BOX SAN JOSE", list_name="SALA VENTA")

    assert row["Empresa"] == "NEOMARKET SA"
    assert row["Sucursal"] == "BOX SAN JOSE"
    assert row["Sector/Lista"] == "SALA VENTA"
    assert row["Cod. Tarea"] == "55"
    assert row["Nombre"] == "Arqueo en riñoneras de supervisores"
    assert row["Periodo"] == "Semana 26 2026"
    assert row["Tipo de Tarea"] == "CAMPO"
    assert row["Área de Control"] == "Finanzas"
    assert row["Frecuencia"] == "Semanal"
    assert row["Resultado"] == ""
    assert row["Comentarios"] == ""
    assert row["Responsable(s)"] == "controlinternoauditorcampo9@apolo.com.py"
    assert row["Status"] == "pendiente"
    assert row["Fecha Inicio"] == "2026-06-22 00:00"
    assert row["Fecha Vencimiento"] == "2026-06-28 23:59"
    assert row["Fecha Actualización/Cierre"] == "2026-07-01 12:49"
    assert row["Criterio 1"] == "Faltante"
    assert row["Evidencia 1"] == "0"
    assert row["Criterio 2"] == "Incumplimiento de procedimientos"
    assert row["Evidencia 2"] == "0"
    assert row["Criterio 3"] == "Sobrante"
    assert row["Evidencia 3"] == "0"
    assert row["Criterio 4"] == "Sin anomalías"
    assert row["Evidencia 4"] == ""


def test_task_to_row_without_checklist_leaves_criterio_columns_absent():
    task = _tarea_55_fixture()
    task["checklists"] = []
    row = task_to_row(task, empresa="APOLO IMPORT SA", sucursal="CDE", list_name="Tarea 55: Arqueo en riñoneras de supervisores")
    assert "Criterio 1" not in row
    assert "Evidencia 1" not in row


def test_task_to_row_without_assignees_gives_empty_responsable():
    task = _tarea_55_fixture()
    task["assignees"] = []
    row = task_to_row(task, empresa="NEOMARKET SA", sucursal="BOX SAN JOSE", list_name="SALA VENTA")
    assert row["Responsable(s)"] == ""
```

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `python -m pytest tests/test_exportar_tareas.py -v -k task_to_row`
Expected: 3 `FAIL` con `ImportError: cannot import name 'task_to_row'`

- [ ] **Step 3: Implementar `task_to_row`**

Agregar a `exportar_tareas.py`, después de `parse_task_name` y antes de cualquier código de orquestación:

```python
from datetime import datetime, timezone


def _format_epoch_ms(ms_str) -> str:
    if not ms_str:
        return ""
    return datetime.fromtimestamp(int(ms_str) / 1000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M")


def _custom_field_value(task: dict, field_name: str) -> str:
    for f in task.get("custom_fields", []):
        if f["name"] == field_name:
            return f.get("value") or ""
    return ""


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
        "Responsable(s)": ", ".join(emails),
        "Status": task.get("status", {}).get("status", ""),
        "Fecha Inicio": _format_epoch_ms(task.get("start_date")),
        "Fecha Vencimiento": _format_epoch_ms(task.get("due_date")),
        "Fecha Actualización/Cierre": fecha_actualizacion_cierre,
    }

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

- [ ] **Step 4: Correr los tests para confirmar que pasan**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: `10 passed` (7 del Task 2 + 3 nuevos)

- [ ] **Step 5: Commit**

```bash
git add exportar_tareas.py tests/test_exportar_tareas.py
git commit -m "feat: agregar task_to_row para construir filas del export"
```

---

## Task 4: Orquestación de red y CLI en `exportar_tareas.py`

**Files:**
- Modify: `exportar_tareas.py`

**Interfaces:**
- Consumes: `client.get_space_by_name(team_id, empresa) -> str`, `client.get_folders(space_id) -> list[dict]`, `client.get_lists(folder_id) -> list[dict]`, `client.get_all_tasks(list_id) -> list[dict]`, `client.get_task_detail(task_id) -> dict` (todos de `clickup_api.py`, Task 1); `parse_excel(excel_path) -> list[dict]` (ya existe en `excel_parser.py`); `sucursal_from_folder_name`, `task_to_row` (Tasks 2-3).
- Produces: `export(excel_path: str, output_path: str = None) -> str` (devuelve la ruta del CSV escrito) y `main()` (entry point CLI) — no consumidos por ningún otro task de este plan.

No hay test automatizado para este paso: es orquestación de red (recorre Spaces/Folders/Listas/Tareas reales), sin mocks en este proyecto para ese tipo de flujo (mismo patrón que `run()` en `renovar_tareas.py`/`create_tasks.py`). La verificación es: que el módulo importe limpio, y la corrida real del Task 5.

- [ ] **Step 1: Agregar la orquestación y el CLI**

Agregar a `exportar_tareas.py`, al final del archivo (después de `task_to_row`):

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

FIXED_COLUMNS = [
    "Empresa", "Sucursal", "Sector/Lista", "Cod. Tarea", "Nombre", "Periodo",
    "Tipo de Tarea", "Área de Control", "Frecuencia", "Resultado", "Comentarios",
    "Responsable(s)", "Status", "Fecha Inicio", "Fecha Vencimiento", "Fecha Actualización/Cierre",
]


def export(excel_path: str, output_path: str = None) -> str:
    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]
    client = ClickUpClient(api_key)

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
                    except Exception as e:
                        print(f"    [WARN] {task_ref.get('name')}: {e}")
                        continue
                    rows.append(task_to_row(task, empresa, sucursal, lst["name"]))

    max_criterios = max(
        (sum(1 for k in row if k.startswith("Criterio ")) for row in rows),
        default=0,
    )
    criterio_columns = []
    for i in range(1, max_criterios + 1):
        criterio_columns += [f"Criterio {i}", f"Evidencia {i}"]

    df = pd.DataFrame(rows)
    for col in FIXED_COLUMNS + criterio_columns:
        if col not in df.columns:
            df[col] = ""
    df = df[FIXED_COLUMNS + criterio_columns]

    if output_path is None:
        output_path = f"reporte_ci_{date.today().isoformat()}.csv"
    df.to_csv(output_path, index=False, encoding="utf-8-sig")
    print(f"\nExport escrito en '{output_path}' ({len(df)} filas).")
    return output_path


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Exportar tareas de ClickUp a CSV")
    parser.add_argument("--excel", required=True)
    parser.add_argument("--output", default=None)
    args = parser.parse_args()
    export(args.excel, args.output)


if __name__ == "__main__":
    main()
```

- [ ] **Step 2: Correr toda la suite para confirmar que no hay regresión**

Run: `python -m pytest tests/ -v`
Expected: `52 passed, 1 failed` (42 tras el Task 1 + 10 tras los Tasks 2-3; la misma falla pre-existente de Global Constraints)

- [ ] **Step 3: Verificar que el módulo importa y el CLI responde**

Run: `python exportar_tareas.py --help`
Expected: imprime el uso (`usage: exportar_tareas.py [-h] --excel EXCEL [--output OUTPUT]`) sin traceback.

- [ ] **Step 4: Commit**

```bash
git add exportar_tareas.py
git commit -m "feat: agregar orquestacion y CLI para exportar_tareas.py"
```

---

## Task 5: Corrida real y verificación manual

**Files:** ninguno (solo ejecución contra ClickUp real, de solo lectura — sin riesgo de modificar datos)

**Interfaces:** ninguna nueva — usa `export()`/`main()` del Task 4.

- [ ] **Step 1: Correr el export real**

Run: `python exportar_tareas.py --excel ci_clickup.xlsx`
Expected: log por empresa/folder/lista con cantidad de tareas, sin `[ERROR]` (los `[WARN]` puntuales por 429 agotado son aceptables si aparecen, pero no deberían con el volumen actual); al final, `Export escrito en 'reporte_ci_{fecha-de-hoy}.csv' (N filas).`

- [ ] **Step 2: Verificar la estructura del CSV generado**

Run: `python -c "
import pandas as pd
df = pd.read_csv('reporte_ci_$(date +%Y-%m-%d).csv')
print(df.shape)
print(list(df.columns))
print(df['Empresa'].value_counts())
"`
Expected: columnas fijas presentes en el orden esperado, seguidas de pares `Criterio N`/`Evidencia N`; `Empresa` muestra tanto `APOLO IMPORT SA` como `NEOMARKET SA` con conteos de filas mayores a cero.

- [ ] **Step 3: Verificar una fila de NEOMARKET SA con checklist**

Run: `python -c "
import pandas as pd
df = pd.read_csv('reporte_ci_$(date +%Y-%m-%d).csv')
fila = df[(df['Empresa'] == 'NEOMARKET SA') & (df['Sector/Lista'] == 'SALA VENTA')].iloc[0]
print(fila[['Cod. Tarea', 'Nombre', 'Periodo', 'Criterio 1', 'Evidencia 1']])
"`
Expected: `Criterio 1` y `Evidencia 1` no vacíos para esa fila (confirma que el parseo del checklist real funciona, no solo con el fixture del Task 3).

- [ ] **Step 4: Reportar cualquier hallazgo**

Si `Criterio N`/`Evidencia N` salen vacíos para TODAS las filas de NEOMARKET SA, o si aparece algún `[ERROR]` no relacionado a 429, no continuar — hay un defecto que corregir en un task anterior antes de considerar el plan terminado.

---

## Self-Review

- **Cobertura del spec:** "Salida" (CSV único, columnas fijas + dinámicas) → Tasks 3-4. "Recorrido y fuente de datos" → Task 4. "Volumen y rate limiting" → Task 1 (reintento 429). Helpers puros (`parse_checklist_item`, `sucursal_from_folder_name`, `parse_task_name`) → Task 2. "Fuera de alcance" (formato viejo, xlsx, por-empresa, cron) → ningún task los implementa, consistente.
- **Placeholders:** ninguno — todos los steps tienen código completo, comandos exactos y salidas esperadas concretas (incluyendo las fechas UTC calculadas explícitamente, no aproximadas).
- **Consistencia de tipos/firmas:** `task_to_row(task: dict, empresa: str, sucursal: str, list_name: str) -> dict` se define igual en Task 3 y se llama igual en Task 4. `sucursal_from_folder_name(folder_name: str, empresa: str) -> str` definida en Task 2, usada sin cambios en Task 4. `client.get_folders`/`get_lists`/`get_task_detail` con las firmas exactas del Task 1 se usan sin cambios en Task 4.
