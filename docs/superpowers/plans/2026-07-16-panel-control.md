# Panel de Control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the "Panel de Control" dashboard — a password-protected static site fed by a periodic ClickUp snapshot, showing compliance %, breakdowns by área/frecuencia/código, and an anomaly view.

**Architecture:** A GitHub Actions cron job (`generar_snapshot_panel.py`) walks ClickUp in parallel, writes one row per task instance, and pushes the result to Upstash Redis. Two tiny Vercel Python serverless functions (`login.py`, `snapshot.py`) handle password auth and serve that cached JSON. A vanilla-JS static site (Chart.js) fetches the JSON and does all filtering/aggregation client-side.

**Tech Stack:** Python 3.11 (existing `clickup_api.py`/`excel_parser.py`/`exportar_tareas.py`), `requests`, GitHub Actions, Upstash Redis (REST API), Vercel (Python serverless functions + static hosting), vanilla JS (ES modules) + Chart.js, Node's built-in `node:test` for JS unit tests, pytest for Python.

## Global Constraints

- Reuse `clickup_api.py`, `excel_parser.py` and the parsing helpers already in `exportar_tareas.py` (`parse_checklist_item`, `parse_task_name`, `_dropdown_option_name`) — do not duplicate their logic.
- The panel is read-only: never call any ClickUp write endpoint.
- Never commit secrets (`CLICKUP_API_KEY`, `UPSTASH_REDIS_REST_TOKEN`, `PANEL_PASSWORD`, `PANEL_SESSION_SECRET`) to git — env vars / GitHub secrets / Vercel env vars only.
- Snapshot generation must never publish a partial/empty result over a good one (see Task 4-5).
- Classification thresholds are fixed: 0-49% bajo, 50-79% medio, 80-100% alto.
- Spec: `docs/superpowers/specs/2026-07-16-panel-control-design.md` — every task below implements a section of it.

---

### Task 1: Crear cuenta de Upstash y configurar secrets/env vars

**Files:** none (configuración externa) — pero desbloquea todos los tasks siguientes que dependen de `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`.

**Interfaces:**
- Produces: dos valores (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) que Task 6-9 consumen como env vars/GitHub secrets/Vercel env vars.

- [ ] **Step 1: Crear la base de datos en Upstash**

Ir a `https://console.upstash.com` (login con GitHub, sin tarjeta), crear una
Redis database nueva (región más cercana a Paraguay, ej. `us-east-1` si no
hay una en Sudamérica). Copiar de la pestaña "REST API" los valores
`UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN`.

- [ ] **Step 2: Agregar los secrets a GitHub**

En el repo `josefonteina/ci-clickup` → Settings → Secrets and variables →
Actions → New repository secret. Agregar:
- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`

- [ ] **Step 3: Generar y guardar `PANEL_PASSWORD` y `PANEL_SESSION_SECRET`**

Generar dos valores aleatorios largos (ej. `python -c "import secrets; print(secrets.token_urlsafe(32))"`
corrido dos veces). El primero es `PANEL_PASSWORD` (la contraseña que van a
usar auditores/gerencia — elegir algo memorizable en vez del valor aleatorio
si se prefiere, no es obligatorio que sea el token generado). El segundo es
`PANEL_SESSION_SECRET` (este sí debe ser aleatorio, nunca se escribe a mano).
Anotarlos en un lugar seguro (gestor de contraseñas) — se necesitan de nuevo
en el Task 9.

- [ ] **Step 4: Confirmar que los 2 secrets de GitHub quedaron guardados**

En Settings → Secrets and variables → Actions, confirmar que aparecen
`UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN` en la lista (los
valores no se pueden ver de nuevo, solo confirmar que el nombre está).

No hay commit en este task (es configuración externa).

---

### Task 2: `generar_snapshot_panel.py` — helpers de fecha y checklist

**Files:**
- Create: `generar_snapshot_panel.py`
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Produces: `_epoch_ms_to_iso(ms_str) -> str | None`, `_is_current_year(task: dict, año: int) -> bool`, `checklist_criterios(task: dict) -> list[dict]`
- Consumes: `exportar_tareas.parse_checklist_item(item_name: str) -> tuple[str, str | None]` (ya existe)

- [ ] **Step 1: Escribir los tests que van a fallar**

```python
# tests/test_generar_snapshot_panel.py
from generar_snapshot_panel import _epoch_ms_to_iso, _is_current_year, checklist_criterios


def test_epoch_ms_to_iso_converts_to_utc_isoformat():
    assert _epoch_ms_to_iso("1782086400000") == "2026-06-21T00:00:00+00:00"


def test_epoch_ms_to_iso_none_input_returns_none():
    assert _epoch_ms_to_iso(None) is None
    assert _epoch_ms_to_iso("") is None


def test_is_current_year_true_when_start_date_in_year():
    task = {"start_date": "1782086400000"}  # 2026-06-21
    assert _is_current_year(task, 2026) is True


def test_is_current_year_false_when_start_date_in_other_year():
    task = {"start_date": "1782086400000"}  # 2026-06-21
    assert _is_current_year(task, 2027) is False


def test_is_current_year_missing_start_date_defaults_to_true():
    assert _is_current_year({}, 2026) is True


def test_checklist_criterios_includes_all_items_resolved_and_unresolved():
    task = {
        "checklists": [
            {"name": "CRITERIOS", "items": [
                {"name": "Faltante — Evidencia: 0", "resolved": False},
                {"name": "Sobrante — Evidencia: 5", "resolved": True},
                {"name": "Sin anomalías", "resolved": False},
            ]}
        ]
    }
    result = checklist_criterios(task)
    assert result == [
        {"criterio": "Faltante", "resuelto": False, "evidencia": None},
        {"criterio": "Sobrante", "resuelto": True, "evidencia": 5},
        {"criterio": "Sin anomalías", "resuelto": False, "evidencia": None},
    ]


def test_checklist_criterios_no_checklist_returns_empty_list():
    assert checklist_criterios({"checklists": []}) == []
    assert checklist_criterios({}) == []
```

- [ ] **Step 2: Correr los tests y confirmar que fallan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: FAIL con `ModuleNotFoundError: No module named 'generar_snapshot_panel'`

- [ ] **Step 3: Implementar los helpers**

```python
# generar_snapshot_panel.py
# -*- coding: utf-8 -*-
"""
Genera el snapshot de datos para el Panel de Control y lo publica en Upstash
Redis. Corre periódicamente vía GitHub Actions (ver .github/workflows/panel_snapshot.yml).

Uso:
  python generar_snapshot_panel.py --excel ci_clickup.xlsx
  python generar_snapshot_panel.py --excel ci_clickup.xlsx --anio 2026
"""

from datetime import datetime, timezone

from exportar_tareas import parse_checklist_item


def _epoch_ms_to_iso(ms_str) -> str | None:
    if not ms_str:
        return None
    return datetime.fromtimestamp(int(ms_str) / 1000, tz=timezone.utc).isoformat()


def _is_current_year(task: dict, año: int) -> bool:
    """True si task['start_date'] cae en el año dado. Tareas sin start_date
    (no debería pasar para subtareas reales) se incluyen igual, para no
    perder datos por un campo faltante inesperado."""
    start = task.get("start_date")
    if not start:
        return True
    dt = datetime.fromtimestamp(int(start) / 1000, tz=timezone.utc)
    return dt.year == año


def checklist_criterios(task: dict) -> list:
    """Todos los items del checklist CRITERIOS (resueltos o no) — a
    diferencia de exportar_tareas.py, que solo exporta los resueltos, acá
    se necesitan todos porque el frontend decide qué contar como anomalía."""
    checklist = next((c for c in task.get("checklists", []) if c["name"] == "CRITERIOS"), None)
    if not checklist:
        return []
    result = []
    for item in checklist.get("items", []):
        criterio, evidencia = parse_checklist_item(item["name"])
        result.append({
            "criterio": criterio,
            "resuelto": bool(item.get("resolved")),
            "evidencia": int(evidencia) if evidencia else None,
        })
    return result
```

- [ ] **Step 4: Correr los tests y confirmar que pasan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: 6 PASSED

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "feat: agregar helpers de fecha y checklist para el panel de control"
```

---

### Task 3: `generar_snapshot_panel.py` — `instance_to_dict`

**Files:**
- Modify: `generar_snapshot_panel.py`
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Consumes: `exportar_tareas.parse_task_name(name: str) -> tuple[str, str, str]`, `exportar_tareas._dropdown_option_name(field: dict) -> str`, `checklist_criterios` (Task 2)
- Produces: `instance_to_dict(task: dict, empresa: str, sucursal: str, container_name: str, excel_lookup: dict) -> dict` — esquema exacto en la spec, sección "Esquema de cada instancia".

- [ ] **Step 1: Escribir el test que va a fallar**

```python
# agregar a tests/test_generar_snapshot_panel.py
from generar_snapshot_panel import instance_to_dict


def _tarea_fixture():
    return {
        "id": "86e23vp5v",
        "name": "Tarea 12: Arqueo de caja - 2026-07-15",
        "status": {"status": "pendiente", "type": "open"},
        "start_date": "1752555600000",   # 2026-07-15T03:00:00+00:00
        "due_date": "1752641999000",     # 2026-07-16T02:59:59+00:00
        "date_closed": None,
        "custom_fields": [
            {
                "name": "5 RESULTADO", "type": "drop_down",
                "type_config": {"options": [
                    {"name": "SIN ANOMALÍAS", "orderindex": 0},
                    {"name": "CON ANOMALÍAS", "orderindex": 1},
                ]},
                "value": 1,
            },
        ],
        "checklists": [
            {"name": "CRITERIOS", "items": [
                {"name": "Efectivo cuadra con arqueo — Evidencia: 3", "resolved": True},
                {"name": "Sin anomalías", "resolved": False},
            ]},
        ],
    }


def _excel_lookup_fixture():
    return {("APOLO IMPORT SA", 12): {"area": "TESORERÍA", "frecuencia": "Diario"}}


def test_instance_to_dict_extracts_all_fields():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["empresa"] == "APOLO IMPORT SA"
    assert row["sucursal"] == "CDE"
    assert row["sector_lista"] == "Tarea 12: Arqueo de caja"
    assert row["cod"] == 12
    assert row["nombre"] == "Arqueo de caja"
    assert row["area"] == "TESORERÍA"
    assert row["frecuencia"] == "Diario"
    assert row["periodo"] == "2026-07-15"
    assert row["start_date"] == "2026-07-15T03:00:00+00:00"
    assert row["due_date"] == "2026-07-16T02:59:59+00:00"
    assert row["status_type"] == "open"
    assert row["date_closed"] is None
    assert row["resultado"] == "CON ANOMALÍAS"
    assert row["criterios"] == [
        {"criterio": "Efectivo cuadra con arqueo", "resuelto": True, "evidencia": 3},
        {"criterio": "Sin anomalías", "resuelto": False, "evidencia": None},
    ]


def test_instance_to_dict_missing_excel_lookup_leaves_area_frecuencia_blank():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup={},
    )
    assert row["area"] == ""
    assert row["frecuencia"] == ""
```

