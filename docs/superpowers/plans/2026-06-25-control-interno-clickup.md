# Control Interno ClickUp — Plan de Implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Script Python reutilizable que lee un Excel y crea la estructura completa de control interno (carpeta, lista, campos personalizados, tareas privadas, checklists de criterios, recurrencia y ClickUp Docs) en ClickUp.

**Architecture:** 4 módulos con responsabilidades separadas: `excel_parser.py` (lectura de datos), `doc_builder.py` (generación de contenido de Docs), `clickup_api.py` (cliente REST), `create_tasks.py` (CLI + orquestador). El orquestador llama a los módulos en secuencia por cada fila del Excel.

**Tech Stack:** Python 3.8+, pandas, requests, python-dotenv, unittest (stdlib)

## Global Constraints

- ClickUp API v2: `https://api.clickup.com/api/v2`
- Space ID (CONTROL INTERNO): `90176162847`
- Workspace/Team ID: `90171024921`
- Admin email: `controlinternoauditorcampo9@apolo.com.py`
- Start date de recurrencia: `01/01/2026` → Unix ms: `1735689600000`
- Todas las tareas: `private=True`, admin como watcher
- Statuses de lista: `PENDIENTE → EN PROCESO → COMPLETADA`
- Empresa inicial: `APOLO IMPORT SA` → extrae secciones `GRUPO APOLO` del Excel
- Nombre de tarea: `Tarea {COD}: {CONTROLES ESPECÍFICOS}`

---

## Estructura de archivos

```
ci_clickup/
├── ci_clickup.xlsx                    ← existente
├── create_tasks.py                    ← CLI + orquestador
├── clickup_api.py                     ← cliente ClickUp REST API
├── excel_parser.py                    ← lectura y normalización del Excel
├── doc_builder.py                     ← generación de contenido de ClickUp Docs
├── .env.example                       ← plantilla de variables de entorno
├── requirements.txt                   ← dependencias
└── tests/
    ├── __init__.py
    ├── test_excel_parser.py
    ├── test_doc_builder.py
    └── test_clickup_api.py
```

---

### Task 1: Setup del proyecto

**Files:**
- Create: `requirements.txt`
- Create: `.env.example`
- Create: `tests/__init__.py`

**Interfaces:**
- Produces: entorno instalado con `pandas`, `requests`, `python-dotenv`

- [ ] **Step 1: Crear requirements.txt**

```
pandas>=2.0.0
requests>=2.31.0
python-dotenv>=1.0.0
openpyxl>=3.1.0
```

- [ ] **Step 2: Crear .env.example**

```
CLICKUP_API_KEY=pk_xxxxxxxxxxxxx
CLICKUP_SPACE_ID=90176162847
CLICKUP_TEAM_ID=90171024921
CLICKUP_ADMIN_EMAIL=controlinternoauditorcampo9@apolo.com.py
```

- [ ] **Step 3: Crear tests/__init__.py vacío**

```python
```

- [ ] **Step 4: Instalar dependencias**

```bash
pip install -r requirements.txt
```

Salida esperada: `Successfully installed pandas-... requests-... python-dotenv-... openpyxl-...`

- [ ] **Step 5: Commit**

```bash
git add requirements.txt .env.example tests/__init__.py
git commit -m "feat: project setup for ci_clickup script"
```

---

### Task 2: Excel parser

**Files:**
- Create: `excel_parser.py`
- Create: `tests/test_excel_parser.py`

**Interfaces:**
- Produces: `parse_excel(path: str) -> list[dict]`
- Cada dict tiene keys: `cod` (int), `nombre` (str), `tipo` (str), `area` (str), `frecuencia` (str), `empresa` (str), `correos` (list[str]), `criterios` (list[str]), `metodologia` (str), `premisas` (str), `evidencia_instruc` (str)

- [ ] **Step 1: Escribir los tests que fallan**

Crear `tests/test_excel_parser.py`:

```python
import pytest
from excel_parser import parse_excel, normalize_columns

def test_normalize_columns_removes_newlines():
    cols = ["COD.\n TAREA", "ÁREA DE CONTROL"]
    result = normalize_columns(cols)
    assert result == ["COD. TAREA", "ÁREA DE CONTROL"]

def test_parse_excel_returns_correct_count(tmp_path):
    import pandas as pd
    data = {
        "TIPO DE TAREA": ["ANÁLISIS"],
        "ÁREA DE CONTROL": ["Finanzas"],
        "CONTROLES ESPECÍFICOS": ["Conciliación Cuentas Banco"],
        "COD.\n TAREA": [2],
        "CRITERIO 0": ["Sin anomalías"],
        "CRITERIO 1": ["Diferencia de saldo"],
        "CRITERIO 2": [None],
        "CRITERIO 3": [None],
        "CRITERIO 4": [None],
        "CRITERIO 5": [None],
        "CRITERIO 6": [None],
        "FRECUENCIA": ["Mensual"],
        "EMPRESA": ["APOLO IMPORT SA"],
        "RESPONSABLE": ["CLARA AVEIRO"],
        "CORREO RESPONSABLE": ["campo8@apolo.com.py"],
        "METODOLOGÍA ACTUALIZADA 2026": ["GRUPO APOLO: pasos del control"],
        "PREMISAS": ["GRUPO APOLO: premisa 1"],
        "EVIDENCIA": ["GRUPO APOLO: cargar monto"],
    }
    xl_path = tmp_path / "test.xlsx"
    pd.DataFrame(data).to_excel(xl_path, index=False)

    tasks = parse_excel(str(xl_path))
    assert len(tasks) == 1

def test_parse_excel_fields(tmp_path):
    import pandas as pd
    data = {
        "TIPO DE TAREA": ["CAMPO"],
        "ÁREA DE CONTROL": ["Operaciones"],
        "CONTROLES ESPECÍFICOS": ["Auditoría de Carga"],
        "COD.\n TAREA": [74],
        "CRITERIO 0": ["Sin anomalías"],
        "CRITERIO 1": ["Sobrante"],
        "CRITERIO 2": [None],
        "CRITERIO 3": [None],
        "CRITERIO 4": [None],
        "CRITERIO 5": [None],
        "CRITERIO 6": [None],
        "FRECUENCIA": ["Mensual"],
        "EMPRESA": ["APOLO IMPORT SA"],
        "RESPONSABLE": ["GABRIEL, CESAR"],
        "CORREO RESPONSABLE": ["campo1@apolo.com.py, campo2@apolo.com.py"],
        "METODOLOGÍA ACTUALIZADA 2026": ["GRUPO APOLO: metodologia"],
        "PREMISAS": ["GRUPO APOLO: premisas"],
        "EVIDENCIA": ["GRUPO APOLO: evidencia"],
    }
    xl_path = tmp_path / "test.xlsx"
    pd.DataFrame(data).to_excel(xl_path, index=False)

    tasks = parse_excel(str(xl_path))
    t = tasks[0]
    assert t["cod"] == 74
    assert t["nombre"] == "Auditoría de Carga"
    assert t["tipo"] == "CAMPO"
    assert t["area"] == "Operaciones"
    assert t["frecuencia"] == "Mensual"
    assert t["empresa"] == "APOLO IMPORT SA"
    assert t["correos"] == ["campo1@apolo.com.py", "campo2@apolo.com.py"]
    assert t["criterios"] == ["Sin anomalías", "Sobrante"]

def test_parse_excel_filters_empty_criterios(tmp_path):
    import pandas as pd
    data = {
        "TIPO DE TAREA": ["ANÁLISIS"],
        "ÁREA DE CONTROL": ["Finanzas"],
        "CONTROLES ESPECÍFICOS": ["Control X"],
        "COD.\n TAREA": [1],
        "CRITERIO 0": ["Sin anomalías"],
        "CRITERIO 1": [None],
        "CRITERIO 2": [None],
        "CRITERIO 3": [None],
        "CRITERIO 4": [None],
        "CRITERIO 5": [None],
        "CRITERIO 6": [None],
        "FRECUENCIA": ["Diario"],
        "EMPRESA": ["APOLO IMPORT SA"],
        "RESPONSABLE": ["JUAN"],
        "CORREO RESPONSABLE": ["juan@apolo.com.py"],
        "METODOLOGÍA ACTUALIZADA 2026": [""],
        "PREMISAS": [""],
        "EVIDENCIA": [""],
    }
    xl_path = tmp_path / "test.xlsx"
    pd.DataFrame(data).to_excel(xl_path, index=False)

    tasks = parse_excel(str(xl_path))
    assert tasks[0]["criterios"] == ["Sin anomalías"]
```

- [ ] **Step 2: Correr tests — verificar que fallan**

```bash
python -m pytest tests/test_excel_parser.py -v
```