- [ ] **Step 2: Correr el test y confirmar que falla**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -k instance_to_dict -v`
Expected: FAIL con `ImportError: cannot import name 'instance_to_dict'`

- [ ] **Step 3: Implementar `instance_to_dict`**

```python
# agregar a generar_snapshot_panel.py
from exportar_tareas import parse_task_name, _dropdown_option_name


def instance_to_dict(task: dict, empresa: str, sucursal: str, container_name: str,
                      excel_lookup: dict) -> dict:
    cod, nombre, periodo = parse_task_name(task["name"])
    excel_def = excel_lookup.get((empresa, int(cod)), {})
    resultado_field = next((f for f in task.get("custom_fields", []) if f["name"] == "5 RESULTADO"), None)
    return {
        "empresa": empresa,
        "sucursal": sucursal,
        "sector_lista": container_name,
        "cod": int(cod),
        "nombre": nombre,
        "area": excel_def.get("area", ""),
        "frecuencia": excel_def.get("frecuencia", ""),
        "periodo": periodo,
        "start_date": _epoch_ms_to_iso(task.get("start_date")),
        "due_date": _epoch_ms_to_iso(task.get("due_date")),
        "status_type": task.get("status", {}).get("type", ""),
        "date_closed": _epoch_ms_to_iso(task.get("date_closed")),
        "resultado": _dropdown_option_name(resultado_field) if resultado_field else "",
        "criterios": checklist_criterios(task),
    }
```

- [ ] **Step 4: Correr los tests y confirmar que pasan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: 8 PASSED

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "feat: agregar instance_to_dict para el snapshot del panel"
```

---

### Task 4: `generar_snapshot_panel.py` — `fetch_instances` (recorrido + filtro por año)

**Files:**
- Modify: `generar_snapshot_panel.py`
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Consumes: `ClickUpClient.get_folders/get_lists/get_all_tasks/get_task_detail` (ya existen), `instance_to_dict` (Task 3), `_is_current_year` (Task 2)
- Produces: `fetch_instances(client, excel_lookup: dict, año: int, empresas: set, space_id: str, max_workers: int = 8) -> list[dict]`

- [ ] **Step 1: Escribir el test que va a fallar (recorrido básico + filtro por año, sin paralelismo/retry todavía)**

```python
# agregar a tests/test_generar_snapshot_panel.py
from unittest.mock import MagicMock
from generar_snapshot_panel import fetch_instances


def _mock_client_basico():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1752555600000"},   # año 2026
        {"id": "sub_2025", "name": "Tarea 12: Arqueo de caja - 2025-07-15",
         "parent": "cont_1", "start_date": "1721001600000"},   # año 2024 (fuera de rango)
    ]
    client.get_task_detail.return_value = {
        "id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
        "status": {"type": "open"}, "start_date": "1752555600000", "due_date": None,
        "date_closed": None, "custom_fields": [], "checklists": [],
    }
    return client


def test_fetch_instances_skips_folder_not_in_excel(capsys):
    client = _mock_client_basico()
    client.get_folders.return_value = [
        {"id": "f1", "name": "APOLO IMPORT SA"},
        {"id": "f2", "name": "OTRA EMPRESA"},
    ]
    fetch_instances(client, excel_lookup={}, año=2026, empresas={"APOLO IMPORT SA"}, space_id="s1")
    client.get_lists.assert_called_once_with("f1")
    assert "OTRA EMPRESA" in capsys.readouterr().out


def test_fetch_instances_filters_by_year_before_fetching_detail():
    client = _mock_client_basico()
    fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, empresas={"APOLO IMPORT SA"}, space_id="s1")
    # sub_2025 esta fuera del año -> nunca se pide su detalle
    client.get_task_detail.assert_called_once_with("sub_2026")


def test_fetch_instances_returns_instance_dicts():
    client = _mock_client_basico()
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, empresas={"APOLO IMPORT SA"}, space_id="s1")
    assert len(result) == 1
    assert result[0]["cod"] == 12
    assert result[0]["sector_lista"] == "Tarea 12: Arqueo de caja"
```

Nota: `_excel_lookup_fixture()` ya fue definida en el Task 3 (`{("APOLO IMPORT SA", 12): {"area": "TESORERÍA", "frecuencia": "Diario"}}`) — se reusa acá porque el Task 5 va a excluir instancias cuyo `(empresa, cod)` no esté en `excel_lookup`, y `_mock_client_basico()` siempre genera tareas con `cod=12`.

- [ ] **Step 2: Correr los tests y confirmar que fallan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -k fetch_instances -v`
Expected: FAIL con `ImportError: cannot import name 'fetch_instances'`

- [ ] **Step 3: Implementar una versión secuencial (sin paralelismo/retry todavía)**

```python
# agregar a generar_snapshot_panel.py
def fetch_instances(client, excel_lookup: dict, año: int, empresas: set, space_id: str,
                     max_workers: int = 8) -> list:
    pending = []  # (task_id, empresa, sucursal, container_name)

    for folder in client.get_folders(space_id):
        if folder["name"] not in empresas:
            print(f"  [WARN] Folder '{folder['name']}' no reconocido en el Excel — se omite.")
            continue
        empresa = folder["name"]
        for lst in client.get_lists(folder["id"]):
            sucursal = lst["name"]
            all_list_tasks = client.get_all_tasks(lst["id"], include_subtasks=True)
            containers = {t["id"]: t["name"] for t in all_list_tasks if t.get("parent") is None}
            subtasks = [
                t for t in all_list_tasks
                if t.get("parent") is not None and _is_current_year(t, año)
            ]
            for task_ref in subtasks:
                container_name = containers.get(task_ref.get("parent"), "")
                pending.append((task_ref["id"], empresa, sucursal, container_name))

    instances = []
    for task_id, empresa, sucursal, container_name in pending:
        task = client.get_task_detail(task_id)
        instances.append(instance_to_dict(task, empresa, sucursal, container_name, excel_lookup))
    return instances
```

- [ ] **Step 4: Correr los tests y confirmar que pasan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: 11 PASSED

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "feat: fetch_instances recorre ClickUp filtrando por anio en curso"
```

---

### Task 5: `generar_snapshot_panel.py` — `fetch_instances` en paralelo, con reintentos, exclusión de códigos huérfanos y umbral de aborto

**Files:**
- Modify: `generar_snapshot_panel.py`
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Modifies signature behavior of `fetch_instances` from Task 4 (misma firma, agrega paralelismo/retry/threshold/exclusión de código no reconocido) — no cambia el contrato externo.
- Consumes: `exportar_tareas.parse_task_name` (ya importado a nivel de módulo desde el Task 3).

- [ ] **Step 1: Escribir los tests que van a fallar**

```python
# agregar a tests/test_generar_snapshot_panel.py
def test_fetch_instances_retries_transient_failure_then_succeeds(monkeypatch):
    monkeypatch.setattr("generar_snapshot_panel.time.sleep", lambda s: None)
    client = _mock_client_basico()
    call_count = {"n": 0}

    def flaky_detail(task_id):
        call_count["n"] += 1
        if call_count["n"] < 2:
            raise ConnectionError("timeout")
        return {
            "id": task_id, "name": "Tarea 12: Arqueo de caja - 2026-07-15",
            "status": {"type": "open"}, "start_date": "1752555600000", "due_date": None,
            "date_closed": None, "custom_fields": [], "checklists": [],
        }

    client.get_task_detail.side_effect = flaky_detail
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, empresas={"APOLO IMPORT SA"}, space_id="s1")
    assert len(result) == 1
    assert call_count["n"] == 2


def test_fetch_instances_skips_task_after_exhausting_retries(monkeypatch, capsys):
    monkeypatch.setattr("generar_snapshot_panel.time.sleep", lambda s: None)
    client = _mock_client_basico()
    client.get_task_detail.side_effect = ConnectionError("timeout")
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, empresas={"APOLO IMPORT SA"}, space_id="s1")
    assert result == []
    assert "[WARN]" in capsys.readouterr().out


def test_fetch_instances_raises_when_majority_of_tasks_fail(monkeypatch):
    monkeypatch.setattr("generar_snapshot_panel.time.sleep", lambda s: None)
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_a", "name": "Tarea 12: Arqueo de caja - 2026-07-01",
         "parent": "cont_1", "start_date": "1751342400000"},
        {"id": "sub_b", "name": "Tarea 12: Arqueo de caja - 2026-07-02",
         "parent": "cont_1", "start_date": "1751428800000"},
    ]
    client.get_task_detail.side_effect = ConnectionError("timeout")
    try:
        fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, empresas={"APOLO IMPORT SA"}, space_id="s1")
        assert False, "debia levantar RuntimeError"
    except RuntimeError as e:
        assert "2 de 2" in str(e)


def test_fetch_instances_excludes_task_with_unrecognized_cod(capsys):
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 99: Tarea fantasma", "parent": None},
        {"id": "sub_99", "name": "Tarea 99: Tarea fantasma - 2026-07-15",
         "parent": "cont_1", "start_date": "1752555600000"},
    ]
    client.get_task_detail.return_value = {
        "id": "sub_99", "name": "Tarea 99: Tarea fantasma - 2026-07-15",
        "status": {"type": "open"}, "start_date": "1752555600000", "due_date": None,
        "date_closed": None, "custom_fields": [], "checklists": [],
    }
    # excel_lookup solo conoce el cod 12 (via _excel_lookup_fixture), no el 99
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, empresas={"APOLO IMPORT SA"}, space_id="s1")
    assert result == []
    output = capsys.readouterr().out
    assert "[WARN]" in output
    assert "99" in output
```