Salida esperada: `ERROR — ModuleNotFoundError: No module named 'excel_parser'`

- [ ] **Step 3: Implementar excel_parser.py**

```python
import re
import pandas as pd

CRITERIO_COLS = [f"CRITERIO {i}" for i in range(7)]

def normalize_columns(columns: list) -> list:
    return [re.sub(r'\s+', ' ', str(c)).strip() for c in columns]

def parse_excel(path: str) -> list[dict]:
    df = pd.read_excel(path, header=0, engine='openpyxl')
    df.columns = normalize_columns(df.columns)

    tasks = []
    for _, row in df.iterrows():
        raw_correos = str(row.get('CORREO RESPONSABLE', '') or '')
        correos = [e.strip() for e in raw_correos.split(',') if e.strip()]

        criterios = []
        for col in CRITERIO_COLS:
            if col in df.columns:
                val = row.get(col)
                if pd.notna(val) and str(val).strip():
                    criterios.append(str(val).strip())

        def safe_str(key: str) -> str:
            val = row.get(key, '')
            return str(val).strip() if pd.notna(val) else ''

        tasks.append({
            'cod': int(row['COD. TAREA']) if pd.notna(row.get('COD. TAREA')) else 0,
            'nombre': safe_str('CONTROLES ESPECÍFICOS'),
            'tipo': safe_str('TIPO DE TAREA'),
            'area': safe_str('ÁREA DE CONTROL'),
            'frecuencia': safe_str('FRECUENCIA'),
            'empresa': safe_str('EMPRESA'),
            'correos': correos,
            'criterios': criterios,
            'metodologia': safe_str('METODOLOGÍA ACTUALIZADA 2026'),
            'premisas': safe_str('PREMISAS'),
            'evidencia_instruc': safe_str('EVIDENCIA'),
        })
    return tasks
```

- [ ] **Step 4: Correr tests — verificar que pasan**

```bash
python -m pytest tests/test_excel_parser.py -v
```

Salida esperada: `4 passed`

- [ ] **Step 5: Commit**

```bash
git add excel_parser.py tests/test_excel_parser.py
git commit -m "feat: excel parser with column normalization and criterios extraction"
```

---

### Task 3: Doc content builder

**Files:**
- Create: `doc_builder.py`
- Create: `tests/test_doc_builder.py`

**Interfaces:**
- Consumes: task dict (de `parse_excel`), empresa str
- Produces:
  - `extract_company_section(text: str, company_key: str) -> str`
  - `build_doc_content(task: dict, empresa: str) -> str`

- [ ] **Step 1: Escribir los tests que fallan**

Crear `tests/test_doc_builder.py`:

```python
import pytest
from doc_builder import extract_company_section, build_doc_content

def test_extract_grupo_apolo_only():
    text = "LOS JARDINES: contenido jardines\nGRUPO APOLO: contenido apolo"
    result = extract_company_section(text, "GRUPO APOLO")
    assert "contenido apolo" in result
    assert "contenido jardines" not in result

def test_extract_combined_section_matches_apolo():
    text = "LOS JARDINES - BOX: no aplica\nGRUPO APOLO - BOX: consiste en verificar el proceso"
    result = extract_company_section(text, "GRUPO APOLO")
    assert "consiste en verificar el proceso" in result
    assert "no aplica" not in result

def test_extract_all_companies_matches_apolo():
    text = "GRUPO APOLO - LOS JARDINES - BOX: aplica para todos"
    result = extract_company_section(text, "GRUPO APOLO")
    assert "aplica para todos" in result

def test_extract_no_sections_returns_full_text():
    text = "Texto sin secciones de empresa"
    result = extract_company_section(text, "GRUPO APOLO")
    assert result == "Texto sin secciones de empresa"

def test_extract_empty_text_returns_empty():
    assert extract_company_section("", "GRUPO APOLO") == ""
    assert extract_company_section(None, "GRUPO APOLO") == ""

def test_build_doc_content_includes_all_sections():
    task = {
        'cod': 2,
        'nombre': 'Conciliación Cuentas Banco',
        'metodologia': 'GRUPO APOLO: pasos del control',
        'premisas': 'GRUPO APOLO: premisa 1',
        'evidencia_instruc': 'GRUPO APOLO: cargar cantidad',
    }
    content = build_doc_content(task, "APOLO IMPORT SA")
    assert "Tarea 2" in content
    assert "Conciliación Cuentas Banco" in content
    assert "pasos del control" in content
    assert "premisa 1" in content
    assert "cargar cantidad" in content

def test_build_doc_content_handles_empty_fields():
    task = {
        'cod': 29,
        'nombre': 'Pagos de IPS',
        'metodologia': '',
        'premisas': '',
        'evidencia_instruc': '',
    }
    content = build_doc_content(task, "APOLO IMPORT SA")
    assert "Tarea 29" in content
    assert "Sin información registrada" in content
```

- [ ] **Step 2: Correr tests — verificar que fallan**

```bash
python -m pytest tests/test_doc_builder.py -v
```

Salida esperada: `ERROR — ModuleNotFoundError: No module named 'doc_builder'`

- [ ] **Step 3: Implementar doc_builder.py**

```python
import re

EMPRESA_TO_KEY = {
    "APOLO IMPORT SA": "GRUPO APOLO",
}

KNOWN_MARKERS = ["GRUPO APOLO", "LOS JARDINES", "BOX"]

def extract_company_section(text: str, company_key: str) -> str:
    if not text or not isinstance(text, str):
        return ""

    marker_pattern = '|'.join(re.escape(m) for m in KNOWN_MARKERS)
    header_re = re.compile(
        rf'(?:(?:{marker_pattern})(?:\s*-\s*(?:{marker_pattern}))*)\s*:',
        re.IGNORECASE
    )

    matches = list(header_re.finditer(text))
    if not matches:
        return text.strip()

    result = []
    for i, match in enumerate(matches):
        header = match.group(0).rstrip(':').strip().upper()
        start = match.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        content = text[start:end].strip()
        if company_key.upper() in header:
            result.append(content)

    return '\n\n'.join(result)

def build_doc_content(task: dict, empresa: str) -> str:
    company_key = EMPRESA_TO_KEY.get(empresa, empresa)

    metodologia = extract_company_section(task.get('metodologia', ''), company_key)
    premisas = extract_company_section(task.get('premisas', ''), company_key)
    evidencia = extract_company_section(task.get('evidencia_instruc', ''), company_key)

    placeholder = "_Sin información registrada_"

    lines = [
        f"# Tarea {task['cod']}: {task['nombre']}",
        "",
        "## Metodología",
        metodologia or placeholder,
        "",
        "## Premisas (definición de criterios)",
        premisas or placeholder,
        "",
        "## Evidencia requerida",
        evidencia or placeholder,
    ]
    return '\n'.join(lines)
```

- [ ] **Step 4: Correr tests — verificar que pasan**

```bash
python -m pytest tests/test_doc_builder.py -v
```

Salida esperada: `8 passed`

- [ ] **Step 5: Commit**

```bash
git add doc_builder.py tests/test_doc_builder.py
git commit -m "feat: doc builder with company section extraction"
```

---

### Task 4: ClickUp API client

**Files:**
- Create: `clickup_api.py`
- Create: `tests/test_clickup_api.py`

**Interfaces:**
- Consumes: `api_key: str` en constructor
- Produces: clase `ClickUpClient` con métodos:
  - `get_members(team_id: str) -> dict[str, int]` → `{email: user_id}`
  - `get_or_create_folder(space_id: str, name: str) -> str` → folder_id
  - `create_list(folder_id: str, name: str) -> str` → list_id
  - `create_custom_field(list_id: str, name: str, field_type: str) -> str` → field_id
  - `set_field_value(task_id: str, field_id: str, value) -> None`
  - `create_task(list_id: str, name: str, assignee_ids: list[int], start_ms: int, recur: dict, private: bool, custom_fields: list[dict]) -> str` → task_id
  - `add_watcher(task_id: str, user_id: int) -> None`
  - `create_checklist(task_id: str, name: str) -> str` → checklist_id
  - `add_checklist_item(task_id: str, checklist_id: str, item_name: str) -> None`
  - `create_doc(workspace_id: str, folder_id: str, name: str) -> str` → doc_id
  - `create_doc_page(doc_id: str, name: str, content: str) -> None`

- [ ] **Step 1: Escribir los tests que fallan**

Crear `tests/test_clickup_api.py`:

```python
import pytest
from unittest.mock import patch, MagicMock
from clickup_api import ClickUpClient

BASE = "https://api.clickup.com/api/v2"

@pytest.fixture
def client():
    return ClickUpClient("pk_test_key")

def mock_response(data: dict, status: int = 200) -> MagicMock:
    m = MagicMock()
    m.status_code = status
    m.json.return_value = data
    m.raise_for_status = MagicMock()
    return m

def test_get_members_returns_email_to_id_map(client):
    members_data = {
        "team": {
            "members": [
                {"user": {"id": 111, "email": "a@apolo.com.py"}},
                {"user": {"id": 222, "email": "b@apolo.com.py"}},
            ]
        }
    }
    with patch('requests.Session.request', return_value=mock_response(members_data)):
        result = client.get_members("90171024921")
    assert result == {"a@apolo.com.py": 111, "b@apolo.com.py": 222}

def test_get_or_create_folder_creates_when_not_exists(client):
    folders_data = {"folders": []}
    create_data = {"id": "folder_abc"}
    with patch('requests.Session.request', side_effect=[
        mock_response(folders_data),
        mock_response(create_data),
    ]):
        folder_id = client.get_or_create_folder("90176162847", "APOLO IMPORT SA")
    assert folder_id == "folder_abc"

def test_get_or_create_folder_reuses_existing(client):
    folders_data = {"folders": [{"id": "existing_folder", "name": "APOLO IMPORT SA"}]}
    with patch('requests.Session.request', return_value=mock_response(folders_data)):
        folder_id = client.get_or_create_folder("90176162847", "APOLO IMPORT SA")
    assert folder_id == "existing_folder"

def test_create_list_returns_list_id(client):
    list_data = {"id": "list_xyz"}
    with patch('requests.Session.request', return_value=mock_response(list_data)):
        list_id = client.create_list("folder_abc", "CONTROLES 2026")
    assert list_id == "list_xyz"

def test_create_task_returns_task_id(client):
    task_data = {"id": "task_123"}
    with patch('requests.Session.request', return_value=mock_response(task_data)):
        task_id = client.create_task(
            list_id="list_xyz",
            name="Tarea 2: Conciliación",
            assignee_ids=[111],
            start_ms=1735689600000,
            recur={"period": 1, "type": "month"},
            private=True,
            custom_fields=[],
        )
    assert task_id == "task_123"
```

- [ ] **Step 2: Correr tests — verificar que fallan**

```bash
python -m pytest tests/test_clickup_api.py -v
```

Salida esperada: `ERROR — ModuleNotFoundError: No module named 'clickup_api'`

- [ ] **Step 3: Implementar clickup_api.py**

```python
import requests

STATUSES = [
    {"status": "PENDIENTE", "type": "open", "color": "#d3d3d3"},
    {"status": "EN PROCESO", "type": "custom", "color": "#4169e1"},
    {"status": "COMPLETADA", "type": "closed", "color": "#008000"},
]

class ClickUpClient:
    BASE = "https://api.clickup.com/api/v2"

    def __init__(self, api_key: str):
        self.session = requests.Session()
        self.session.headers.update({
            "Authorization": api_key,
            "Content-Type": "application/json",
        })

    def _get(self, path: str) -> dict:
        r = self.session.request("GET", f"{self.BASE}{path}")
        r.raise_for_status()
        return r.json()

    def _post(self, path: str, json: dict) -> dict:
        r = self.session.request("POST", f"{self.BASE}{path}", json=json)
        r.raise_for_status()
        return r.json()

    def _put(self, path: str, json: dict) -> dict:
        r = self.session.request("PUT", f"{self.BASE}{path}", json=json)
        r.raise_for_status()
        return r.json()

    def get_members(self, team_id: str) -> dict:
        data = self._get(f"/team/{team_id}")
        return {
            m["user"]["email"]: m["user"]["id"]
            for m in data["team"]["members"]
        }

    def get_or_create_folder(self, space_id: str, name: str) -> str:
        folders = self._get(f"/space/{space_id}/folder")["folders"]
        for f in folders:
            if f["name"] == name:
                return f["id"]
        return self._post(f"/space/{space_id}/folder", {"name": name})["id"]

    def create_list(self, folder_id: str, name: str) -> str:
        payload = {"name": name, "status": "PENDIENTE", "statuses": STATUSES}
        return self._post(f"/folder/{folder_id}/list", payload)["id"]

    def create_custom_field(self, list_id: str, name: str, field_type: str) -> str:
        payload = {"name": name, "type": field_type, "required": False}
        return self._post(f"/list/{list_id}/field", payload)["id"]

    def set_field_value(self, task_id: str, field_id: str, value) -> None:
        self._post(f"/task/{task_id}/field/{field_id}", {"value": value})

    def create_task(self, list_id: str, name: str, assignee_ids: list,
                    start_ms: int, recur: dict, private: bool,
                    custom_fields: list) -> str:
        payload = {
            "name": name,
            "assignees": assignee_ids,
            "start_date": start_ms,
            "start_date_time": True,
            "recur": recur,
            "private": private,
            "custom_fields": custom_fields,
            "status": "PENDIENTE",
        }
        return self._post(f"/list/{list_id}/task", payload)["id"]

    def add_watcher(self, task_id: str, user_id: int) -> None:
        self._put(f"/task/{task_id}", {"watchers": {"add": [user_id]}})

    def create_checklist(self, task_id: str, name: str) -> str:
        return self._post(f"/task/{task_id}/checklist", {"name": name})["checklist"]["id"]

    def add_checklist_item(self, task_id: str, checklist_id: str, item_name: str) -> None:
        self._post(
            f"/task/{task_id}/checklist/{checklist_id}/checklist_item",
            {"name": item_name}
        )

    def create_doc(self, workspace_id: str, folder_id: str, name: str) -> str:
        payload = {
            "name": name,
            "parent": {"id": folder_id, "type": 4},
        }
        return self._post(f"/workspaces/{workspace_id}/docs", payload)["id"]

    def create_doc_page(self, doc_id: str, name: str, content: str) -> None:
        self._post(f"/docs/{doc_id}/pages", {"name": name, "content": content})
```