- [ ] **Step 2: Correr los tests y confirmar que fallan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -k "retries or exhausting or majority" -v`
Expected: FAIL — la implementación actual no reintenta ni levanta `RuntimeError`.

- [ ] **Step 3: Implementar paralelismo, reintentos y umbral de aborto**

```python
# reemplazar el cuerpo de fetch_instances en generar_snapshot_panel.py
import time
from concurrent.futures import ThreadPoolExecutor

FAILURE_THRESHOLD = 0.5


def fetch_instances(client, excel_lookup: dict, año: int, empresas: set, space_id: str,
                     max_workers: int = 8) -> list:
    pending = []  # (task_id, empresa, sucursal, container_name)

    for folder in client.get_folders(space_id):
        if folder["name"] not in empresas:
            print(f"  [WARN] Folder '{folder['name']}' no reconocido en el Excel — se omite.")
            continue
        empresa = folder["name"]
        for lst in client.get_lists(folder["id"]):
            sucursal = lst["name"]
            all_list_tasks = client.get_all_tasks(lst["id"], include_subtasks=True)
            containers = {t["id"]: t["name"] for t in all_list_tasks if t.get("parent") is None}
            subtasks = [
                t for t in all_list_tasks
                if t.get("parent") is not None and _is_current_year(t, año)
            ]
            for task_ref in subtasks:
                cod_str, _, _ = parse_task_name(task_ref["name"])
                if (empresa, int(cod_str)) not in excel_lookup:
                    print(f"  [WARN] Código {cod_str} no reconocido en el Excel ('{task_ref['name']}') — se omite.")
                    continue
                container_name = containers.get(task_ref.get("parent"), "")
                pending.append((task_ref["id"], empresa, sucursal, container_name))

    def _fetch_one(args):
        task_id, empresa, sucursal, container_name = args
        for attempt in range(3):
            try:
                task = client.get_task_detail(task_id)
                return instance_to_dict(task, empresa, sucursal, container_name, excel_lookup)
            except Exception as e:
                if attempt < 2:
                    time.sleep(2 ** attempt)
                    continue
                print(f"  [WARN] {task_id}: {e}")
                return None

    instances, failures = [], 0
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        for result in executor.map(_fetch_one, pending):
            if result is None:
                failures += 1
            else:
                instances.append(result)

    total = len(pending)
    if total > 0 and failures / total > FAILURE_THRESHOLD:
        raise RuntimeError(
            f"Fallaron {failures} de {total} llamadas a get_task_detail — no se publica el snapshot."
        )

    return instances
```

- [ ] **Step 4: Correr los tests y confirmar que pasan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: 15 PASSED

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "feat: paralelizar fetch_instances, reintentos, umbral de aborto y exclusion de codigos huerfanos"
```

---

### Task 6: `generar_snapshot_panel.py` — `build_snapshot`, `publish_snapshot`, `generate`, CLI

**Files:**
- Modify: `generar_snapshot_panel.py`
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Consumes: `fetch_instances` (Task 5), `excel_parser.parse_excel`, `clickup_api.ClickUpClient`, `renovar_tareas.CLICKUP_SPACE_NAME`
- Produces: `build_snapshot(instances: list) -> dict`, `publish_snapshot(snapshot: dict, upstash_url: str, upstash_token: str) -> None`, `generate(excel_path: str, año: int = None) -> dict`, `main()`

- [ ] **Step 1: Escribir los tests que van a fallar**

```python
# agregar a tests/test_generar_snapshot_panel.py
from unittest.mock import patch
import generar_snapshot_panel


def test_build_snapshot_has_generated_at_and_instances():
    snapshot = generar_snapshot_panel.build_snapshot([{"cod": 1}])
    assert snapshot["instances"] == [{"cod": 1}]
    assert "generated_at" in snapshot
    # parseable como ISO 8601
    from datetime import datetime
    datetime.fromisoformat(snapshot["generated_at"])


def test_publish_snapshot_sends_put_with_bearer_token_and_json_body():
    with patch("generar_snapshot_panel.requests.post") as mock_post:
        mock_post.return_value.raise_for_status = lambda: None
        generar_snapshot_panel.publish_snapshot(
            {"instances": []}, upstash_url="https://x.upstash.io", upstash_token="tok123",
        )
    args, kwargs = mock_post.call_args
    assert args[0] == "https://x.upstash.io/set/panel:snapshot"
    assert kwargs["headers"]["Authorization"] == "Bearer tok123"
    assert b'"instances"' in kwargs["data"]


def test_generate_orchestrates_excel_clickup_and_publish(monkeypatch):
    from unittest.mock import MagicMock
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")

    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "area": "TESORERÍA", "frecuencia": "Diario"}]
    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = []

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel.publish_snapshot") as mock_publish:
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    mock_client.get_space_by_name.assert_called_once_with("team1", generar_snapshot_panel.CLICKUP_SPACE_NAME)
    mock_publish.assert_called_once()
    assert snapshot["instances"] == []
```

- [ ] **Step 2: Correr los tests y confirmar que fallan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -k "build_snapshot or publish_snapshot or generate_orchestrates" -v`
Expected: FAIL — `build_snapshot`/`publish_snapshot`/`generate` no existen todavía.

- [ ] **Step 3: Implementar**

```python
# agregar a generar_snapshot_panel.py
import json
import argparse
import os
import sys

import requests
from dotenv import load_dotenv

from clickup_api import ClickUpClient
from excel_parser import parse_excel
from renovar_tareas import CLICKUP_SPACE_NAME


def build_snapshot(instances: list) -> dict:
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "instances": instances,
    }


def publish_snapshot(snapshot: dict, upstash_url: str, upstash_token: str) -> None:
    r = requests.post(
        f"{upstash_url}/set/panel:snapshot",
        headers={"Authorization": f"Bearer {upstash_token}"},
        data=json.dumps(snapshot).encode("utf-8"),
    )
    r.raise_for_status()


def generate(excel_path: str, año: int = None) -> dict:
    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]
    upstash_url = os.environ["UPSTASH_REDIS_REST_URL"]
    upstash_token = os.environ["UPSTASH_REDIS_REST_TOKEN"]
    client = ClickUpClient(api_key)

    if año is None:
        año = datetime.now(timezone.utc).year

    all_tasks = parse_excel(excel_path)
    excel_lookup = {(t["empresa"], t["cod"]): t for t in all_tasks}
    empresas = set(t["empresa"] for t in all_tasks if t.get("empresa"))

    print(f"\nGenerando snapshot del Panel de Control (año {año})...")
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
    instances = fetch_instances(client, excel_lookup, año, empresas, space_id)
    snapshot = build_snapshot(instances)
    publish_snapshot(snapshot, upstash_url, upstash_token)
    print(f"Snapshot publicado: {len(instances)} instancias.")
    return snapshot


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    load_dotenv()
    parser = argparse.ArgumentParser(description="Generar snapshot del Panel de Control")
    parser.add_argument("--excel", required=True)
    parser.add_argument("--anio", type=int, default=None)
    args = parser.parse_args()
    generate(args.excel, año=args.anio)


if __name__ == "__main__":
    main()
```

- [ ] **Step 4: Correr los tests y confirmar que pasan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: 18 PASSED

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "feat: build_snapshot/publish_snapshot/generate y CLI de generar_snapshot_panel.py"
```

---

### Task 7: Workflow de GitHub Actions `panel_snapshot.yml`

**Files:**
- Create: `.github/workflows/panel_snapshot.yml`

**Interfaces:**
- Consumes: `generar_snapshot_panel.py` (Task 6), secrets `CLICKUP_API_KEY`/`CLICKUP_TEAM_ID`/`UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` (Task 1 + ya existentes).

- [ ] **Step 1: Crear el workflow**

```yaml
# .github/workflows/panel_snapshot.yml
name: Snapshot Panel de Control

on:
  schedule:
    - cron: '*/15 9-23 * * *'   # cada 15 min, 6am-8pm hora Paraguay (UTC-3)
  workflow_dispatch:

jobs:
  snapshot:
    runs-on: ubuntu-latest

    steps:
      - name: Checkout repo
        uses: actions/checkout@v4

      - name: Set up Python
        uses: actions/setup-python@v5
        with:
          python-version: '3.11'

      - name: Instalar dependencias
        run: pip install -r requirements.txt

      - name: Generar snapshot
        env:
          CLICKUP_API_KEY: ${{ secrets.CLICKUP_API_KEY }}
          CLICKUP_TEAM_ID: ${{ secrets.CLICKUP_TEAM_ID }}
          UPSTASH_REDIS_REST_URL: ${{ secrets.UPSTASH_REDIS_REST_URL }}
          UPSTASH_REDIS_REST_TOKEN: ${{ secrets.UPSTASH_REDIS_REST_TOKEN }}
        run: python generar_snapshot_panel.py --excel ci_clickup.xlsx
```

- [ ] **Step 2: Validar el YAML localmente**