- [ ] **Step 4: Correr tests — verificar que pasan**

```bash
python -m pytest tests/test_clickup_api.py -v
```

Salida esperada: `5 passed`

- [ ] **Step 5: Commit**

```bash
git add clickup_api.py tests/test_clickup_api.py
git commit -m "feat: clickup REST API client with all required methods"
```

---

### Task 5: Orquestador principal (create_tasks.py)

**Files:**
- Create: `create_tasks.py`

**Interfaces:**
- Consumes: `excel_parser.parse_excel`, `doc_builder.build_doc_content`, `clickup_api.ClickUpClient`
- Produce: tareas creadas en ClickUp, salida de consola con resumen

```
FRECUENCIA → recur dict:
  "Diario"   → {"period": 1, "type": "day"}
  "Mensual"  → {"period": 1, "type": "month"}
  "Semestral"→ {"period": 6, "type": "month"}
```

```
CUSTOM FIELDS a crear en la lista:
  ("TIPO DE TAREA",   "short_text")
  ("ÁREA DE CONTROL", "short_text")
  ("COD. TAREA",      "number")
  ("FRECUENCIA",      "short_text")
  ("EVIDENCIA",       "number")
  ("COMENTARIOS",     "text")
```

- [ ] **Step 1: Crear create_tasks.py**

```python
import argparse
import os
from datetime import datetime, timezone
from dotenv import load_dotenv

from excel_parser import parse_excel
from doc_builder import build_doc_content
from clickup_api import ClickUpClient

load_dotenv()

FREQUENCY_TO_RECUR = {
    "Diario":    {"period": 1, "type": "day"},
    "Mensual":   {"period": 1, "type": "month"},
    "Semestral": {"period": 6, "type": "month"},
}

CUSTOM_FIELDS_DEF = [
    ("TIPO DE TAREA",   "short_text"),
    ("ÁREA DE CONTROL", "short_text"),
    ("COD. TAREA",      "number"),
    ("FRECUENCIA",      "short_text"),
    ("EVIDENCIA",       "number"),
    ("COMENTARIOS",     "text"),
]

def build_custom_field_values(task: dict, field_ids: dict) -> list:
    return [
        {"id": field_ids["TIPO DE TAREA"],   "value": task["tipo"]},
        {"id": field_ids["ÁREA DE CONTROL"], "value": task["area"]},
        {"id": field_ids["COD. TAREA"],      "value": task["cod"]},
        {"id": field_ids["FRECUENCIA"],      "value": task["frecuencia"]},
    ]

def run(empresa: str, año: int, excel_path: str, dry_run: bool = False):
    api_key    = os.environ["CLICKUP_API_KEY"]
    space_id   = os.environ["CLICKUP_SPACE_ID"]
    team_id    = os.environ["CLICKUP_TEAM_ID"]
    admin_email = os.environ["CLICKUP_ADMIN_EMAIL"]

    start_ms = int(datetime(año, 1, 1, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)

    tasks = parse_excel(excel_path)
    empresa_tasks = [t for t in tasks if t["empresa"] == empresa]
    if not empresa_tasks:
        print(f"No hay tareas para la empresa '{empresa}' en el Excel.")
        return

    print(f"\n{'[DRY RUN] ' if dry_run else ''}Empresa: {empresa} | Año: {año} | Tareas: {len(empresa_tasks)}\n")

    if dry_run:
        for t in empresa_tasks:
            print(f"  ✓ Tarea {t['cod']}: {t['nombre']}")
            print(f"    Área: {t['area']} | Tipo: {t['tipo']} | Frecuencia: {t['frecuencia']}")
            print(f"    Responsables: {', '.join(t['correos'])}")
            print(f"    Criterios: {' / '.join(t['criterios'])}")
            print()
        return

    client = ClickUpClient(api_key)

    # Resolver usuarios
    print("Obteniendo miembros del workspace...")
    members = client.get_members(team_id)
    admin_id = members.get(admin_email)
    if not admin_id:
        raise ValueError(f"Admin '{admin_email}' no encontrado en el workspace.")

    # Crear (o reusar) folder de la empresa
    print(f"Creando folder '{empresa}'...")
    folder_id = client.get_or_create_folder(space_id, empresa)

    # Crear lista del año
    list_name = f"CONTROLES {año}"
    print(f"Creando lista '{list_name}'...")
    list_id = client.create_list(folder_id, list_name)

    # Crear custom fields en la lista
    print("Creando campos personalizados...")
    field_ids = {}
    for field_name, field_type in CUSTOM_FIELDS_DEF:
        fid = client.create_custom_field(list_id, field_name, field_type)
        field_ids[field_name] = fid
        print(f"  Campo creado: {field_name} ({field_type})")

    # Crear tareas
    created = 0
    errors = []
    for t in empresa_tasks:
        task_name = f"Tarea {t['cod']}: {t['nombre']}"
        print(f"\nCreando '{task_name}'...")

        assignee_ids = [members[e] for e in t["correos"] if e in members]
        missing = [e for e in t["correos"] if e not in members]
        if missing:
            print(f"  ⚠ Correos no encontrados: {missing}")

        recur = FREQUENCY_TO_RECUR.get(t["frecuencia"], {"period": 1, "type": "month"})
        cf_values = build_custom_field_values(t, field_ids)

        try:
            task_id = client.create_task(
                list_id=list_id,
                name=task_name,
                assignee_ids=assignee_ids,
                start_ms=start_ms,
                recur=recur,
                private=True,
                custom_fields=cf_values,
            )

            client.add_watcher(task_id, admin_id)

            checklist_id = client.create_checklist(task_id, "CRITERIOS")
            for criterio in t["criterios"]:
                client.add_checklist_item(task_id, checklist_id, criterio)

            doc_content = build_doc_content(t, empresa)
            doc_id = client.create_doc(team_id, folder_id, task_name)
            client.create_doc_page(doc_id, task_name, doc_content)

            print(f"  ✓ Tarea creada (ID: {task_id})")
            created += 1

        except Exception as e:
            msg = f"ERROR en '{task_name}': {e}"
            print(f"  ✗ {msg}")
            errors.append(msg)

    print(f"\n{'='*50}")
    print(f"Resumen: {created}/{len(empresa_tasks)} tareas creadas.")
    if errors:
        print("Errores:")
        for err in errors:
            print(f"  - {err}")

def main():
    parser = argparse.ArgumentParser(description="Crear tareas de Control Interno en ClickUp")
    parser.add_argument("--empresa", required=True, help="Nombre exacto de la empresa (ej: 'APOLO IMPORT SA')")
    parser.add_argument("--año", type=int, required=True, help="Año (ej: 2026)")
    parser.add_argument("--excel", required=True, help="Ruta al archivo Excel")
    parser.add_argument("--dry-run", action="store_true", help="Mostrar qué se crearía sin llamar a la API")
    args = parser.parse_args()
    run(args.empresa, args.año, args.excel, args.dry_run)

if __name__ == "__main__":
    main()
```

- [ ] **Step 2: Crear archivo .env con credenciales reales**

Copiar `.env.example` a `.env` y completar:
```
CLICKUP_API_KEY=pk_<tu_token_real>    ← obtener en ClickUp → Perfil → Apps → API Token
CLICKUP_SPACE_ID=90176162847
CLICKUP_TEAM_ID=90171024921
CLICKUP_ADMIN_EMAIL=controlinternoauditorcampo9@apolo.com.py
```