Run: `python -c "import yaml; yaml.safe_load(open('.github/workflows/panel_snapshot.yml'))"`
Expected: sin error (si `pyyaml` no está instalado, alcanza con revisar la
indentación a simple vista — no es bloqueante para el commit).

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/panel_snapshot.yml
git commit -m "ci: agregar workflow de snapshot del Panel de Control cada 15 min"
```

- [ ] **Step 4: Disparar manualmente y confirmar que corre**

En GitHub → Actions → "Snapshot Panel de Control" → Run workflow (branch
`master`). Esperar a que termine y confirmar que el job `snapshot` queda en
verde. Si falla, revisar el log — a esta altura `UPSTASH_REDIS_REST_URL`/
`UPSTASH_REDIS_REST_TOKEN` ya deberían estar cargados desde el Task 1.

---

### Task 8: `panel/api/_auth.py` + `panel/api/_upstash.py` (lógica de sesión, contraseña y rate-limit)

**Files:**
- Create: `panel/api/_auth.py`
- Create: `panel/api/_upstash.py`
- Create: `tests/conftest.py`
- Test: `tests/test_panel_auth.py`

**Interfaces:**
- Produces (`_upstash.py`): `UpstashClient(url: str, token: str)` con métodos `.get(key: str)`, `.set(key: str, value: str)`, `.incr(key: str) -> int`, `.expire(key: str, seconds: int)`.
- Produces (`_auth.py`): `check_password(candidate: str, expected: str) -> bool`, `make_session_cookie(secret: str, ttl_seconds: int = 2592000, now: float = None) -> str`, `is_valid_session_cookie(cookie_value: str, secret: str, now: float = None) -> bool`, `register_failed_attempt(upstash: UpstashClient, ip: str) -> int`, `is_rate_limited(upstash: UpstashClient, ip: str) -> bool`.

- [ ] **Step 1: Agregar `tests/conftest.py` para poder importar `panel/api/*` en los tests sin convertirlo en paquete (Vercel escanea `panel/api/` buscando archivos con `handler`, así que no se agrega `__init__.py` ahí)**

```python
# tests/conftest.py
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "panel", "api"))
```

- [ ] **Step 2: Escribir los tests que van a fallar**

```python
# tests/test_panel_auth.py
from unittest.mock import MagicMock

from _auth import (
    check_password, make_session_cookie, is_valid_session_cookie,
    register_failed_attempt, is_rate_limited,
)


def test_check_password_matches():
    assert check_password("clave123", "clave123") is True


def test_check_password_no_match():
    assert check_password("otra", "clave123") is False


def test_make_and_validate_session_cookie_roundtrip():
    cookie = make_session_cookie("secreto", now=1000.0)
    assert is_valid_session_cookie(cookie, "secreto", now=1000.0) is True


def test_session_cookie_invalid_with_wrong_secret():
    cookie = make_session_cookie("secreto", now=1000.0)
    assert is_valid_session_cookie(cookie, "otro-secreto", now=1000.0) is False


def test_session_cookie_expired_is_invalid():
    cookie = make_session_cookie("secreto", ttl_seconds=100, now=1000.0)
    assert is_valid_session_cookie(cookie, "secreto", now=1000.0 + 200) is False


def test_session_cookie_malformed_is_invalid():
    assert is_valid_session_cookie("no-tiene-punto", "secreto") is False
    assert is_valid_session_cookie("", "secreto") is False
    assert is_valid_session_cookie(None, "secreto") is False


def test_register_failed_attempt_increments_and_sets_expiry_on_first():
    upstash = MagicMock()
    upstash.incr.return_value = 1
    count = register_failed_attempt(upstash, "1.2.3.4")
    assert count == 1
    upstash.expire.assert_called_once_with("panel:login_attempts:1.2.3.4", 900)


def test_register_failed_attempt_does_not_reset_expiry_after_first():
    upstash = MagicMock()
    upstash.incr.return_value = 3
    register_failed_attempt(upstash, "1.2.3.4")
    upstash.expire.assert_not_called()


def test_is_rate_limited_true_at_or_above_threshold():
    upstash = MagicMock()
    upstash.get.return_value = "5"
    assert is_rate_limited(upstash, "1.2.3.4") is True


def test_is_rate_limited_false_below_threshold_or_missing():
    upstash = MagicMock()
    upstash.get.return_value = "3"
    assert is_rate_limited(upstash, "1.2.3.4") is False
    upstash.get.return_value = None
    assert is_rate_limited(upstash, "1.2.3.4") is False
```

- [ ] **Step 3: Correr los tests y confirmar que fallan**

Run: `python -m pytest tests/test_panel_auth.py -v`
Expected: FAIL con `ModuleNotFoundError: No module named '_auth'`

- [ ] **Step 4: Implementar `panel/api/_upstash.py`**

```python
# panel/api/_upstash.py
import requests


class UpstashClient:
    def __init__(self, url: str, token: str):
        self.url = url.rstrip("/")
        self.token = token

    def _headers(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"}

    def get(self, key: str):
        r = requests.get(f"{self.url}/get/{key}", headers=self._headers())
        r.raise_for_status()
        return r.json().get("result")

    def set(self, key: str, value: str) -> None:
        r = requests.post(f"{self.url}/set/{key}", headers=self._headers(), data=value.encode("utf-8"))
        r.raise_for_status()

    def incr(self, key: str) -> int:
        r = requests.post(f"{self.url}/incr/{key}", headers=self._headers())
        r.raise_for_status()
        return int(r.json().get("result"))

    def expire(self, key: str, seconds: int) -> None:
        r = requests.post(f"{self.url}/expire/{key}/{seconds}", headers=self._headers())
        r.raise_for_status()
```

- [ ] **Step 5: Implementar `panel/api/_auth.py`**

```python
# panel/api/_auth.py
import hashlib
import hmac
import time

RATE_LIMIT_MAX_ATTEMPTS = 5
RATE_LIMIT_WINDOW_SECONDS = 15 * 60
SESSION_TTL_SECONDS = 30 * 24 * 3600


def check_password(candidate: str, expected: str) -> bool:
    return hmac.compare_digest(candidate.encode("utf-8"), expected.encode("utf-8"))


def _sign(payload: str, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()


def make_session_cookie(secret: str, ttl_seconds: int = SESSION_TTL_SECONDS, now: float = None) -> str:
    if now is None:
        now = time.time()
    expiry = int(now) + ttl_seconds
    return f"{expiry}.{_sign(str(expiry), secret)}"


def is_valid_session_cookie(cookie_value, secret: str, now: float = None) -> bool:
    if now is None:
        now = time.time()
    if not cookie_value or "." not in cookie_value:
        return False
    expiry_str, signature = cookie_value.split(".", 1)
    if not expiry_str.isdigit():
        return False
    if not hmac.compare_digest(signature, _sign(expiry_str, secret)):
        return False
    return int(expiry_str) > now


def register_failed_attempt(upstash, ip: str) -> int:
    key = f"panel:login_attempts:{ip}"
    count = upstash.incr(key)
    if count == 1:
        upstash.expire(key, RATE_LIMIT_WINDOW_SECONDS)
    return count


def is_rate_limited(upstash, ip: str) -> bool:
    count = upstash.get(f"panel:login_attempts:{ip}")
    return bool(count) and int(count) >= RATE_LIMIT_MAX_ATTEMPTS
```

- [ ] **Step 6: Correr los tests y confirmar que pasan**

Run: `python -m pytest tests/test_panel_auth.py -v`
Expected: 10 PASSED

- [ ] **Step 7: Commit**

```bash
git add panel/api/_auth.py panel/api/_upstash.py tests/conftest.py tests/test_panel_auth.py
git commit -m "feat: logica de sesion, contrasena y rate-limit del panel"
```

---

### Task 9: `panel/api/login.py` + `panel/api/snapshot.py` + config de Vercel

**Files:**
- Create: `panel/api/login.py`
- Create: `panel/api/snapshot.py`
- Create: `panel/vercel.json`
- Create: `panel/requirements.txt`

**Interfaces:**
- Consumes: `_auth.py`/`_upstash.py` (Task 8).
- Sin tests automáticos propios: son adaptadores HTTP delgados sobre lógica ya testeada; se verifican con `vercel dev` en el Task 19 (deploy + verificación manual), siguiendo el plan de testing de la spec ("Login correcto/incorrecto... en el navegador").

- [ ] **Step 1: Crear `panel/requirements.txt`**

```
requests>=2.31.0
```

- [ ] **Step 2: Crear `panel/api/login.py`**

```python
# panel/api/login.py
import json
import os
from http.server import BaseHTTPRequestHandler

from _auth import check_password, make_session_cookie, is_rate_limited, register_failed_attempt
from _upstash import UpstashClient


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        ip = self.client_address[0]
        upstash = UpstashClient(os.environ["UPSTASH_REDIS_REST_URL"], os.environ["UPSTASH_REDIS_REST_TOKEN"])

        if is_rate_limited(upstash, ip):
            self._send_json(429, {"error": "Demasiados intentos, esperá unos minutos."})
            return

        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length) or b"{}")
        password = body.get("password", "")

        if not check_password(password, os.environ["PANEL_PASSWORD"]):
            register_failed_attempt(upstash, ip)
            self._send_json(401, {"error": "Contraseña incorrecta"})
            return

        cookie = make_session_cookie(os.environ["PANEL_SESSION_SECRET"])
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header(
            "Set-Cookie",
            f"panel_session={cookie}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000",
        )
        self.end_headers()
        self.wfile.write(json.dumps({"ok": True}).encode("utf-8"))

    def _send_json(self, status: int, payload: dict) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode("utf-8"))
```

- [ ] **Step 3: Crear `panel/api/snapshot.py`**

```python
# panel/api/snapshot.py
import json
import os
from http.server import BaseHTTPRequestHandler
from urllib.parse import unquote

from _auth import is_valid_session_cookie
from _upstash import UpstashClient


def _parse_cookies(header_value: str) -> dict:
    cookies = {}
    for part in (header_value or "").split(";"):
        if "=" in part:
            k, v = part.strip().split("=", 1)
            cookies[k] = unquote(v)
    return cookies


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        cookies = _parse_cookies(self.headers.get("Cookie", ""))
        session = cookies.get("panel_session", "")

        if not is_valid_session_cookie(session, os.environ["PANEL_SESSION_SECRET"]):
            self._send_json(401, {"error": "Sesión inválida"})
            return

        upstash = UpstashClient(os.environ["UPSTASH_REDIS_REST_URL"], os.environ["UPSTASH_REDIS_REST_TOKEN"])
        try:
            raw = upstash.get("panel:snapshot")
        except Exception:
            self._send_json(502, {"error": "No se pudo cargar el panel, reintentar"})
            return

        if not raw:
            self._send_json(502, {"error": "No se pudo cargar el panel, reintentar"})
            return

        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(raw.encode("utf-8") if isinstance(raw, str) else json.dumps(raw).encode("utf-8"))

    def _send_json(self, status: int, payload: dict) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode("utf-8"))
```

- [ ] **Step 4: Crear `panel/vercel.json`**

```json
{
  "functions": {
    "api/*.py": { "runtime": "python3.11" }
  }
}
```

- [ ] **Step 5: Commit**

```bash
git add panel/api/login.py panel/api/snapshot.py panel/vercel.json panel/requirements.txt
git commit -m "feat: funciones serverless de login y snapshot del panel"
```

---

### Task 10: `panel/package.json` + `panel/js/metrics.js` — cumplimiento básico

**Files:**
- Create: `panel/package.json`
- Create: `panel/js/metrics.js`
- Test: `panel/js/metrics.test.js`

**Interfaces:**
- Produces: `isResuelta(instance, now = new Date()) -> boolean`, `isCumplida(instance) -> boolean`, `calcularCumplimiento(instances, now = new Date()) -> {esperadas, cumplidas, porcentaje}`

- [ ] **Step 1: Crear `panel/package.json`**

```json
{
  "name": "panel-control",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test js/"
  }
}
```

- [ ] **Step 2: Escribir el test que va a fallar**

```js
// panel/js/metrics.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { isResuelta, isCumplida, calcularCumplimiento } from "./metrics.js";

const NOW = new Date("2026-07-16T00:00:00Z");

test("isResuelta: cerrada cuenta como resuelta aunque no haya vencido", () => {
  const inst = { date_closed: "2026-07-10T00:00:00Z", due_date: "2026-07-20T00:00:00Z" };
  assert.equal(isResuelta(inst, NOW), true);
});

test("isResuelta: abierta y vencida cuenta como resuelta", () => {
  const inst = { date_closed: null, due_date: "2026-07-01T00:00:00Z" };
  assert.equal(isResuelta(inst, NOW), true);
});

test("isResuelta: abierta y no vencida NO cuenta como resuelta", () => {
  const inst = { date_closed: null, due_date: "2026-07-20T00:00:00Z" };
  assert.equal(isResuelta(inst, NOW), false);
});

test("isResuelta: sin due_date y sin cerrar NO cuenta como resuelta (caso S/necesidad)", () => {
  assert.equal(isResuelta({ date_closed: null, due_date: null }, NOW), false);
});

test("isCumplida: true solo si status_type es closed", () => {
  assert.equal(isCumplida({ status_type: "closed" }), true);
  assert.equal(isCumplida({ status_type: "open" }), false);
  assert.equal(isCumplida({ status_type: "custom" }), false);
});

test("calcularCumplimiento: pondera por instancias resueltas", () => {
  const instances = [
    { status_type: "closed", date_closed: "2026-07-10T00:00:00Z", due_date: "2026-07-10T23:59:00Z" },
    { status_type: "open", date_closed: null, due_date: "2026-07-01T00:00:00Z" },
    { status_type: "open", date_closed: null, due_date: "2026-07-20T00:00:00Z" }, // no resuelta, se excluye
  ];
  const result = calcularCumplimiento(instances, NOW);
  assert.deepEqual(result, { esperadas: 2, cumplidas: 1, porcentaje: 50 });
});

test("calcularCumplimiento: sin instancias resueltas devuelve porcentaje null", () => {
  const instances = [{ status_type: "open", date_closed: null, due_date: "2026-07-20T00:00:00Z" }];
  assert.deepEqual(calcularCumplimiento(instances, NOW), { esperadas: 0, cumplidas: 0, porcentaje: null });
});
```

- [ ] **Step 3: Correr el test y confirmar que falla**

Run: `cd panel && npm test`
Expected: FAIL con `Cannot find module './metrics.js'`

- [ ] **Step 4: Implementar `panel/js/metrics.js`**

```js
// panel/js/metrics.js

export function isResuelta(instance, now = new Date()) {
  if (instance.date_closed) return true;
  if (!instance.due_date) return false;
  return new Date(instance.due_date) <= now;
}

export function isCumplida(instance) {
  return instance.status_type === "closed";
}

export function calcularCumplimiento(instances, now = new Date()) {
  const resueltas = instances.filter((i) => isResuelta(i, now));
  const cumplidas = resueltas.filter(isCumplida);
  return {
    esperadas: resueltas.length,
    cumplidas: cumplidas.length,
    porcentaje: resueltas.length === 0 ? null : Math.round((cumplidas.length / resueltas.length) * 100),
  };
}
```

- [ ] **Step 5: Correr el test y confirmar que pasa**

Run: `cd panel && npm test`
Expected: 7 tests, todos PASS

- [ ] **Step 6: Commit**

```bash
git add panel/package.json panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: formula base de cumplimiento (isResuelta/isCumplida/calcularCumplimiento)"
```

---

### Task 11: `panel/js/metrics.js` — agrupación y clasificación

**Files:**
- Modify: `panel/js/metrics.js`
- Modify: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: `calcularCumplimiento` (Task 10)
- Produces: `agruparYCalcular(instances, campo, now = new Date()) -> Array<{[campo]: valor, esperadas, cumplidas, porcentaje}>`, `clasificar(porcentaje: number | null) -> "sin_datos" | "bajo" | "medio" | "alto"`

- [ ] **Step 1: Escribir los tests que van a fallar**

```js
// agregar a panel/js/metrics.test.js
import { agruparYCalcular, clasificar } from "./metrics.js";

test("agruparYCalcular: agrupa por el campo dado y calcula % por grupo", () => {
  const instances = [
    { area: "TESORERÍA", status_type: "closed", date_closed: "2026-07-10T00:00:00Z", due_date: "2026-07-10T23:59:00Z" },
    { area: "TESORERÍA", status_type: "open", date_closed: null, due_date: "2026-07-01T00:00:00Z" },
    { area: "LOGÍSTICA", status_type: "closed", date_closed: "2026-07-05T00:00:00Z", due_date: "2026-07-05T23:59:00Z" },
  ];
  const result = agruparYCalcular(instances, "area", NOW);
  assert.deepEqual(result.find((r) => r.area === "TESORERÍA"), { area: "TESORERÍA", esperadas: 2, cumplidas: 1, porcentaje: 50 });
  assert.deepEqual(result.find((r) => r.area === "LOGÍSTICA"), { area: "LOGÍSTICA", esperadas: 1, cumplidas: 1, porcentaje: 100 });
});

test("clasificar: bordes exactos de los umbrales", () => {
  assert.equal(clasificar(0), "bajo");
  assert.equal(clasificar(49), "bajo");
  assert.equal(clasificar(50), "medio");
  assert.equal(clasificar(79), "medio");
  assert.equal(clasificar(80), "alto");
  assert.equal(clasificar(100), "alto");
  assert.equal(clasificar(null), "sin_datos");
});
```

- [ ] **Step 2: Correr los tests y confirmar que fallan**

Run: `cd panel && npm test`
Expected: FAIL — `agruparYCalcular`/`clasificar` no existen todavía.

- [ ] **Step 3: Implementar**

```js
// agregar a panel/js/metrics.js
export function agruparYCalcular(instances, campo, now = new Date()) {
  const grupos = new Map();
  for (const inst of instances) {
    const key = inst[campo];
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(inst);
  }
  return Array.from(grupos.entries()).map(([key, group]) => ({
    [campo]: key,
    ...calcularCumplimiento(group, now),
  }));
}

export function clasificar(porcentaje) {
  if (porcentaje === null) return "sin_datos";
  if (porcentaje < 50) return "bajo";
  if (porcentaje < 80) return "medio";
  return "alto";
}
```

- [ ] **Step 4: Correr los tests y confirmar que pasan**

Run: `cd panel && npm test`
Expected: 9 tests, todos PASS

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: agrupacion y clasificacion bajo/medio/alto"
```

---

### Task 12: `panel/js/metrics.js` — filtrado por ventana (mes/año) según frecuencia

**Files:**
- Modify: `panel/js/metrics.js`
- Modify: `panel/js/metrics.test.js`

**Interfaces:**
- Produces: `frecuenciasParaVentana(ventana: "mes" | "anio") -> string[]`, `filtrarInstanciasParaVentana(instances, {ventana, anio, mes}) -> Array` (`mes` es 1-12; solo se usa cuando `ventana === "mes"`).

- [ ] **Step 1: Escribir los tests que van a fallar**

```js
// agregar a panel/js/metrics.test.js
import { frecuenciasParaVentana, filtrarInstanciasParaVentana } from "./metrics.js";

test("frecuenciasParaVentana: mes excluye Trimestral/Semestral/Anual", () => {
  assert.deepEqual(frecuenciasParaVentana("mes"), ["Diario", "Semanal", "Quincenal", "Mensual"]);
});

test("frecuenciasParaVentana: anio incluye Trimestral/Semestral/Anual, nunca S/necesidad", () => {
  const result = frecuenciasParaVentana("anio");
  assert.ok(result.includes("Trimestral"));
  assert.ok(result.includes("Anual"));
  assert.ok(!result.includes("S/necesidad"));
});

test("filtrarInstanciasParaVentana: ventana mes filtra por año y mes exactos", () => {
  const instances = [
    { frecuencia: "Diario", start_date: "2026-07-15T00:00:00Z" },
    { frecuencia: "Diario", start_date: "2026-06-15T00:00:00Z" },   // otro mes
    { frecuencia: "Diario", start_date: "2025-07-15T00:00:00Z" },   // otro año
    { frecuencia: "Trimestral", start_date: "2026-07-01T00:00:00Z" }, // frecuencia excluida en vista mes
  ];
  const result = filtrarInstanciasParaVentana(instances, { ventana: "mes", anio: 2026, mes: 7 });
  assert.equal(result.length, 1);
  assert.equal(result[0].start_date, "2026-07-15T00:00:00Z");
});

test("filtrarInstanciasParaVentana: ventana anio incluye todo el año sin filtrar por mes", () => {
  const instances = [
    { frecuencia: "Trimestral", start_date: "2026-01-01T00:00:00Z" },
    { frecuencia: "Trimestral", start_date: "2025-01-01T00:00:00Z" }, // otro año
  ];
  const result = filtrarInstanciasParaVentana(instances, { ventana: "anio", anio: 2026 });
  assert.equal(result.length, 1);
});

test("filtrarInstanciasParaVentana: instancia sin start_date se excluye", () => {
  const result = filtrarInstanciasParaVentana(
    [{ frecuencia: "Diario", start_date: null }], { ventana: "mes", anio: 2026, mes: 7 },
  );
  assert.equal(result.length, 0);
});
```

- [ ] **Step 2: Correr los tests y confirmar que fallan**

Run: `cd panel && npm test`
Expected: FAIL — funciones no existen.

- [ ] **Step 3: Implementar**

```js
// agregar a panel/js/metrics.js
const VENTANA_FRECUENCIAS = {
  mes: ["Diario", "Semanal", "Quincenal", "Mensual"],
  anio: ["Diario", "Semanal", "Quincenal", "Mensual", "Trimestral", "Semestral", "Anual"],
};

export function frecuenciasParaVentana(ventana) {
  return VENTANA_FRECUENCIAS[ventana];
}

export function filtrarInstanciasParaVentana(instances, { ventana, anio, mes }) {
  const frecuencias = new Set(frecuenciasParaVentana(ventana));
  return instances.filter((inst) => {
    if (!frecuencias.has(inst.frecuencia)) return false;
    if (!inst.start_date) return false;
    const start = new Date(inst.start_date);
    if (start.getUTCFullYear() !== anio) return false;
    if (ventana === "mes" && start.getUTCMonth() + 1 !== mes) return false;
    return true;
  });
}
```

- [ ] **Step 4: Correr los tests y confirmar que pasan**

Run: `cd panel && npm test`
Expected: 14 tests, todos PASS

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: filtrado de instancias por ventana mes/anio segun frecuencia"
```

---

### Task 13: `panel/js/metrics.js` — panel de baja frecuencia

**Files:**
- Modify: `panel/js/metrics.js`
- Modify: `panel/js/metrics.test.js`

**Interfaces:**
- Produces: `estadoBajaFrecuencia(instance, now = new Date()) -> "cumplida" | "vencida" | "en_plazo"`, `tareasBajaFrecuencia(instances, ventana: "mes" | "anio", now = new Date()) -> Array<{cod, nombre, due_date, estado}>`

- [ ] **Step 1: Escribir los tests que van a fallar**

```js
// agregar a panel/js/metrics.test.js
import { estadoBajaFrecuencia, tareasBajaFrecuencia } from "./metrics.js";

test("estadoBajaFrecuencia: cerrada es cumplida sin importar due_date", () => {
  assert.equal(estadoBajaFrecuencia({ status_type: "closed", due_date: "2026-01-01T00:00:00Z" }, NOW), "cumplida");
});

test("estadoBajaFrecuencia: abierta y vencida es vencida", () => {
  assert.equal(estadoBajaFrecuencia({ status_type: "open", due_date: "2026-07-01T00:00:00Z" }, NOW), "vencida");
});

test("estadoBajaFrecuencia: abierta y no vencida es en_plazo", () => {
  assert.equal(estadoBajaFrecuencia({ status_type: "open", due_date: "2026-12-31T00:00:00Z" }, NOW), "en_plazo");
});

test("estadoBajaFrecuencia: sin due_date (S/necesidad) abierta es en_plazo, nunca vencida", () => {
  assert.equal(estadoBajaFrecuencia({ status_type: "open", due_date: null }, NOW), "en_plazo");
});

test("tareasBajaFrecuencia: ventana mes incluye Trimestral/Semestral/Anual/S-necesidad, toma la instancia mas reciente por codigo", () => {
  const instances = [
    { cod: 3, nombre: "Revision anual", frecuencia: "Anual", start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 7, nombre: "Ad-hoc", frecuencia: "S/necesidad", start_date: "2026-07-01T00:00:00Z", due_date: null, status_type: "open" },
    { cod: 12, nombre: "Diaria", frecuencia: "Diario", start_date: "2026-07-15T00:00:00Z", due_date: "2026-07-15T23:59:00Z", status_type: "closed" },
  ];
  const result = tareasBajaFrecuencia(instances, "mes", NOW);
  const cods = result.map((r) => r.cod).sort();
  assert.deepEqual(cods, [3, 7]);   // la Diaria (cod 12) no aparece: no es de baja frecuencia
});

test("tareasBajaFrecuencia: ventana anio solo deja S/necesidad aparte (Trimestral/Semestral/Anual ya entran al %)", () => {
  const instances = [
    { cod: 3, nombre: "Revision anual", frecuencia: "Anual", start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 7, nombre: "Ad-hoc", frecuencia: "S/necesidad", start_date: "2026-07-01T00:00:00Z", due_date: null, status_type: "open" },
  ];
  const result = tareasBajaFrecuencia(instances, "anio", NOW);
  assert.deepEqual(result.map((r) => r.cod), [7]);
});
```

- [ ] **Step 2: Correr los tests y confirmar que fallan**

Run: `cd panel && npm test`
Expected: FAIL — funciones no existen.

- [ ] **Step 3: Implementar**

```js
// agregar a panel/js/metrics.js
export function estadoBajaFrecuencia(instance, now = new Date()) {
  if (instance.status_type === "closed") return "cumplida";
  if (instance.due_date && new Date(instance.due_date) <= now) return "vencida";
  return "en_plazo";
}

const FRECUENCIAS_BAJA_MES = new Set(["Trimestral", "Semestral", "Anual", "S/necesidad"]);
const FRECUENCIAS_BAJA_ANIO = new Set(["S/necesidad"]);

export function tareasBajaFrecuencia(instances, ventana, now = new Date()) {
  const frecuenciasIncluidas = ventana === "anio" ? FRECUENCIAS_BAJA_ANIO : FRECUENCIAS_BAJA_MES;
  const relevantes = instances.filter((inst) => frecuenciasIncluidas.has(inst.frecuencia));

  const porCodigo = new Map();
  for (const inst of relevantes) {
    const actual = porCodigo.get(inst.cod);
    if (!actual || new Date(inst.start_date) > new Date(actual.start_date)) {
      porCodigo.set(inst.cod, inst);
    }
  }

  return Array.from(porCodigo.values()).map((inst) => ({
    cod: inst.cod,
    nombre: inst.nombre,
    due_date: inst.due_date,
    estado: estadoBajaFrecuencia(inst, now),
  }));
}
```

- [ ] **Step 4: Correr los tests y confirmar que pasan**

Run: `cd panel && npm test`
Expected: 20 tests, todos PASS

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: estado y listado de tareas de baja frecuencia"
```

---

### Task 14: `panel/js/metrics.js` — anomalías

**Files:**
- Modify: `panel/js/metrics.js`
- Modify: `panel/js/metrics.test.js`

**Interfaces:**
- Produces: `anomaliasDe(instances) -> Array<instance & {criterio, evidencia}>`, `rankingAnomalias(anomalias, campo: string, labelField?: string) -> Array<{[campo]: valor, [labelField]?: valor, count}>` (ordenado de mayor a menor `count`).

- [ ] **Step 1: Escribir los tests que van a fallar**

```js
// agregar a panel/js/metrics.test.js
import { anomaliasDe, rankingAnomalias } from "./metrics.js";

test("anomaliasDe: solo items resueltos y distintos de 'Sin anomalias'", () => {
  const instances = [
    {
      cod: 12, nombre: "Arqueo", area: "TESORERÍA",
      criterios: [
        { criterio: "Faltante", resuelto: true, evidencia: 3 },
        { criterio: "Sin anomalías", resuelto: false, evidencia: null },
        { criterio: "Sobrante", resuelto: false, evidencia: null },
      ],
    },
  ];
  const result = anomaliasDe(instances);
  assert.equal(result.length, 1);
  assert.equal(result[0].criterio, "Faltante");
  assert.equal(result[0].evidencia, 3);
  assert.equal(result[0].cod, 12);   // conserva los datos de la instancia original
});

test("anomaliasDe: 'Sin anomalias' resuelto NO cuenta como anomalia", () => {
  const instances = [{ cod: 1, criterios: [{ criterio: "Sin anomalías", resuelto: true, evidencia: null }] }];
  assert.deepEqual(anomaliasDe(instances), []);
});

test("rankingAnomalias: cuenta y ordena de mayor a menor", () => {
  const anomalias = [
    { area: "TESORERÍA" }, { area: "TESORERÍA" }, { area: "LOGÍSTICA" },
  ];
  const result = rankingAnomalias(anomalias, "area");
  assert.deepEqual(result, [{ area: "TESORERÍA", count: 2 }, { area: "LOGÍSTICA", count: 1 }]);
});

test("rankingAnomalias: labelField opcional para conservar un texto legible junto a la clave", () => {
  const anomalias = [{ cod: 12, nombre: "Arqueo de caja" }, { cod: 12, nombre: "Arqueo de caja" }];
  const result = rankingAnomalias(anomalias, "cod", "nombre");
  assert.deepEqual(result, [{ cod: 12, nombre: "Arqueo de caja", count: 2 }]);
});
```

- [ ] **Step 2: Correr los tests y confirmar que fallan**

Run: `cd panel && npm test`
Expected: FAIL — funciones no existen.

- [ ] **Step 3: Implementar**

```js
// agregar a panel/js/metrics.js
export function anomaliasDe(instances) {
  const anomalias = [];
  for (const inst of instances) {
    for (const c of inst.criterios || []) {
      if (c.resuelto && c.criterio !== "Sin anomalías") {
        anomalias.push({ ...inst, criterio: c.criterio, evidencia: c.evidencia });
      }
    }
  }
  return anomalias;
}

export function rankingAnomalias(anomalias, campo, labelField = null) {
  const conteo = new Map();
  const labels = new Map();
  for (const a of anomalias) {
    const key = a[campo];
    conteo.set(key, (conteo.get(key) || 0) + 1);
    if (labelField && !labels.has(key)) labels.set(key, a[labelField]);
  }
  return Array.from(conteo.entries())
    .map(([key, count]) => ({
      [campo]: key,
      ...(labelField ? { [labelField]: labels.get(key) } : {}),
      count,
    }))
    .sort((a, b) => b.count - a.count);
}
```

- [ ] **Step 4: Correr los tests y confirmar que pasan**

Run: `cd panel && npm test`
Expected: 24 tests, todos PASS

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: deteccion y ranking de anomalias"
```

---

### Task 15: `panel/index.html` + `panel/styles.css` + login/fetch (`panel/js/app.js`)

**Files:**
- Create: `panel/index.html`
- Create: `panel/styles.css`
- Create: `panel/js/app.js`

**Interfaces:**
- Consumes: `POST /api/login`, `GET /api/snapshot` (Task 9)
- Produces: variable de módulo `state` (empresa/sucursal/ventana/año/mes/snapshot) que las Tasks 16-18 leen y sobre la que registran sus renderers.

Sin test automático (es orquestación de DOM + fetch, cubierta por la
verificación manual del Task 19 — igual que la spec la definió como
"manual/integración", no unitaria).

- [ ] **Step 1: Crear `panel/index.html`**

```html
<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Panel de Control — Control Interno</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <div id="login-screen">
    <form id="login-form">
      <h1>Panel de Control</h1>
      <input type="password" id="login-password" placeholder="Contraseña" required />
      <button type="submit">Entrar</button>
      <p id="login-error" class="error" hidden></p>
    </form>
  </div>

  <div id="dashboard" hidden>
    <header id="global-bar">
      <select id="filtro-empresa"><option value="todas">Todas las empresas</option></select>
      <select id="filtro-sucursal"><option value="todas">Todas las sucursales</option></select>
      <select id="filtro-ventana">
        <option value="mes">Mes actual</option>
        <option value="anio">Año completo</option>
      </select>
      <input type="month" id="filtro-mes" />
      <span id="ultima-actualizacion"></span>
    </header>

    <nav id="tabs">
      <button data-tab="resumen" class="tab-active">Resumen</button>
      <button data-tab="desglose">Desglose</button>
      <button data-tab="anomalias">Anomalías</button>
    </nav>

    <main>
      <section id="tab-resumen" class="tab-panel"></section>
      <section id="tab-desglose" class="tab-panel" hidden></section>
      <section id="tab-anomalias" class="tab-panel" hidden></section>
    </main>
  </div>

  <script type="module" src="js/app.js"></script>
</body>
</html>
```

- [ ] **Step 2: Crear `panel/styles.css`**

```css
:root { color-scheme: light dark; }
body { font-family: system-ui, sans-serif; margin: 0; }
#login-screen { display: flex; align-items: center; justify-content: center; height: 100vh; }
#login-form { display: flex; flex-direction: column; gap: 0.75rem; width: 260px; }
.error { color: #c0392b; }
#global-bar { display: flex; gap: 0.75rem; align-items: center; padding: 0.75rem 1rem; flex-wrap: wrap; }
#tabs { display: flex; gap: 0.5rem; padding: 0 1rem; border-bottom: 1px solid #8888; }
#tabs button { padding: 0.5rem 1rem; border: none; background: none; cursor: pointer; font-size: 1rem; }
#tabs button.tab-active { border-bottom: 2px solid #2e7d32; font-weight: 600; }
main { padding: 1rem; }
.badge-alto, .badge-cumplida { color: #2e7d32; }
.badge-medio, .badge-en_plazo { color: #b8860b; }
.badge-bajo, .badge-vencida { color: #c0392b; }
.badge-sin_datos { color: #8888; }
table { border-collapse: collapse; width: 100%; }
th, td { padding: 0.4rem 0.6rem; border-bottom: 1px solid #8884; text-align: left; }
```

- [ ] **Step 3: Crear `panel/js/app.js`**

```js
// panel/js/app.js
import { renderResumen } from "./render.js";

const state = {
  snapshot: null,
  empresa: "todas",
  sucursal: "todas",
  ventana: "mes",
  anio: new Date().getUTCFullYear(),
  mes: new Date().getUTCMonth() + 1,
};

async function login(password) {
  const res = await fetch("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const { error } = await res.json();
    throw new Error(error || "No se pudo iniciar sesión");
  }
}

async function cargarSnapshot() {
  const res = await fetch("/api/snapshot");
  if (!res.ok) {
    const { error } = await res.json();
    throw new Error(error || "No se pudo cargar el panel, reintentar");
  }
  return res.json();
}

function poblarFiltros(instances) {
  const empresaSelect = document.getElementById("filtro-empresa");
  const sucursalSelect = document.getElementById("filtro-sucursal");
  const empresas = [...new Set(instances.map((i) => i.empresa))].sort();
  for (const e of empresas) {
    const opt = document.createElement("option");
    opt.value = e;
    opt.textContent = e;
    empresaSelect.appendChild(opt);
  }
  const sucursales = [...new Set(instances.map((i) => i.sucursal))].sort();
  for (const s of sucursales) {
    const opt = document.createElement("option");
    opt.value = s;
    opt.textContent = s;
    sucursalSelect.appendChild(opt);
  }
}

function mostrarUltimaActualizacion(generatedAt) {
  const el = document.getElementById("ultima-actualizacion");
  const minutos = Math.round((Date.now() - new Date(generatedAt).getTime()) / 60000);
  el.textContent = `Última actualización: hace ${minutos} min`;
  el.classList.toggle("error", minutos > 180);
}

function instanciasFiltradas() {
  return state.snapshot.instances.filter((i) => {
    if (state.empresa !== "todas" && i.empresa !== state.empresa) return false;
    if (state.sucursal !== "todas" && i.sucursal !== state.sucursal) return false;
    return true;
  });
}

function rerender() {
  renderResumen(document.getElementById("tab-resumen"), instanciasFiltradas(), {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
  });
}

function wireFiltros() {
  document.getElementById("filtro-empresa").addEventListener("change", (e) => {
    state.empresa = e.target.value;
    rerender();
  });
  document.getElementById("filtro-sucursal").addEventListener("change", (e) => {
    state.sucursal = e.target.value;
    rerender();
  });
  document.getElementById("filtro-ventana").addEventListener("change", (e) => {
    state.ventana = e.target.value;
    rerender();
  });
  document.getElementById("filtro-mes").addEventListener("change", (e) => {
    const [anio, mes] = e.target.value.split("-").map(Number);
    state.anio = anio;
    state.mes = mes;
    rerender();
  });
  for (const btn of document.querySelectorAll("#tabs button")) {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#tabs button").forEach((b) => b.classList.remove("tab-active"));
      btn.classList.add("tab-active");
      document.querySelectorAll(".tab-panel").forEach((p) => (p.hidden = true));
      document.getElementById(`tab-${btn.dataset.tab}`).hidden = false;
    });
  }
}

async function iniciarDashboard() {
  document.getElementById("login-screen").hidden = true;
  document.getElementById("dashboard").hidden = false;
  state.snapshot = await cargarSnapshot();
  poblarFiltros(state.snapshot.instances);
  mostrarUltimaActualizacion(state.snapshot.generated_at);
  wireFiltros();
  rerender();
}

document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errorEl = document.getElementById("login-error");
  errorEl.hidden = true;
  try {
    await login(document.getElementById("login-password").value);
    await iniciarDashboard();
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.hidden = false;
  }
});
```

- [ ] **Step 4: Verificar manualmente que carga sin errores de sintaxis**

Run: `node --check panel/js/app.js`
Expected: sin salida (sin `SyntaxError`)

- [ ] **Step 5: Commit**

```bash
git add panel/index.html panel/styles.css panel/js/app.js
git commit -m "feat: shell del panel (login, barra global, tabs) y wiring de fetch"
```

---

### Task 16: `panel/js/render.js` — pestaña Resumen

**Files:**
- Create: `panel/js/render.js`
- Modify: `panel/js/app.js` (ya importa `renderResumen`, sin cambios adicionales)

**Interfaces:**
- Consumes: `filtrarInstanciasParaVentana`, `calcularCumplimiento`, `clasificar`, `tareasBajaFrecuencia` (Tasks 12-13)
- Produces: `renderResumen(container: HTMLElement, instances: Array, {ventana, anio, mes}) -> void`

Sin test automático de DOM (ver nota del Task 15) — se verifica manualmente
en el Task 19 abriendo el panel y comparando el número contra un cálculo a
mano para al menos una tarea real, tal como define la spec.

- [ ] **Step 1: Crear `panel/js/render.js` con `renderResumen`**

```js
// panel/js/render.js
import {
  filtrarInstanciasParaVentana, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia,
} from "./metrics.js";

export function renderResumen(container, instances, { ventana, anio, mes }) {
  const filtradas = filtrarInstanciasParaVentana(instances, { ventana, anio, mes });
  const general = calcularCumplimiento(filtradas);
  const porCodigo = agruparYCalcular(filtradas, "cod");
  const clasificaciones = { alto: 0, medio: 0, bajo: 0 };
  for (const c of porCodigo) {
    const clase = clasificar(c.porcentaje);
    if (clase !== "sin_datos") clasificaciones[clase]++;
  }
  const bajaFrecuencia = tareasBajaFrecuencia(instances, ventana);

  container.innerHTML = `
    <div class="resumen-general">
      <p class="porcentaje-general">${general.porcentaje === null ? "Sin datos aún" : general.porcentaje + "%"}</p>
      <p>${general.cumplidas} de ${general.esperadas} instancias cumplidas</p>
    </div>
    <div class="chips">
      <span class="badge-alto">Alto: ${clasificaciones.alto}</span>
      <span class="badge-medio">Medio: ${clasificaciones.medio}</span>
      <span class="badge-bajo">Bajo: ${clasificaciones.bajo}</span>
    </div>
    <h2>Tareas de baja frecuencia</h2>
    ${bajaFrecuencia.length === 0
      ? "<p>No hay tareas para esta selección.</p>"
      : `<table><thead><tr><th>Código</th><th>Nombre</th><th>Estado</th><th>Vencimiento</th></tr></thead><tbody>
          ${bajaFrecuencia.map((t) => `
            <tr>
              <td>${t.cod}</td><td>${t.nombre}</td>
              <td class="badge-${t.estado}">${t.estado.replace("_", " ")}</td>
              <td>${t.due_date ? new Intl.DateTimeFormat("es-PY", { timeZone: "America/Asuncion" }).format(new Date(t.due_date)) : "—"}</td>
            </tr>`).join("")}
         </tbody></table>`}
  `;
}
```

- [ ] **Step 2: Verificar sintaxis**

Run: `node --check panel/js/render.js`
Expected: sin salida

- [ ] **Step 3: Commit**

```bash
git add panel/js/render.js
git commit -m "feat: render de la pestana Resumen"
```

---

### Task 17: Pestaña Desglose (toggle área/frecuencia + tabla de códigos)

**Files:**
- Modify: `panel/js/render.js`
- Modify: `panel/js/app.js`
- Modify: `panel/index.html`

**Interfaces:**
- Consumes: `agruparYCalcular`, `clasificar` (Tasks 11-12)
- Produces: `renderDesglose(container: HTMLElement, instances: Array, {ventana, anio, mes, agruparPor}) -> void`

- [ ] **Step 1: Agregar el selector de agrupación al HTML**

```html
<!-- reemplazar en panel/index.html el contenido de <section id="tab-desglose"> -->
<section id="tab-desglose" class="tab-panel" hidden>
  <label>Agrupar por:
    <select id="desglose-agrupar-por">
      <option value="area">Área de Control</option>
      <option value="frecuencia">Frecuencia</option>
    </select>
  </label>
  <div id="desglose-contenido"></div>
</section>
```

- [ ] **Step 2: Implementar `renderDesglose` en `panel/js/render.js`**

```js
// agregar a panel/js/render.js
export function renderDesglose(container, instances, { ventana, anio, mes, agruparPor }) {
  const filtradas = filtrarInstanciasParaVentana(instances, { ventana, anio, mes });
  const grupos = agruparYCalcular(filtradas, agruparPor)
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));
  const porCodigo = agruparYCalcular(filtradas, "cod")
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));

  const nombreDe = (cod) => filtradas.find((i) => i.cod === cod)?.nombre ?? "";
  const areaDe = (cod) => filtradas.find((i) => i.cod === cod)?.area ?? "";
  const frecuenciaDe = (cod) => filtradas.find((i) => i.cod === cod)?.frecuencia ?? "";

  container.innerHTML = `
    ${grupos.length === 0 ? "<p>No hay tareas para esta selección.</p>" : `
      <table><thead><tr><th>${agruparPor === "area" ? "Área de Control" : "Frecuencia"}</th><th>Esperadas</th><th>Cumplidas</th><th>%</th></tr></thead><tbody>
        ${grupos.map((g) => `
          <tr class="badge-${clasificar(g.porcentaje)}">
            <td>${g[agruparPor]}</td><td>${g.esperadas}</td><td>${g.cumplidas}</td>
            <td>${g.porcentaje === null ? "Sin datos aún" : g.porcentaje + "%"}</td>
          </tr>`).join("")}
      </tbody></table>`}
    <h3>Por Código de Tarea</h3>
    ${porCodigo.length === 0 ? "<p>No hay tareas para esta selección.</p>" : `
      <table><thead><tr><th>Código</th><th>Nombre</th><th>Área</th><th>Frecuencia</th><th>Esperadas</th><th>Cumplidas</th><th>%</th></tr></thead><tbody>
        ${porCodigo.map((c) => `
          <tr class="badge-${clasificar(c.porcentaje)}">
            <td>${c.cod}</td><td>${nombreDe(c.cod)}</td><td>${areaDe(c.cod)}</td><td>${frecuenciaDe(c.cod)}</td>
            <td>${c.esperadas}</td><td>${c.cumplidas}</td>
            <td>${c.porcentaje === null ? "Sin datos aún" : c.porcentaje + "%"}</td>
          </tr>`).join("")}
      </tbody></table>`}
  `;
}
```

- [ ] **Step 3: Wirear en `panel/js/app.js`**

```js
// en panel/js/app.js: reemplazar el import y agregar wiring

// reemplazar la primera linea:
import { renderResumen, renderDesglose } from "./render.js";

// reemplazar la funcion rerender() completa por:
function rerender() {
  const filtradas = instanciasFiltradas();
  renderResumen(document.getElementById("tab-resumen"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
  });
  renderDesglose(document.getElementById("tab-desglose"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
    agruparPor: document.getElementById("desglose-agrupar-por").value,
  });
}

// agregar dentro de wireFiltros():
document.getElementById("desglose-agrupar-por").addEventListener("change", rerender);
```

- [ ] **Step 4: Verificar sintaxis**

Run: `node --check panel/js/render.js && node --check panel/js/app.js`
Expected: sin salida

- [ ] **Step 5: Commit**

```bash
git add panel/index.html panel/js/render.js panel/js/app.js
git commit -m "feat: render de la pestana Desglose (area/frecuencia + tabla de codigos)"
```

---

### Task 18: Pestaña Anomalías (rankings + tabla de detalle)

**Files:**
- Modify: `panel/js/render.js`
- Modify: `panel/js/app.js`

**Interfaces:**
- Consumes: `anomaliasDe`, `rankingAnomalias` (Task 14)
- Produces: `renderAnomalias(container: HTMLElement, instances: Array) -> void`

- [ ] **Step 1: Implementar `renderAnomalias` en `panel/js/render.js`**

Primero, editar el import que ya existe al principio del archivo (del Task
16) para que incluya `anomaliasDe` y `rankingAnomalias`:

```js
// reemplazar el import de panel/js/render.js por:
import {
  filtrarInstanciasParaVentana, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias,
} from "./metrics.js";
```

Después, agregar al final del archivo:

```js
// agregar a panel/js/render.js
function tablaRanking(titulo, ranking, campo, labelField) {
  if (ranking.length === 0) return `<h3>${titulo}</h3><p>No hay anomalías para esta selección.</p>`;
  return `
    <h3>${titulo}</h3>
    <table><thead><tr><th>${labelField ? "Nombre" : campo}</th><th>Anomalías</th></tr></thead><tbody>
      ${ranking.map((r) => `<tr><td>${labelField ? r[labelField] : r[campo]}</td><td>${r.count}</td></tr>`).join("")}
    </tbody></table>`;
}

export function renderAnomalias(container, instances) {
  const anomalias = anomaliasDe(instances);
  const porArea = rankingAnomalias(anomalias, "area");
  const porCodigo = rankingAnomalias(anomalias, "cod", "nombre");
  const porCriterio = rankingAnomalias(anomalias, "criterio");

  container.innerHTML = `
    <div class="rankings">
      ${tablaRanking("Por Área de Control", porArea, "area")}
      ${tablaRanking("Por Código de Tarea", porCodigo, "cod", "nombre")}
      ${tablaRanking("Por Criterio", porCriterio, "criterio")}
    </div>
    <h3>Detalle</h3>
    ${anomalias.length === 0 ? "<p>No hay anomalías para esta selección.</p>" : `
      <table><thead><tr><th>Empresa</th><th>Sucursal</th><th>Código</th><th>Nombre</th><th>Período</th><th>Criterio</th><th>Evidencia</th><th>Comentario</th></tr></thead><tbody>
        ${anomalias.map((a) => `
          <tr>
            <td>${a.empresa}</td><td>${a.sucursal}</td><td>${a.cod}</td><td>${a.nombre}</td>
            <td>${a.periodo}</td><td>${a.criterio}</td><td>${a.evidencia ?? ""}</td><td>${a.comentario ?? ""}</td>
          </tr>`).join("")}
      </tbody></table>`}
  `;
}
```

- [ ] **Step 2: Wirear en `panel/js/app.js`**

```js
// en panel/js/app.js: reemplazar el import

import { renderResumen, renderDesglose, renderAnomalias } from "./render.js";

// reemplazar la funcion rerender() completa por:
function rerender() {
  const filtradas = instanciasFiltradas();
  renderResumen(document.getElementById("tab-resumen"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
  });
  renderDesglose(document.getElementById("tab-desglose"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
    agruparPor: document.getElementById("desglose-agrupar-por").value,
  });
  renderAnomalias(document.getElementById("tab-anomalias"), filtradas);
}
```

- [ ] **Step 3: Verificar sintaxis**

Run: `node --check panel/js/render.js && node --check panel/js/app.js`
Expected: sin salida

- [ ] **Step 4: Commit**

```bash
git add panel/js/render.js panel/js/app.js
git commit -m "feat: render de la pestana Anomalias (rankings + detalle)"
```

---

### Task 19: Deploy a Vercel + verificación manual end-to-end

**Files:** ninguno nuevo — configuración de Vercel + verificación en navegador.

**Interfaces:** consume todo lo construido en Tasks 1-18.

- [ ] **Step 1: Crear el proyecto en Vercel**

En `https://vercel.com` (login con GitHub), "Add New Project", importar
`josefonteina/ci-clickup`. En "Root Directory" elegir `panel`. Framework
preset: "Other" (sitio estático + funciones Python, sin build step).

- [ ] **Step 2: Cargar las variables de entorno en Vercel**

Project → Settings → Environment Variables, agregar (mismos valores del
Task 1 y del `.env` local para Upstash):
- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`
- `PANEL_PASSWORD`
- `PANEL_SESSION_SECRET`

- [ ] **Step 3: Deploy**

Disparar el deploy (automático al importar, o Deployments → Redeploy).
Confirmar que termina en verde y anotar la URL (`https://<proyecto>.vercel.app`).

- [ ] **Step 4: Verificar el login en el navegador**

Abrir la URL. Probar con una contraseña incorrecta → debe mostrar "Contraseña
incorrecta" sin recargar la página. Probar con la contraseña correcta → debe
mostrar el dashboard.

- [ ] **Step 5: Verificar que `/api/snapshot` sirve datos reales**

Confirmar que, tras loguearse, "Última actualización" muestra un valor
razonable (≤ ~30 min si el workflow del Task 7 ya corrió al menos una vez
hoy). Si da 401/502, revisar que el Task 7 haya corrido con éxito y haya
publicado en Upstash.

- [ ] **Step 6: Verificar a mano el % de al menos una tarea de cada frecuencia**

Elegir una tarea Diaria y una Mensual reales en `ci_clickup.xlsx`, contar a
mano en ClickUp cuántas instancias vencidas/cerradas tiene en el mes actual,
y comparar contra lo que muestra la pestaña Desglose → tabla de Código de
Tarea.

- [ ] **Step 7: Probar el filtro Empresa/Sucursal**

Cambiar el filtro a una empresa puntual y confirmar que las 3 pestañas se
actualizan. Si existe una sucursal sin tareas todavía, confirmar que muestra
"No hay tareas para esta selección" en vez de romperse.

- [ ] **Step 8: Chequeo responsive**

Abrir el panel desde el celular (o con las devtools en modo responsive) y
confirmar que la barra global, tabs y tablas siguen siendo usables (scroll
horizontal en las tablas si hace falta, no layout roto).

- [ ] **Step 9: Confirmar consumo de minutos de GitHub Actions tras la primera semana**

Repo → Settings → Billing and plans → Actions (o el equivalente en la
organización), y confirmar que el cron de 15 min del Task 7 no se acerca al
límite del plan. Si se acerca, ajustar el cron a cada 30 min editando
`.github/workflows/panel_snapshot.yml`.

No hay commit en este task (es verificación + configuración externa).