- [ ] **Step 3: Correr dry-run para verificar lectura del Excel**

```bash
python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx --dry-run
```

Salida esperada:
```
[DRY RUN] Empresa: APOLO IMPORT SA | Año: 2026 | Tareas: 7

  ✓ Tarea 2: Conciliación Cuentas Banco sistema vs. Cuentas Banco externo
    Área: Finanzas | Tipo: ANÁLISIS | Frecuencia: Mensual
    Responsables: controlinternoauditorcampo8@apolo.com.py
    Criterios: Sin anomalías / Diferencia de saldo entre Sistema y Banco / Incumplimiento de procedimientos
  ...
  ✓ Tarea 71: Inventario de facturas, notas de créditos y recibos
    Área: Inventarios | Tipo: CAMPO | Frecuencia: Semestral
    ...
```

Si la salida es correcta, continuar al Step 4. Si hay diferencias, revisar los nombres de columnas en el Excel.

- [ ] **Step 4: Correr todos los tests**

```bash
python -m pytest tests/ -v
```

Salida esperada: `17 passed`

- [ ] **Step 5: Commit**

```bash
git add create_tasks.py .env.example
git commit -m "feat: main orchestrator with CLI, dry-run mode and full ClickUp integration"
```

---

### Task 6: Ejecución real y verificación

**Files:** ninguno nuevo — verificación manual en ClickUp

- [ ] **Step 1: Ejecutar el script en modo real**

```bash
python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx
```

Salida esperada:
```
Empresa: APOLO IMPORT SA | Año: 2026 | Tareas: 7

Obteniendo miembros del workspace...
Creando folder 'APOLO IMPORT SA'...
Creando lista 'CONTROLES 2026'...
Creando campos personalizados...
  Campo creado: TIPO DE TAREA (short_text)
  Campo creado: ÁREA DE CONTROL (short_text)
  Campo creado: COD. TAREA (number)
  Campo creado: FRECUENCIA (short_text)
  Campo creado: EVIDENCIA (number)
  Campo creado: COMENTARIOS (text)

Creando 'Tarea 2: Conciliación Cuentas Banco sistema vs. Cuentas Banco externo'...
  ✓ Tarea creada (ID: ...)
...
==================================================
Resumen: 7/7 tareas creadas.
```

- [ ] **Step 2: Verificar en ClickUp UI**

Abrir ClickUp y verificar:
- [ ] Carpeta `APOLO IMPORT SA` creada dentro de CONTROL INTERNO
- [ ] Lista `CONTROLES 2026` dentro de la carpeta
- [ ] Statuses: PENDIENTE / EN PROCESO / COMPLETADA presentes
- [ ] 7 tareas creadas con nombres `Tarea {COD}: ...`
- [ ] Cada tarea tiene los campos personalizados correctos
- [ ] Cada tarea tiene checklist `CRITERIOS` con los criterios específicos
- [ ] Las tareas están marcadas como privadas
- [ ] Vos aparecés como watcher en todas las tareas
- [ ] Los responsables están correctamente asignados
- [ ] Recurrencia configurada (Diario / Mensual / Semestral)
- [ ] Doc creado por cada tarea con secciones Metodología / Premisas / Evidencia

- [ ] **Step 3: Si algún campo no se aplica correctamente vía API**

Algunos parámetros (como `private` o `recur`) pueden variar según el plan de ClickUp. Si alguno no funciona, aplicarlo manualmente en ClickUp UI para las 7 tareas y documentarlo aquí como limitación conocida.

- [ ] **Step 4: Commit final**

```bash
git add .
git commit -m "feat: control interno clickup setup complete for APOLO 2026"
```

---

## Uso futuro

**Renovación anual (enero 2027):**
```bash
python create_tasks.py --empresa "APOLO IMPORT SA" --año 2027 --excel ci_clickup.xlsx
```

**Nueva empresa:**
```bash
python create_tasks.py --empresa "EMPRESA B" --año 2026 --excel empresa_b.xlsx
```

El Excel de la empresa nueva debe tener las mismas columnas. La columna `EMPRESA` debe coincidir exactamente con el argumento `--empresa`.

Para agregar una empresa al mapeo de secciones del Doc, editar `doc_builder.py`:
```python
EMPRESA_TO_KEY = {
    "APOLO IMPORT SA": "GRUPO APOLO",
    "EMPRESA B": "EMPRESA B",   # agregar aquí
}
```
