# Jerarquía Contenedora + Subtareas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cambiar la jerarquía de ClickUp de `Space → Folder(sucursal) → Lista(sector) → Tarea(período)` a `Space → Folder(empresa) → Lista(sucursal) → Tarea contenedora(sector o tarea sin sector) → Subtarea(período)`, unificado para todas las empresas.

**Architecture:** Se agrega soporte de subtareas al cliente ClickUp (`parent` en `create_task`, subtareas en `get_all_tasks`). `renovar_tareas.py` resuelve/crea una tarea contenedora persistente (sin due date, sin asignado/watchers/checklist propio) por cada sector (o por cada definición de tarea sin sector), y crea las tareas de período como subtareas de esa contenedora en vez de como tareas de nivel-lista. `exportar_tareas.py` y `limpiar_tareas.py` se simplifican porque el Folder ahora es literalmente el nombre de empresa (ya no hace falta reconstruir nombres de folder).

**Tech Stack:** Python 3, pytest, `unittest.mock` (patch/MagicMock), sin llamadas reales a la API de ClickUp en tests.

## Global Constraints

- Modelo unificado para todas las empresas (APOLO IMPORT SA y NEOMARKET SA), sin ramas de comportamiento por empresa — la única diferencia es la clave de agrupación de la contenedora (sector, o código de tarea), igual que hoy distingue `_group_by_list`.
- Folder = nombre de empresa exacto, sin prefijo `PANEL` (ej. `NEOMARKET SA`, `APOLO IMPORT SA`).
- Lista = nombre de sucursal exacto, sin prefijo `PANEL` (ej. `BOX MINGA GUAZU`, `CDE`).
- Tarea contenedora = sector (si existe) o `Tarea {cod}: {nombre}` (si no hay sector) — mismo cálculo que hoy hace `list_name_for`.
- La contenedora nunca lleva due date, asignado, watchers ni checklist propio — es puramente organizativa. Se crea una sola vez y nunca se vuelve a tocar en corridas posteriores.
- Nombres de subtarea idénticos a los nombres de tarea de hoy: `Tarea {cod}: {nombre} - {periodo}`.
- La frecuencia `S/necesidad` sigue el mismo patrón de hoy (una instancia abierta a la vez), ahora como subtarea de su contenedora.
- El Space sigue siendo el compartido `CLICKUP_SPACE_NAME = "CI CONTROL INTERNO"` (ya existente, sin cambios).

## Prerrequisito (fuera de este plan, a ejecutar antes de la Tarea 1)

La corrida interrumpida de `create_tasks.py --empresa "NEOMARKET SA" ... --desde 2026-07-03` ya creó folders/listas/tareas con la estructura VIEJA (`PANEL BOX MINGA GUAZU`, `PANEL BOX SAN JOSE`) en el Space compartido. Antes de implementar el código nuevo, correr con el código YA MERGEADO (previo a este plan):

```bash
python limpiar_tareas.py --empresa "NEOMARKET SA" --excel ci_clickup.xlsx
```

Esto no es una tarea de este plan (no cambia código) — es una acción operativa sobre ClickUp en vivo, a ejecutar directamente antes de empezar la Tarea 1.

---

### Task 1: `clickup_api.py` — soporte de subtareas (`parent` y `include_subtasks`)

**Files:**
- Modify: `clickup_api.py:133-149` (`create_task`), `clickup_api.py:161-170` (`get_all_tasks`)
- Test: `tests/test_clickup_api.py`

**Interfaces:**
- Produces: `ClickUpClient.create_task(..., parent: str = None)` — si `parent` no es `None`, el payload incluye `"parent": parent`.
- Produces: `ClickUpClient.get_all_tasks(list_id: str, include_subtasks: bool = False)` — si `include_subtasks=True`, agrega `&subtasks=true` a la query; las subtareas devueltas tienen `task["parent"]` con el id de su contenedora, las tareas de nivel-lista tienen `task["parent"]` ausente o `None`.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `tests/test_clickup_api.py`:

```python
def test_create_task_sends_parent_when_provided(client):
    task_data = {"id": "subtask_1"}
    with patch('requests.Session.request', return_value=mock_response(task_data)) as mock_req:
        client.create_task(
            list_id="list_xyz",
            name="Tarea 52: Arqueo sorpresivo a cajeros - Semana 27 2026",
            assignee_ids=[111],
            start_ms=1767225600000,
            due_ms=None,
            private=True,
            custom_fields=[],
            parent="container_1",
        )
    payload = mock_req.call_args_list[0][1]["json"]
    assert payload["parent"] == "container_1"


def test_create_task_omits_parent_when_not_provided(client):
    task_data = {"id": "container_1"}
    with patch('requests.Session.request', return_value=mock_response(task_data)) as mock_req:
        client.create_task(
            list_id="list_xyz",
            name="TESORERIA",
            assignee_ids=[],
            start_ms=1767225600000,
            due_ms=None,
            private=True,
            custom_fields=[],
        )
    payload = mock_req.call_args_list[0][1]["json"]
    assert "parent" not in payload


def test_get_all_tasks_without_subtasks_omits_query_param(client):
    with patch('requests.Session.request', return_value=mock_response({"tasks": []})) as mock_req:
        client.get_all_tasks("list_xyz")
    url = mock_req.call_args_list[0][0][1]
    assert "subtasks=true" not in url


def test_get_all_tasks_with_subtasks_adds_query_param(client):
    with patch('requests.Session.request', return_value=mock_response({"tasks": []})) as mock_req:
        client.get_all_tasks("list_xyz", include_subtasks=True)
    url = mock_req.call_args_list[0][0][1]
    assert "subtasks=true" in url
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_clickup_api.py -k "parent or include_subtasks or with_subtasks or without_subtasks" -v`
Expected: FAIL — `test_create_task_sends_parent_when_provided` falla con `KeyError: 'parent'` (el payload no lo incluye); `test_get_all_tasks_with_subtasks_adds_query_param` falla porque `"subtasks=true"` no está en la URL.

- [ ] **Step 3: Implementar `parent` en `create_task`**

En `clickup_api.py:133-149`, reemplazar:

```python
    def create_task(self, list_id: str, name: str, assignee_ids: list,
                    start_ms: int, due_ms: int = None, private: bool = True,
                    custom_fields: list = None, description: str = "") -> str:
        payload = {
            "name": name,
            "description": description,
            "assignees": assignee_ids,
            "start_date": start_ms,
            "start_date_time": True,
            "private": private,
            "custom_fields": custom_fields or [],
            "status": "PENDIENTE",
        }
        if due_ms is not None:
            payload["due_date"] = due_ms
            payload["due_date_time"] = True
        return self._post(f"/list/{list_id}/task", payload)["id"]
```

por:

```python
    def create_task(self, list_id: str, name: str, assignee_ids: list,
                    start_ms: int, due_ms: int = None, private: bool = True,
                    custom_fields: list = None, description: str = "",
                    parent: str = None) -> str:
        payload = {
            "name": name,
            "description": description,
            "assignees": assignee_ids,
            "start_date": start_ms,
            "start_date_time": True,
            "private": private,
            "custom_fields": custom_fields or [],
            "status": "PENDIENTE",
        }
        if due_ms is not None:
            payload["due_date"] = due_ms
            payload["due_date_time"] = True
        if parent is not None:
            payload["parent"] = parent
        return self._post(f"/list/{list_id}/task", payload)["id"]
```

- [ ] **Step 4: Implementar `include_subtasks` en `get_all_tasks`**

En `clickup_api.py:161-170`, reemplazar:

```python
    def get_all_tasks(self, list_id: str) -> list:
        """Retorna todas las tareas incluyendo cerradas (COMPLETADA), paginado."""
        tasks, page = [], 0
        while True:
            batch = self._get(f"/list/{list_id}/task?include_closed=true&page={page}").get("tasks", [])
            tasks.extend(batch)
            if len(batch) < 100:
                break
            page += 1
        return tasks
```

por:

```python
    def get_all_tasks(self, list_id: str, include_subtasks: bool = False) -> list:
        """Retorna todas las tareas incluyendo cerradas (COMPLETADA), paginado.
        include_subtasks=True tambien incluye subtareas — el campo 'parent' de
        cada tarea distingue una contenedora (parent=None) de una subtarea
        (parent=id de su contenedora)."""
        tasks, page = [], 0
        subtasks_param = "&subtasks=true" if include_subtasks else ""
        while True:
            batch = self._get(f"/list/{list_id}/task?include_closed=true{subtasks_param}&page={page}").get("tasks", [])
            tasks.extend(batch)
            if len(batch) < 100:
                break
            page += 1
        return tasks
```

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_clickup_api.py -v`
Expected: PASS (todos, incluyendo los 4 nuevos)

- [ ] **Step 6: Commit**

```bash
git add clickup_api.py tests/test_clickup_api.py
git commit -m "feat: soporte de subtareas en clickup_api (parent, include_subtasks)"
```

---

### Task 2: `renovar_tareas.py` — helpers de jerarquía (`folder_name_for`, `container_name_for`, `get_or_create_container`)

**Files:**
- Modify: `renovar_tareas.py:85-94` (`folder_name_for`, `list_name_for`), agregar `get_or_create_container` cerca de esas funciones
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: `ClickUpClient.get_all_tasks(list_id)`, `ClickUpClient.create_task(...)` (de Task 1, sin `include_subtasks` acá — se busca solo entre tareas de nivel-lista, que es el comportamiento default).
- Produces: `folder_name_for(empresa: str) -> str` — devuelve `empresa` tal cual (reemplaza la firma vieja de 3 args).
- Produces: `container_name_for(group: list[dict]) -> str` — mismo cálculo que la vieja `list_name_for` (sector si existe, si no `Tarea {cod}: {nombre}`).
- Produces: `get_or_create_container(client: ClickUpClient, list_id: str, name: str) -> str` — busca por nombre exacto entre las tareas de nivel-lista; si no existe, crea una sin due date, sin asignado.

- [ ] **Step 1: Escribir los tests que fallan**

En `tests/test_renovar_tareas.py`, reemplazar la línea 4 (import) de:

```python
from renovar_tareas import checklist_item_text, _es_sin_anomalias, _group_by_list, folder_name_for, list_name_for, CUSTOM_FIELDS_DEF, RESULTADO_FIELD_NAME, build_custom_field_values, period_label, generate_periods, _crear_tarea, _run_bajo_demanda
```

por:

```python
from renovar_tareas import checklist_item_text, _es_sin_anomalias, _group_by_list, folder_name_for, container_name_for, get_or_create_container, CUSTOM_FIELDS_DEF, RESULTADO_FIELD_NAME, build_custom_field_values, period_label, generate_periods, _crear_tarea, _run_bajo_demanda
```

Reemplazar las líneas 47-67 (los tests viejos de `folder_name_for`/`list_name_for`):

```python
def test_folder_name_for_with_sector_drops_empresa_prefix():
    tareas = [{"cod": 55, "sector": "SALA VENTA"}]
    assert folder_name_for("NEOMARKET SA", "BOX MINGA GUAZU", tareas) == "PANEL BOX MINGA GUAZU"


def test_folder_name_for_without_sector_keeps_empresa_prefix():
    tareas = [{"cod": 51, "sector": ""}]
    assert folder_name_for("APOLO IMPORT SA", "CDE", tareas) == "PANEL APOLO IMPORT SA - CDE"


def test_list_name_for_with_sector_is_sector_name():
    group = [
        {"cod": 55, "nombre": "Arqueo riñoneras", "sector": "SALA VENTA"},
        {"cod": 65, "nombre": "Arqueo fondo fijo", "sector": "SALA VENTA"},
    ]
    assert list_name_for(group) == "SALA VENTA"


def test_list_name_for_without_sector_is_tarea_label():
    group = [{"cod": 51, "nombre": "Verificación de Arqueos de Tesoreria", "sector": ""}]
    assert list_name_for(group) == "Tarea 51: Verificación de Arqueos de Tesoreria"
```

por:

```python
def test_folder_name_for_is_empresa_name_directly():
    assert folder_name_for("NEOMARKET SA") == "NEOMARKET SA"
    assert folder_name_for("APOLO IMPORT SA") == "APOLO IMPORT SA"


def test_container_name_for_with_sector_is_sector_name():
    group = [
        {"cod": 55, "nombre": "Arqueo riñoneras", "sector": "SALA VENTA"},
        {"cod": 65, "nombre": "Arqueo fondo fijo", "sector": "SALA VENTA"},
    ]
    assert container_name_for(group) == "SALA VENTA"


def test_container_name_for_without_sector_is_tarea_label():
    group = [{"cod": 51, "nombre": "Verificación de Arqueos de Tesoreria", "sector": ""}]
    assert container_name_for(group) == "Tarea 51: Verificación de Arqueos de Tesoreria"


def test_get_or_create_container_reuses_existing_by_name():
    client = MagicMock()
    client.get_all_tasks.return_value = [
        {"id": "existing_container", "name": "TESORERIA"},
        {"id": "other_container", "name": "LINEA DE CAJA"},
    ]
    container_id = get_or_create_container(client, "list_xyz", "TESORERIA")
    assert container_id == "existing_container"
    client.create_task.assert_not_called()


def test_get_or_create_container_creates_when_not_found():
    client = MagicMock()
    client.get_all_tasks.return_value = []
    client.create_task.return_value = "new_container"

    container_id = get_or_create_container(client, "list_xyz", "TESORERIA")

    assert container_id == "new_container"
    client.create_task.assert_called_once()
    kwargs = client.create_task.call_args.kwargs
    assert kwargs["list_id"] == "list_xyz"
    assert kwargs["name"] == "TESORERIA"
    assert kwargs["assignee_ids"] == []
    assert kwargs["due_ms"] is None
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_renovar_tareas.py -k "folder_name_for or container_name_for or get_or_create_container" -v`
Expected: FAIL — `ImportError: cannot import name 'container_name_for'` (aún no existe; `folder_name_for`/`list_name_for` todavía tienen la firma vieja).

- [ ] **Step 3: Implementar `folder_name_for`, `container_name_for` y `get_or_create_container`**

En `renovar_tareas.py:85-94`, reemplazar:

```python
def folder_name_for(empresa: str, sucursal: str, tareas: list[dict]) -> str:
    if any(t.get("sector") for t in tareas):
        return f"PANEL {sucursal}"
    return f"PANEL {empresa} - {sucursal}"


def list_name_for(group: list[dict]) -> str:
    if group[0].get("sector"):
        return group[0]["sector"]
    return f"Tarea {group[0]['cod']}: {group[0]['nombre']}"
```

por:

```python
def folder_name_for(empresa: str) -> str:
    return empresa


def container_name_for(group: list[dict]) -> str:
    if group[0].get("sector"):
        return group[0]["sector"]
    return f"Tarea {group[0]['cod']}: {group[0]['nombre']}"


def get_or_create_container(client: ClickUpClient, list_id: str, name: str) -> str:
    """Busca una tarea contenedora por nombre exacto entre las tareas de nivel-lista
    (get_all_tasks sin include_subtasks ya excluye subtareas). Si no existe, la crea
    sin fecha de vencimiento, sin asignado ni watchers — es puramente organizativa."""
    for task in client.get_all_tasks(list_id):
        if task["name"] == name:
            return task["id"]
    now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
    return client.create_task(
        list_id=list_id,
        name=name,
        assignee_ids=[],
        start_ms=now_ms,
        due_ms=None,
        private=True,
        custom_fields=[],
        description="",
    )
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: FAIL todavía en otros tests — `create_tasks.py` sigue importando `list_name_for`, que ya no existe. Es esperado en este punto (se corrige en Task 5). Confirmar específicamente que los tests de este Task pasan:

Run: `python -m pytest tests/test_renovar_tareas.py -k "folder_name_for or container_name_for or get_or_create_container" -v`
Expected: PASS (los 5 tests nuevos)

- [ ] **Step 5: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: helpers de contenedora (folder_name_for simplificado, container_name_for, get_or_create_container)"
```

---

### Task 3: `renovar_tareas.py` — subtareas en `_crear_tarea`, `_run_bajo_demanda` y `run()`

**Files:**
- Modify: `renovar_tareas.py:287-382` (`_crear_tarea`, `_run_bajo_demanda`, `run`)
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: `ClickUpClient.create_task(..., parent=...)`, `ClickUpClient.get_all_tasks(list_id, include_subtasks=True)` (de Task 1).
- Produces: `_crear_tarea(..., parent_id: str, ...)` — pasa `parent=parent_id` a `client.create_task`.
- Produces: `_run_bajo_demanda(t, empresa, base_name, container_tasks: list, existing_names, now, client, list_id, container_id, field_ids, members, watcher_ids)` — `container_tasks` ya viene filtrado a las subtareas de esa contenedora (no de toda la lista).
- Produces: `run(tarea_def, año, desde=None, client=None, members=None, admin_id=None, list_id=None, container_id=None, field_ids=None, watcher_ids=None)` — nuevo parámetro requerido `container_id`.

- [ ] **Step 1: Escribir los tests que fallan**

En `tests/test_renovar_tareas.py`, reemplazar el test de la línea 170-197 (`test_crear_tarea_success_calls_checklist_and_watchers`):

```python
def test_crear_tarea_success_calls_checklist_and_watchers():
    t = {"criterios": ["Sobrante", "Faltante"]}
    client = MagicMock()
    client.create_task.return_value = "task_123"
    client.create_checklist.return_value = "checklist_1"

    ok = _crear_tarea(
        t, "APOLO IMPORT SA", "Tarea 82: Revision especial - 2026-07-02",
        start_ms=1767225600000, due_ms=None,
        client=client, list_id="list_xyz", parent_id="container_1", assignee_ids=[111],
        cf_values=[{"id": "f1", "value": "CAMPO"}], description="desc",
        watcher_ids=[111, 222],
    )

    assert ok is True
    client.create_task.assert_called_once_with(
        list_id="list_xyz",
        name="Tarea 82: Revision especial - 2026-07-02",
        assignee_ids=[111],
        start_ms=1767225600000,
        due_ms=None,
        private=True,
        custom_fields=[{"id": "f1", "value": "CAMPO"}],
        description="desc",
        parent="container_1",
    )
    client.create_checklist.assert_called_once_with("task_123", "CRITERIOS")
    assert client.add_checklist_item.call_count == 2
    assert client.add_watcher.call_count == 2
```

por (agrega `parent_id` y verifica que se propaga a `create_task`; los demás tests de `_crear_tarea` (`test_crear_tarea_sin_criterios_omite_checklist`, `test_crear_tarea_devuelve_false_si_falla`) agregan `parent_id="container_1"` a su llamada sin verificar el payload):

Actualizar `test_crear_tarea_sin_criterios_omite_checklist` (líneas 200-213):

```python
def test_crear_tarea_sin_criterios_omite_checklist():
    t = {"criterios": []}
    client = MagicMock()
    client.create_task.return_value = "task_123"

    ok = _crear_tarea(
        t, "APOLO IMPORT SA", "Tarea 82: Revision especial - 2026-07-02",
        start_ms=1767225600000, due_ms=None,
        client=client, list_id="list_xyz", parent_id="container_1", assignee_ids=[111],
        cf_values=[], description="desc", watcher_ids=[111],
    )

    assert ok is True
    client.create_checklist.assert_not_called()
```

Actualizar `test_crear_tarea_devuelve_false_si_falla` (líneas 216-228):

```python
def test_crear_tarea_devuelve_false_si_falla():
    t = {"criterios": []}
    client = MagicMock()
    client.create_task.side_effect = Exception("boom")

    ok = _crear_tarea(
        t, "APOLO IMPORT SA", "Tarea 82: Revision especial - 2026-07-02",
        start_ms=1767225600000, due_ms=None,
        client=client, list_id="list_xyz", parent_id="container_1", assignee_ids=[111],
        cf_values=[], description="desc", watcher_ids=[111],
    )

    assert ok is False
```

Reemplazar los 4 tests de `_run_bajo_demanda` (líneas 240-317) por:

```python
def test_run_bajo_demanda_crea_primera_instancia_si_no_hay_ninguna():
    t = _tarea_bajo_demanda()
    base_name = f"Tarea {t['cod']}: {t['nombre']}"
    now = datetime(2026, 7, 2, 10, 0, 0, tzinfo=timezone.utc)
    client = MagicMock()
    client.create_task.return_value = "task_123"

    _run_bajo_demanda(
        t, t["empresa"], base_name, container_tasks=[], existing_names=set(), now=now,
        client=client, list_id="list_xyz", container_id="container_1",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        members={"auditor@apolo.com.py": 111}, watcher_ids=[111],
    )

    client.create_task.assert_called_once()
    kwargs = client.create_task.call_args.kwargs
    assert kwargs["name"] == f"{base_name} - 2026-07-02"
    assert kwargs["due_ms"] is None
    assert kwargs["parent"] == "container_1"
    assert kwargs["start_ms"] == int(datetime(2026, 7, 2, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)


def test_run_bajo_demanda_no_crea_si_hay_instancia_abierta():
    t = _tarea_bajo_demanda()
    base_name = f"Tarea {t['cod']}: {t['nombre']}"
    now = datetime(2026, 7, 2, 10, 0, 0, tzinfo=timezone.utc)
    client = MagicMock()
    container_tasks = [{"name": f"{base_name} - 2026-06-01", "status": {"type": "open"}}]

    _run_bajo_demanda(
        t, t["empresa"], base_name, container_tasks=container_tasks,
        existing_names={f"{base_name} - 2026-06-01"},
        now=now, client=client, list_id="list_xyz", container_id="container_1",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        members={"auditor@apolo.com.py": 111}, watcher_ids=[111],
    )

    client.create_task.assert_not_called()


def test_run_bajo_demanda_crea_siguiente_si_todas_cerradas():
    t = _tarea_bajo_demanda()
    base_name = f"Tarea {t['cod']}: {t['nombre']}"
    now = datetime(2026, 7, 2, 10, 0, 0, tzinfo=timezone.utc)
    client = MagicMock()
    client.create_task.return_value = "task_456"
    container_tasks = [{"name": f"{base_name} - 2026-06-01", "status": {"type": "closed"}}]

    _run_bajo_demanda(
        t, t["empresa"], base_name, container_tasks=container_tasks,
        existing_names={f"{base_name} - 2026-06-01"},
        now=now, client=client, list_id="list_xyz", container_id="container_1",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        members={"auditor@apolo.com.py": 111}, watcher_ids=[111],
    )

    client.create_task.assert_called_once()
    assert client.create_task.call_args.kwargs["name"] == f"{base_name} - 2026-07-02"


def test_run_bajo_demanda_no_duplica_mismo_dia():
    t = _tarea_bajo_demanda()
    base_name = f"Tarea {t['cod']}: {t['nombre']}"
    now = datetime(2026, 7, 2, 10, 0, 0, tzinfo=timezone.utc)
    client = MagicMock()
    hoy_name = f"{base_name} - 2026-07-02"
    container_tasks = [{"name": hoy_name, "status": {"type": "closed"}}]

    _run_bajo_demanda(
        t, t["empresa"], base_name, container_tasks=container_tasks, existing_names={hoy_name},
        now=now, client=client, list_id="list_xyz", container_id="container_1",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        members={"auditor@apolo.com.py": 111}, watcher_ids=[111],
    )

    client.create_task.assert_not_called()


def test_run_creates_subtask_scoped_to_its_own_container_not_siblings():
    """Dos contenedoras comparten Lista (mismo sector no, pero misma lista);
    las subtareas de la contenedora B no deben contarse como 'ya existentes'
    al generar los periodos de la contenedora A."""
    t = {
        "cod": 55, "nombre": "Arqueo riñoneras", "empresa": "NEOMARKET SA",
        "tipo": "CAMPO", "area": "Finanzas", "frecuencia": "Mensual",
        "correos": [], "criterios": [],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }
    now_container_a = "container_A"
    client = MagicMock()
    client.create_task.return_value = "sub_1"
    # get_all_tasks(list_id, include_subtasks=True) devuelve tareas de AMBAS contenedoras
    client.get_all_tasks.return_value = [
        {"id": "container_A", "name": "TESORERIA", "parent": None},
        {"id": "container_B", "name": "LINEA DE CAJA", "parent": None},
        {"id": "sub_other", "name": "Tarea 55: Arqueo riñoneras - Junio 2026", "parent": "container_B"},
    ]

    run(
        tarea_def=t, año=2026, desde=datetime(2026, 6, 1, tzinfo=timezone.utc),
        client=client, members={}, admin_id=1,
        list_id="list_xyz", container_id="container_A",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        watcher_ids=[1],
    )

    # La subtarea "Junio 2026" pertenece a container_B, así que container_A
    # todavía no tiene ninguna subtarea propia -> se crea.
    client.create_task.assert_called_once()
    assert client.create_task.call_args.kwargs["parent"] == "container_A"
    client.get_all_tasks.assert_called_once_with("list_xyz", include_subtasks=True)
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: FAIL — `_crear_tarea() got an unexpected keyword argument 'parent_id'`, `_run_bajo_demanda() got an unexpected keyword argument 'container_tasks'`, `run() got an unexpected keyword argument 'container_id'`.

- [ ] **Step 3: Implementar los cambios en `_crear_tarea`, `_run_bajo_demanda` y `run`**

En `renovar_tareas.py:287-382`, reemplazar el bloque completo:

```python
def _run_bajo_demanda(t: dict, empresa: str, base_name: str, all_tasks: list,
                       existing_names: set, now: datetime,
                       client: ClickUpClient, list_id: str, field_ids: dict,
                       members: dict, watcher_ids: list) -> None:
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    print(f"\n[{now_str}] '{base_name}' [S/necesidad]")

    prefix = f"{base_name} - "
    mis_instancias = [task for task in all_tasks if task["name"].startswith(prefix)]
    if any(task["status"]["type"] != "closed" for task in mis_instancias):
        print("  [--] Ya hay una instancia abierta, no se crea otra.")
        return

    hoy = now.strftime("%Y-%m-%d")
    task_name = f"{base_name} - {hoy}"
    if task_name in existing_names:
        print(f"  [--] Ya se creó una instancia hoy ({task_name}).")
        return

    assignee_ids = [members[e] for e in t["correos"] if e in members]
    missing      = [e for e in t["correos"] if e not in members]
    if missing:
        print(f"  [WARN] Correos no encontrados: {missing}")

    cf_values   = build_custom_field_values(t, field_ids)
    description = build_doc_content(t, empresa)
    start_ms    = int(now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp() * 1000)

    ok = _crear_tarea(t, empresa, task_name, start_ms, None,
                       client, list_id, assignee_ids, cf_values, description, watcher_ids)
    print(f"  Resumen: {1 if ok else 0} creada | {0 if ok else 1} error.")


def _crear_tarea(t: dict, empresa: str, task_name: str, start_ms: int, due_ms,
                  client: ClickUpClient, list_id: str, assignee_ids: list,
                  cf_values: list, description: str, watcher_ids: list) -> bool:
    """Crea una tarea de ClickUp + checklist CRITERIOS + watchers. True si tuvo éxito."""
    try:
        task_id = client.create_task(
            list_id=list_id,
            name=task_name,
            assignee_ids=assignee_ids,
            start_ms=start_ms,
            due_ms=due_ms,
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
        return True
    except Exception as e:
        print(f"  [ERROR] {task_name}: {e}")
        return False


def run(tarea_def: dict, año: int, desde: datetime = None,
        client: ClickUpClient = None, members: dict = None,
        admin_id: int = None, list_id: str = None, field_ids: dict = None,
        watcher_ids: list = None):
    """
    Crea tareas para todos los periodos faltantes de UNA definición de tarea.
    Requiere que client/members/admin_id/list_id/field_ids ya estén listos.
    """
    if not all([client, members is not None, admin_id, list_id, field_ids]):
        raise ValueError("run() requiere client, members, admin_id, list_id y field_ids.")
    if watcher_ids is None:
        watcher_ids = [admin_id]

    t       = tarea_def
    empresa = t["empresa"]
    now     = datetime.now(timezone.utc)

    all_tasks      = client.get_all_tasks(list_id)
    existing_names = {task["name"] for task in all_tasks}

    base_name = f"Tarea {t['cod']}: {t['nombre']}"

    if t["frecuencia"] == FRECUENCIA_BAJO_DEMANDA:
        _run_bajo_demanda(t, empresa, base_name, all_tasks, existing_names, now,
                           client, list_id, field_ids, members, watcher_ids)
        return

    periods   = generate_periods(t["frecuencia"], año, now, desde=desde)

    to_create = [
        (s, e) for s, e in periods
        if f"{base_name} - {period_label(t['frecuencia'], s)}" not in existing_names
    ]

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    print(f"\n[{now_str}] '{base_name}' [{t['frecuencia']}]")
    print(f"  Periodos totales: {len(periods)} | A crear: {len(to_create)}")

    if not to_create:
        print(f"  [--] Todos los periodos ya existen.")
        return

    assignee_ids = [members[e] for e in t["correos"] if e in members]
    missing      = [e for e in t["correos"] if e not in members]
    if missing:
        print(f"  [WARN] Correos no encontrados: {missing}")

    cf_values   = build_custom_field_values(t, field_ids)
    description = build_doc_content(t, empresa)
    created = errors = 0

    for period_start, period_end in to_create:
        label     = period_label(t["frecuencia"], period_start)
        task_name = f"{base_name} - {label}"
        ok = _crear_tarea(
            t, empresa, task_name,
            start_ms=int(period_start.timestamp() * 1000),
            due_ms=int(period_end.timestamp() * 1000),
            client=client, list_id=list_id, assignee_ids=assignee_ids,
            cf_values=cf_values, description=description, watcher_ids=watcher_ids,
        )
        if ok:
            created += 1
            existing_names.add(task_name)
        else:
            errors += 1

    print(f"  Resumen: {created} creadas | {errors} errores.")
```

por:

```python
def _run_bajo_demanda(t: dict, empresa: str, base_name: str, container_tasks: list,
                       existing_names: set, now: datetime,
                       client: ClickUpClient, list_id: str, container_id: str,
                       field_ids: dict, members: dict, watcher_ids: list) -> None:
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

    assignee_ids = [members[e] for e in t["correos"] if e in members]
    missing      = [e for e in t["correos"] if e not in members]
    if missing:
        print(f"  [WARN] Correos no encontrados: {missing}")

    cf_values   = build_custom_field_values(t, field_ids)
    description = build_doc_content(t, empresa)
    start_ms    = int(now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp() * 1000)

    ok = _crear_tarea(t, empresa, task_name, start_ms, None,
                       client, list_id, container_id, assignee_ids, cf_values, description, watcher_ids)
    print(f"  Resumen: {1 if ok else 0} creada | {0 if ok else 1} error.")


def _crear_tarea(t: dict, empresa: str, task_name: str, start_ms: int, due_ms,
                  client: ClickUpClient, list_id: str, parent_id: str, assignee_ids: list,
                  cf_values: list, description: str, watcher_ids: list) -> bool:
    """Crea una subtarea de ClickUp (parent=parent_id) + checklist CRITERIOS + watchers.
    True si tuvo éxito."""
    try:
        task_id = client.create_task(
            list_id=list_id,
            name=task_name,
            assignee_ids=assignee_ids,
            start_ms=start_ms,
            due_ms=due_ms,
            private=True,
            custom_fields=cf_values,
            description=description,
            parent=parent_id,
        )
        if t.get("criterios"):
            checklist_id = client.create_checklist(task_id, "CRITERIOS")
            for criterio in t["criterios"]:
                client.add_checklist_item(task_id, checklist_id, checklist_item_text(criterio))
        for wid in watcher_ids:
            client.add_watcher(task_id, wid)
        print(f"  [OK] {task_name}")
        return True
    except Exception as e:
        print(f"  [ERROR] {task_name}: {e}")
        return False


def run(tarea_def: dict, año: int, desde: datetime = None,
        client: ClickUpClient = None, members: dict = None,
        admin_id: int = None, list_id: str = None, container_id: str = None,
        field_ids: dict = None, watcher_ids: list = None):
    """
    Crea subtareas (una por período faltante) de UNA definición de tarea,
    dentro de su tarea contenedora (container_id).
    Requiere que client/members/admin_id/list_id/container_id/field_ids ya estén listos.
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
                           client, list_id, container_id, field_ids, members, watcher_ids)
        return

    periods   = generate_periods(t["frecuencia"], año, now, desde=desde)

    to_create = [
        (s, e) for s, e in periods
        if f"{base_name} - {period_label(t['frecuencia'], s)}" not in existing_names
    ]

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    print(f"\n[{now_str}] '{base_name}' [{t['frecuencia']}]")
    print(f"  Periodos totales: {len(periods)} | A crear: {len(to_create)}")

    if not to_create:
        print(f"  [--] Todos los periodos ya existen.")
        return

    assignee_ids = [members[e] for e in t["correos"] if e in members]
    missing      = [e for e in t["correos"] if e not in members]
    if missing:
        print(f"  [WARN] Correos no encontrados: {missing}")

    cf_values   = build_custom_field_values(t, field_ids)
    description = build_doc_content(t, empresa)
    created = errors = 0

    for period_start, period_end in to_create:
        label     = period_label(t["frecuencia"], period_start)
        task_name = f"{base_name} - {label}"
        ok = _crear_tarea(
            t, empresa, task_name,
            start_ms=int(period_start.timestamp() * 1000),
            due_ms=int(period_end.timestamp() * 1000),
            client=client, list_id=list_id, parent_id=container_id, assignee_ids=assignee_ids,
            cf_values=cf_values, description=description, watcher_ids=watcher_ids,
        )
        if ok:
            created += 1
            existing_names.add(task_name)
        else:
            errors += 1

    print(f"  Resumen: {created} creadas | {errors} errores.")
```

- [ ] **Step 4: Correr los tests de este módulo y verificar cuáles pasan**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: los tests de `_crear_tarea`, `_run_bajo_demanda` y `run` (incluyendo `test_run_creates_subtask_scoped_to_its_own_container_not_siblings`) PASAN. `test_main_resolves_space_by_fixed_constant` también sigue pasando (usa `sucursal: None`, nunca llega a instanciar folder/lista/contenedora). El resto de tests de este archivo (de Task 2) también deben seguir en verde.

- [ ] **Step 5: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: renovar_tareas.py crea subtareas dentro de su contenedora (parent_id, container_id)"
```

---

### Task 4: `renovar_tareas.py` — restructurar `main()` (elimina `_setup_infra`)

**Files:**
- Modify: `renovar_tareas.py:387-464` (`_setup_infra`, `main`)
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: `folder_name_for(empresa)`, `container_name_for(group)`, `get_or_create_container(client, list_id, name)` (de Task 2), `run(..., container_id=...)` (de Task 3).
- Produces: sin funciones públicas nuevas — `main()` pasa a crear el folder una vez por empresa, la lista una vez por sucursal, y la contenedora una vez por grupo.

- [ ] **Step 1: Escribir el test que falla**

Agregar al final de `tests/test_renovar_tareas.py`:

```python
def test_main_creates_folder_once_list_once_per_sucursal_container_once_per_group(monkeypatch):
    import sys

    tareas = [
        {"cod": 55, "nombre": "Arqueo riñoneras", "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE",
         "sector": "SALA VENTA", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
        {"cod": 65, "nombre": "Arqueo fondo fijo", "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE",
         "sector": "SALA VENTA", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")
    monkeypatch.setattr(sys, "argv", [
        "renovar_tareas.py", "--empresa", "NEOMARKET SA",
        "--anio", "2026", "--excel", "dummy.xlsx",
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1}
    mock_client.get_or_create_folder.return_value = "folder_1"
    mock_client.create_list.return_value = "list_1"
    mock_client.create_custom_field.return_value = "field_1"
    mock_client.create_dropdown_field.return_value = "resultado_1"
    mock_client.get_all_tasks.return_value = [{"id": "container_1", "name": "SALA VENTA"}]

    with patch("renovar_tareas.parse_excel", return_value=tareas), \
         patch("renovar_tareas.ClickUpClient", return_value=mock_client), \
         patch("renovar_tareas.run") as mock_run:
        import renovar_tareas
        renovar_tareas.main()

    mock_client.get_or_create_folder.assert_called_once_with(mock_client.get_space_by_name.return_value, "NEOMARKET SA")
    mock_client.create_list.assert_called_once_with("folder_1", "BOX SAN JOSE")
    # ambas tareas (55 y 65) comparten sector SALA VENTA -> una sola contenedora
    assert mock_run.call_count == 2
    for call in mock_run.call_args_list:
        assert call.kwargs["container_id"] == "container_1"
        assert call.kwargs["list_id"] == "list_1"
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `python -m pytest tests/test_renovar_tareas.py::test_main_creates_folder_once_list_once_per_sucursal_container_once_per_group -v`
Expected: FAIL — `main()` todavía llama a `client.get_or_create_folder` con el nombre viejo (via `_setup_infra`) y no expone `container_id` a `run()`.

- [ ] **Step 3: Reescribir `_setup_infra`/`main`**

En `renovar_tareas.py:387-464`, reemplazar el bloque completo:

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


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Renovar tareas de Control Interno")
    parser.add_argument("--empresa",   required=True)
    parser.add_argument("--anio",      type=int, default=datetime.now().year,
                        dest="año")
    parser.add_argument("--excel",     required=True)
    parser.add_argument("--sucursal",  default=None,
                        help="Procesar solo esta sucursal (default: todas)")
    parser.add_argument("--desde",     default=None,
                        help="Fecha de inicio YYYY-MM-DD (default: 01/01/año)")
    args = parser.parse_args()

    desde = (datetime.strptime(args.desde, "%Y-%m-%d").replace(tzinfo=timezone.utc)
             if args.desde else None)

    api_key     = os.environ["CLICKUP_API_KEY"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
    admin_email     = os.environ["CLICKUP_ADMIN_EMAIL"]
    watcher_emails  = [e.strip() for e in os.environ.get("CLICKUP_WATCHER_EMAILS", admin_email).split(",") if e.strip()]

    client   = ClickUpClient(api_key)
    members  = client.get_members(team_id)
    admin_id = members.get(admin_email)
    if not admin_id:
        raise ValueError(f"Admin '{admin_email}' no encontrado en el workspace.")

    watcher_ids = []
    for email in watcher_emails:
        uid = members.get(email)
        if uid:
            watcher_ids.append(uid)
        else:
            print(f"[WARN] Watcher '{email}' no encontrado en el workspace — omitido.")
    if not watcher_ids:
        watcher_ids = [admin_id]

    all_tasks     = parse_excel(args.excel)
    empresa_tasks = [t for t in all_tasks if t["empresa"] == args.empresa]
    all_sucursales = sorted(set(t["sucursal"] for t in empresa_tasks if t.get("sucursal")))
    target = [args.sucursal] if args.sucursal else all_sucursales

    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    for sucursal in target:
        suc_tasks = [t for t in empresa_tasks if t["sucursal"] == sucursal]
        for group in _group_by_list(suc_tasks):
            list_id, field_ids = _setup_infra(client, space_id, args.empresa, sucursal, group)
            for tarea_def in group:
                run(
                    tarea_def=tarea_def,
                    año=args.año,
                    desde=desde,
                    client=client,
                    members=members,
                    admin_id=admin_id,
                    list_id=list_id,
                    field_ids=field_ids,
                    watcher_ids=watcher_ids,
                )

    print("\nListo.")
```

por:

```python
def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Renovar tareas de Control Interno")
    parser.add_argument("--empresa",   required=True)
    parser.add_argument("--anio",      type=int, default=datetime.now().year,
                        dest="año")
    parser.add_argument("--excel",     required=True)
    parser.add_argument("--sucursal",  default=None,
                        help="Procesar solo esta sucursal (default: todas)")
    parser.add_argument("--desde",     default=None,
                        help="Fecha de inicio YYYY-MM-DD (default: 01/01/año)")
    args = parser.parse_args()

    desde = (datetime.strptime(args.desde, "%Y-%m-%d").replace(tzinfo=timezone.utc)
             if args.desde else None)

    api_key     = os.environ["CLICKUP_API_KEY"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
    admin_email     = os.environ["CLICKUP_ADMIN_EMAIL"]
    watcher_emails  = [e.strip() for e in os.environ.get("CLICKUP_WATCHER_EMAILS", admin_email).split(",") if e.strip()]

    client   = ClickUpClient(api_key)
    members  = client.get_members(team_id)
    admin_id = members.get(admin_email)
    if not admin_id:
        raise ValueError(f"Admin '{admin_email}' no encontrado en el workspace.")

    watcher_ids = []
    for email in watcher_emails:
        uid = members.get(email)
        if uid:
            watcher_ids.append(uid)
        else:
            print(f"[WARN] Watcher '{email}' no encontrado en el workspace — omitido.")
    if not watcher_ids:
        watcher_ids = [admin_id]

    all_tasks     = parse_excel(args.excel)
    empresa_tasks = [t for t in all_tasks if t["empresa"] == args.empresa]
    all_sucursales = sorted(set(t["sucursal"] for t in empresa_tasks if t.get("sucursal")))
    target = [args.sucursal] if args.sucursal else all_sucursales

    space_id  = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
    folder_id = client.get_or_create_folder(space_id, folder_name_for(args.empresa))

    for sucursal in target:
        suc_tasks = [t for t in empresa_tasks if t["sucursal"] == sucursal]
        list_id   = client.create_list(folder_id, sucursal)

        field_ids = {}
        for fname, ftype in CUSTOM_FIELDS_DEF:
            field_ids[fname] = client.create_custom_field(list_id, fname, ftype)
        client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)
        client.create_list_view(list_id)

        for group in _group_by_list(suc_tasks):
            container_id = get_or_create_container(client, list_id, container_name_for(group))
            for tarea_def in group:
                run(
                    tarea_def=tarea_def,
                    año=args.año,
                    desde=desde,
                    client=client,
                    members=members,
                    admin_id=admin_id,
                    list_id=list_id,
                    container_id=container_id,
                    field_ids=field_ids,
                    watcher_ids=watcher_ids,
                )

    print("\nListo.")
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `python -m pytest tests/test_renovar_tareas.py::test_main_creates_folder_once_list_once_per_sucursal_container_once_per_group -v`
Expected: PASS

- [ ] **Step 5: Correr la suite completa de este módulo**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: PASS (todos)

- [ ] **Step 6: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "refactor: main() crea folder por empresa, lista por sucursal y contenedora por grupo"
```

---

### Task 5: `create_tasks.py` — restructurar `run()` y `dry_run()` para la jerarquía nueva

**Files:**
- Modify: `create_tasks.py:28-41` (imports), `create_tasks.py:54-101` (`dry_run`), `create_tasks.py:104-170` (`run`)
- Test: `tests/test_create_tasks.py`

**Interfaces:**
- Consumes: `folder_name_for(empresa)`, `container_name_for(group)`, `get_or_create_container(client, list_id, name)` (Task 2), `renovar_run(..., container_id=...)` (Task 3).

- [ ] **Step 1: Escribir los tests que fallan**

En `tests/test_create_tasks.py`, reemplazar `test_run_resolves_space_by_fixed_constant` (líneas 24-45) por:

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


def test_run_creates_folder_once_per_empresa_list_once_per_sucursal_container_once_per_group(monkeypatch):
    from unittest.mock import patch, MagicMock

    tareas = [
        {"cod": 55, "nombre": "Arqueo riñoneras", "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE",
         "sector": "SALA VENTA", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
        {"cod": 65, "nombre": "Arqueo fondo fijo", "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE",
         "sector": "SALA VENTA", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1}
    mock_client.get_or_create_folder.return_value = "folder_1"
    mock_client.create_list.return_value = "list_1"
    mock_client.create_custom_field.return_value = "field_1"
    mock_client.create_dropdown_field.return_value = "resultado_1"
    mock_client.get_all_tasks.return_value = [{"id": "container_1", "name": "SALA VENTA"}]

    with patch("create_tasks.parse_excel", return_value=tareas), \
         patch("create_tasks.ClickUpClient", return_value=mock_client), \
         patch("create_tasks.renovar_run") as mock_renovar_run:
        create_tasks.run("NEOMARKET SA", 2026, "dummy.xlsx")

    mock_client.get_or_create_folder.assert_called_once_with(mock_client.get_space_by_name.return_value, "NEOMARKET SA")
    mock_client.create_list.assert_called_once_with("folder_1", "BOX SAN JOSE")
    assert mock_renovar_run.call_count == 2
    for call in mock_renovar_run.call_args_list:
        assert call.kwargs["container_id"] == "container_1"
        assert call.kwargs["list_id"] == "list_1"
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_create_tasks.py -v`
Expected: `test_run_creates_folder_once_per_empresa_list_once_per_sucursal_container_once_per_group` FAIL — `create_tasks.py` todavía importa `list_name_for` (ya no existe) y llama a `folder_name_for` con 3 argumentos.

- [ ] **Step 3: Actualizar imports**

En `create_tasks.py:30-41`, reemplazar:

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

por:

```python
from renovar_tareas import (
    CLICKUP_SPACE_NAME,
    CUSTOM_FIELDS_DEF,
    _group_by_list,
    folder_name_for,
    container_name_for,
    get_or_create_container,
    RESULTADO_FIELD_NAME,
    RESULTADO_OPTIONS,
    generate_periods,
    period_label,
    run as renovar_run,
)
```

- [ ] **Step 4: Reescribir `dry_run`**

En `create_tasks.py:54-101`, reemplazar la función completa:

```python
def dry_run(empresa: str, año: int, excel_path: str,
            sucursal: str = None, desde: datetime = None):
    tasks = parse_excel(excel_path)
    empresa_tasks = [t for t in tasks if t["empresa"] == empresa]
    if not empresa_tasks:
        print(f"No hay tareas para '{empresa}' en el Excel.")
        return

    sucursales = _get_sucursales(empresa, excel_path)
    target = [sucursal] if sucursal else sucursales

    now = datetime.now(timezone.utc)
    total_periodos = 0

    for s in target:
        s_tasks = [t for t in empresa_tasks if t["sucursal"] == s]
        folder_name = folder_name_for(empresa, s, s_tasks)
        groups = _group_by_list(s_tasks)
        print(f"\n[DRY RUN] Folder: {folder_name} | {len(groups)} listas a crear\n")

        for group in groups:
            list_label = list_name_for(group)
            print(f"  Lista: {list_label}")
            for t in group:
                base_name = f"Tarea {t['cod']}: {t['nombre']}"
                if t["frecuencia"] == "S/necesidad":
                    print(f"    {base_name}")
                    print(f"    Frecuencia : S/necesidad — no genera periodos fijos.")
                    print(f"    (se crea una instancia la primera vez; una nueva cada vez que la anterior se cierra)")
                    print(f"    Criterios  : {len(t['criterios'])} ({', '.join(t['criterios'][:3])}{'...' if len(t['criterios']) > 3 else ''})")
                    print(f"    Responsables: {', '.join(t['correos'])}")
                    print()
                    continue
                periods   = generate_periods(t["frecuencia"], año, now, desde=desde)
                labels    = [period_label(t["frecuencia"], ps) for ps, _ in periods]

                total_periodos += len(periods)
                print(f"    {base_name}")
                print(f"    Frecuencia : {t['frecuencia']} | Periodos a crear: {len(periods)}")
                preview = labels[:6]
                suffix  = f" ... (+{len(labels)-6} mas)" if len(labels) > 6 else ""
                print(f"    Periodos   : {', '.join(preview)}{suffix}")
                print(f"    Criterios  : {len(t['criterios'])} ({', '.join(t['criterios'][:3])}{'...' if len(t['criterios']) > 3 else ''})")
                print(f"    Responsables: {', '.join(t['correos'])}")
                print()

    print(f"  Total tareas a crear: {total_periodos}")
    print("  (Ejecutar sin --dry-run para crear en ClickUp)")
```

por:

```python
def dry_run(empresa: str, año: int, excel_path: str,
            sucursal: str = None, desde: datetime = None):
    tasks = parse_excel(excel_path)
    empresa_tasks = [t for t in tasks if t["empresa"] == empresa]
    if not empresa_tasks:
        print(f"No hay tareas para '{empresa}' en el Excel.")
        return

    sucursales = _get_sucursales(empresa, excel_path)
    target = [sucursal] if sucursal else sucursales

    now = datetime.now(timezone.utc)
    total_periodos = 0

    folder_name = folder_name_for(empresa)
    print(f"\n[DRY RUN] Folder: {folder_name}\n")

    for s in target:
        s_tasks = [t for t in empresa_tasks if t["sucursal"] == s]
        groups  = _group_by_list(s_tasks)
        print(f"  Lista: {s} | {len(groups)} tareas contenedoras a crear\n")

        for group in groups:
            container_label = container_name_for(group)
            print(f"    Contenedora: {container_label}")
            for t in group:
                base_name = f"Tarea {t['cod']}: {t['nombre']}"
                if t["frecuencia"] == "S/necesidad":
                    print(f"      {base_name}")
                    print(f"      Frecuencia : S/necesidad — no genera periodos fijos.")
                    print(f"      (se crea una instancia la primera vez; una nueva cada vez que la anterior se cierra)")
                    print(f"      Criterios  : {len(t['criterios'])} ({', '.join(t['criterios'][:3])}{'...' if len(t['criterios']) > 3 else ''})")
                    print(f"      Responsables: {', '.join(t['correos'])}")
                    print()
                    continue
                periods   = generate_periods(t["frecuencia"], año, now, desde=desde)
                labels    = [period_label(t["frecuencia"], ps) for ps, _ in periods]

                total_periodos += len(periods)
                print(f"      {base_name}")
                print(f"      Frecuencia : {t['frecuencia']} | Periodos a crear: {len(periods)}")
                preview = labels[:6]
                suffix  = f" ... (+{len(labels)-6} mas)" if len(labels) > 6 else ""
                print(f"      Periodos   : {', '.join(preview)}{suffix}")
                print(f"      Criterios  : {len(t['criterios'])} ({', '.join(t['criterios'][:3])}{'...' if len(t['criterios']) > 3 else ''})")
                print(f"      Responsables: {', '.join(t['correos'])}")
                print()

    print(f"  Total tareas a crear: {total_periodos}")
    print("  (Ejecutar sin --dry-run para crear en ClickUp)")
```

- [ ] **Step 5: Reescribir `run`**

En `create_tasks.py:104-170`, reemplazar la función completa:

```python
def run(empresa: str, año: int, excel_path: str,
        sucursal: str = None, desde: datetime = None,
        delete_old: bool = True):
    api_key     = os.environ["CLICKUP_API_KEY"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
    admin_email    = os.environ["CLICKUP_ADMIN_EMAIL"]
    watcher_emails = [e.strip() for e in os.environ.get("CLICKUP_WATCHER_EMAILS", admin_email).split(",") if e.strip()]

    client   = ClickUpClient(api_key)
    members  = client.get_members(team_id)
    admin_id = members.get(admin_email)
    if not admin_id:
        raise ValueError(f"Admin '{admin_email}' no encontrado en el workspace.")

    watcher_ids = []
    for email in watcher_emails:
        uid = members.get(email)
        if uid:
            watcher_ids.append(uid)
        else:
            print(f"[WARN] Watcher '{email}' no encontrado en el workspace — omitido.")
    if not watcher_ids:
        watcher_ids = [admin_id]

    all_tasks     = parse_excel(excel_path)
    empresa_tasks = [t for t in all_tasks if t["empresa"] == empresa]

    sucursales = _get_sucursales(empresa, excel_path)
    target     = [sucursal] if sucursal else sucursales

    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    for s in target:
        suc_tasks = [t for t in empresa_tasks if t["sucursal"] == s]
        folder_name = folder_name_for(empresa, s, suc_tasks)
        print(f"\nObteniendo/creando folder '{folder_name}'...")
        folder_id = client.get_or_create_folder(space_id, folder_name)

        for group in _group_by_list(suc_tasks):
            list_name = list_name_for(group)
            print(f"\n  Creando lista '{list_name}'...")
            list_id = client.create_list(folder_id, list_name)

            print("  Creando campos personalizados...")
            field_ids = {}
            for fname, ftype in CUSTOM_FIELDS_DEF:
                field_ids[fname] = client.create_custom_field(list_id, fname, ftype)

            print(f"  Creando campo '{RESULTADO_FIELD_NAME}'...")
            resultado_id = client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)

            print("  Creando/actualizando vista 'Vista CI'...")
            client.create_list_view(list_id, custom_field_ids=[resultado_id])

            for tarea_def in group:
                print("  Creando tareas por periodo...")
                renovar_run(
                    tarea_def=tarea_def,
                    año=año,
                    desde=desde,
                    client=client,
                    members=members,
                    admin_id=admin_id,
                    list_id=list_id,
                    field_ids=field_ids,
                    watcher_ids=watcher_ids,
                )
```

por:

```python
def run(empresa: str, año: int, excel_path: str,
        sucursal: str = None, desde: datetime = None,
        delete_old: bool = True):
    api_key     = os.environ["CLICKUP_API_KEY"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
    admin_email    = os.environ["CLICKUP_ADMIN_EMAIL"]
    watcher_emails = [e.strip() for e in os.environ.get("CLICKUP_WATCHER_EMAILS", admin_email).split(",") if e.strip()]

    client   = ClickUpClient(api_key)
    members  = client.get_members(team_id)
    admin_id = members.get(admin_email)
    if not admin_id:
        raise ValueError(f"Admin '{admin_email}' no encontrado en el workspace.")

    watcher_ids = []
    for email in watcher_emails:
        uid = members.get(email)
        if uid:
            watcher_ids.append(uid)
        else:
            print(f"[WARN] Watcher '{email}' no encontrado en el workspace — omitido.")
    if not watcher_ids:
        watcher_ids = [admin_id]

    all_tasks     = parse_excel(excel_path)
    empresa_tasks = [t for t in all_tasks if t["empresa"] == empresa]

    sucursales = _get_sucursales(empresa, excel_path)
    target     = [sucursal] if sucursal else sucursales

    space_id    = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
    folder_name = folder_name_for(empresa)
    print(f"\nObteniendo/creando folder '{folder_name}'...")
    folder_id = client.get_or_create_folder(space_id, folder_name)

    for s in target:
        suc_tasks = [t for t in empresa_tasks if t["sucursal"] == s]
        print(f"\n  Obteniendo/creando lista '{s}'...")
        list_id = client.create_list(folder_id, s)

        print("  Creando campos personalizados...")
        field_ids = {}
        for fname, ftype in CUSTOM_FIELDS_DEF:
            field_ids[fname] = client.create_custom_field(list_id, fname, ftype)

        print(f"  Creando campo '{RESULTADO_FIELD_NAME}'...")
        resultado_id = client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)

        print("  Creando/actualizando vista 'Vista CI'...")
        client.create_list_view(list_id, custom_field_ids=[resultado_id])

        for group in _group_by_list(suc_tasks):
            container_name = container_name_for(group)
            print(f"\n    Obteniendo/creando tarea contenedora '{container_name}'...")
            container_id = get_or_create_container(client, list_id, container_name)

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

- [ ] **Step 6: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_create_tasks.py -v`
Expected: PASS (todos, incluyendo `test_dry_run_s_necesidad_no_genera_periodos` que no depende del formato de folder/lista)

- [ ] **Step 7: Correr la suite completa para descartar regresiones**

Run: `python -m pytest tests/ -v`
Expected: PASS salvo el fallo pre-existente y no relacionado ya documentado (`test_create_list_view_returns_existing_id_without_recreating`); los tests de `exportar_tareas.py` y `limpiar_tareas.py` fallarán en este punto porque todavía importan `folder_name_for`/`build_folder_lookup`/`folders_for_empresa` con la firma vieja — se corrigen en las Tasks 6 y 7.

- [ ] **Step 8: Commit**

```bash
git add create_tasks.py tests/test_create_tasks.py
git commit -m "refactor: create_tasks.py crea folder por empresa, lista por sucursal y contenedora por grupo"
```

---

### Task 6: `exportar_tareas.py` — simplificar recorrido (Folder = empresa, subtareas via `parent`)

**Files:**
- Modify: `exportar_tareas.py:24-38` (elimina `build_folder_lookup`), `exportar_tareas.py:70-106` (`task_to_row`), `exportar_tareas.py:109-169` (imports y `export`)
- Test: `tests/test_exportar_tareas.py`

**Interfaces:**
- Consumes: `ClickUpClient.get_all_tasks(list_id, include_subtasks=True)` (Task 1).
- Produces: `task_to_row(task, empresa, sucursal, container_name, excel_lookup)` — el 4to parámetro posicional se renombra de `list_name` a `container_name` (mismo uso: llena la columna `Sector/Lista`).

- [ ] **Step 1: Escribir los tests que fallan**

En `tests/test_exportar_tareas.py`, reemplazar la línea 1 (import):

```python
from exportar_tareas import parse_checklist_item, build_folder_lookup, parse_task_name, task_to_row, _sanitize_cell, _dropdown_option_name, _format_epoch_ms
```

por:

```python
from exportar_tareas import parse_checklist_item, parse_task_name, task_to_row, _sanitize_cell, _dropdown_option_name, _format_epoch_ms
```

Eliminar los 4 tests de `build_folder_lookup` (los agregados por el plan anterior: `test_build_folder_lookup_without_sector_includes_empresa_prefix`, `test_build_folder_lookup_with_sector_excludes_empresa_prefix`, `test_build_folder_lookup_covers_multiple_empresas_in_shared_space`, `test_build_folder_lookup_ignores_rows_without_sucursal`) y el test `test_export_skips_unrecognized_folder_and_resolves_space_once` — ya no aplican (el folder ya no se reconstruye, es comparación directa).

Renombrar el parámetro `list_name` a `container_name` en TODAS las llamadas a `task_to_row` del archivo (son 5 llamadas: `test_task_to_row_extracts_fields_and_expands_checklist`, `test_task_to_row_missing_excel_lookup_leaves_fixed_fields_blank`, `test_task_to_row_without_checklist_leaves_criterio_columns_absent`, `test_task_to_row_without_assignees_gives_empty_responsable`, `test_task_to_row_no_resolved_criterios_leaves_columns_absent`) — por ejemplo:

```python
def test_task_to_row_extracts_fields_and_expands_checklist():
    row = task_to_row(
        _tarea_55_fixture(), empresa="NEOMARKET SA", sucursal="BOX SAN JOSE", container_name="SALA VENTA",
        excel_lookup=_excel_lookup_fixture(),
    )
```

(mismo patrón: reemplazar `list_name="SALA VENTA"` por `container_name="SALA VENTA"` y `list_name="Tarea 55: ..."` por `container_name="Tarea 55: ..."` en cada una de las 5 llamadas).

Agregar al final del archivo:

```python
def test_export_folder_matches_empresa_name_directly_and_splits_containers_from_subtasks(monkeypatch, tmp_path):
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
        {"id": "f_neo", "name": "NEOMARKET SA"},
        {"id": "f_unknown", "name": "OTRA EMPRESA"},
    ]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "BOX SAN JOSE"}]
    mock_client.get_all_tasks.return_value = [
        {"id": "container_1", "name": "SALA VENTA", "parent": None},
        {"id": "sub_1", "name": "Tarea 55: Arqueo - Semana 27 2026", "parent": "container_1"},
    ]
    mock_client.get_task_detail.return_value = {
        "id": "sub_1", "name": "Tarea 55: Arqueo - Semana 27 2026",
        "status": {"status": "pendiente"}, "assignees": [], "custom_fields": [], "checklists": [],
    }

    output_path = str(tmp_path / "out.csv")

    with patch("exportar_tareas.parse_excel", return_value=excel_tasks), \
         patch("exportar_tareas.ClickUpClient", return_value=mock_client):
        exportar_tareas.export("dummy.xlsx", output_path=output_path)

    mock_client.get_space_by_name.assert_called_once_with("team1", exportar_tareas.CLICKUP_SPACE_NAME)
    mock_client.get_lists.assert_called_once_with("f_neo")
    mock_client.get_all_tasks.assert_called_once_with("l1", include_subtasks=True)
    # la contenedora (container_1) no genera fila propia -- solo la subtarea
    mock_client.get_task_detail.assert_called_once_with("sub_1")

    df = pd.read_csv(output_path)
    assert len(df) == 1
    assert df.iloc[0]["Empresa"] == "NEOMARKET SA"
    assert df.iloc[0]["Sucursal"] == "BOX SAN JOSE"
    assert df.iloc[0]["Sector/Lista"] == "SALA VENTA"
```

Este test usa `pd` — agregar `import pandas as pd` al principio de `tests/test_exportar_tareas.py` si todavía no está.

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: FAIL — `ImportError` (ya no existe `build_folder_lookup`), y las llamadas a `task_to_row` con `container_name=` fallan porque el parámetro todavía se llama `list_name`.

- [ ] **Step 3: Renombrar el parámetro en `task_to_row`**

En `exportar_tareas.py:70` y `exportar_tareas.py:80`, reemplazar:

```python
def task_to_row(task: dict, empresa: str, sucursal: str, list_name: str, excel_lookup: dict) -> dict:
```

por:

```python
def task_to_row(task: dict, empresa: str, sucursal: str, container_name: str, excel_lookup: dict) -> dict:
```

y en la línea 80:

```python
        "Sector/Lista": list_name,
```

por:

```python
        "Sector/Lista": container_name,
```

- [ ] **Step 4: Eliminar `build_folder_lookup` y simplificar `export`**

En `exportar_tareas.py:24-38`, eliminar la función completa:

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

En `exportar_tareas.py:109-121` (bloque de imports), reemplazar:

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

por:

```python
import argparse
import os
import sys
from datetime import date

import pandas as pd
from dotenv import load_dotenv

from clickup_api import ClickUpClient
from excel_parser import parse_excel
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()
```

En `exportar_tareas.py:141-169` (`export`), reemplazar la función completa:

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

por:

```python
def export(excel_path: str, output_path: str = None) -> str:
    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]
    client = ClickUpClient(api_key)

    all_tasks = parse_excel(excel_path)
    excel_lookup = {(t["empresa"], t["cod"]): t for t in all_tasks}
    empresas = set(t["empresa"] for t in all_tasks if t.get("empresa"))

    print(f"\nExportando Space '{CLICKUP_SPACE_NAME}'...")
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    rows = []
    for folder in client.get_folders(space_id):
        if folder["name"] not in empresas:
            print(f"  [WARN] Folder '{folder['name']}' no reconocido en el Excel — se omite del export.")
            continue
        empresa = folder["name"]
        for lst in client.get_lists(folder["id"]):
            sucursal = lst["name"]
            all_list_tasks = client.get_all_tasks(lst["id"], include_subtasks=True)
            containers = {t["id"]: t["name"] for t in all_list_tasks if t.get("parent") is None}
            subtasks   = [t for t in all_list_tasks if t.get("parent") is not None]
            print(f"  {empresa} / {sucursal}: {len(subtasks)} tareas")
            for task_ref in subtasks:
                try:
                    task = client.get_task_detail(task_ref["id"])
                    container_name = containers.get(task_ref.get("parent"), "")
                    rows.append(task_to_row(task, empresa, sucursal, container_name, excel_lookup))
                except Exception as e:
                    print(f"    [WARN] {task_ref.get('name')}: {e}")
                    continue
```

(el resto de `export` — armado del DataFrame, columnas de criterios, `to_csv` — no cambia).

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: PASS (todos)

- [ ] **Step 6: Commit**

```bash
git add exportar_tareas.py tests/test_exportar_tareas.py
git commit -m "refactor: exportar_tareas.py simplifica recorrido (folder=empresa, subtareas via parent)"
```

---

### Task 7: `limpiar_tareas.py` — simplificar (folder = empresa, ya no necesita `--excel`)

**Files:**
- Modify: `limpiar_tareas.py` (reescritura completa)
- Test: `tests/test_limpiar_tareas.py`

**Interfaces:** ninguna nueva expuesta a otros módulos — es un script standalone.

- [ ] **Step 1: Escribir los tests que fallan**

Reemplazar el contenido completo de `tests/test_limpiar_tareas.py`:

```python
from unittest.mock import patch, MagicMock

import limpiar_tareas


def test_main_borra_solo_folder_de_la_empresa_indicada(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "NEOMARKET SA",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [
                {"id": "f_neo", "name": "NEOMARKET SA"},
                {"id": "f_apolo", "name": "APOLO IMPORT SA"},
            ]}
        return {"lists": [{"id": "l1", "name": "BOX SAN JOSE"}, {"id": "l2", "name": "BOX MINGA GUAZU"}]}

    mock_client._get.side_effect = fake_get

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client):
        limpiar_tareas.main()

    assert mock_client.delete_list.call_count == 2
    mock_client.delete_list.assert_any_call("l1")
    mock_client.delete_list.assert_any_call("l2")
    out = capsys.readouterr().out
    assert "APOLO IMPORT SA" not in out


def test_main_con_sucursal_borra_solo_esa_lista(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "NEOMARKET SA", "--sucursal", "BOX SAN JOSE",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [{"id": "f_neo", "name": "NEOMARKET SA"}]}
        return {"lists": [{"id": "l1", "name": "BOX SAN JOSE"}, {"id": "l2", "name": "BOX MINGA GUAZU"}]}

    mock_client._get.side_effect = fake_get

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client):
        limpiar_tareas.main()

    mock_client.delete_list.assert_called_once_with("l1")


def test_main_sin_folder_coincidente_no_borra_nada(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "EMPRESA INEXISTENTE",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client._get.return_value = {"folders": [{"id": "f_neo", "name": "NEOMARKET SA"}]}

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client):
        limpiar_tareas.main()

    mock_client.delete_list.assert_not_called()
    out = capsys.readouterr().out
    assert "No se encontraron folders" in out
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_limpiar_tareas.py -v`
Expected: FAIL — `main()` sigue requiriendo `--excel` (`SystemExit` por argparse) y filtra folders por `folders_for_empresa` en vez de comparación directa.

- [ ] **Step 3: Reescribir `limpiar_tareas.py`**

Reemplazar el contenido completo del archivo por:

```python
# -*- coding: utf-8 -*-
"""
Elimina todas las listas (y sus tareas/subtareas en cascada) del folder de
una empresa, dentro del Space compartido `CI CONTROL INTERNO`. El Folder es
literalmente el nombre de la empresa, así que no hace falta leer el Excel
para saber qué folder le pertenece — es una comparación directa de nombre.

Uso:
  python limpiar_tareas.py --empresa "APOLO IMPORT SA"
  python limpiar_tareas.py --empresa "APOLO IMPORT SA" --sucursal CDE
"""

import argparse
import os
from dotenv import load_dotenv
from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--empresa",  required=True)
    parser.add_argument("--sucursal", default=None)
    args = parser.parse_args()

    api_key  = os.environ["CLICKUP_API_KEY"]
    team_id  = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
    folders  = client._get(f"/space/{space_id}/folder")["folders"]

    target_folders = [f for f in folders if f["name"] == args.empresa]

    if not target_folders:
        print("No se encontraron folders con ese criterio.")
        return

    for folder in target_folders:
        print(f"\nFolder: {folder['name']}")
        lists = client._get(f"/folder/{folder['id']}/list").get("lists", [])
        for lst in lists:
            if args.sucursal is not None and lst["name"] != args.sucursal:
                continue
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
Expected: PASS salvo el fallo pre-existente y no relacionado ya documentado (`test_create_list_view_returns_existing_id_without_recreating`)

- [ ] **Step 6: Commit**

```bash
git add limpiar_tareas.py tests/test_limpiar_tareas.py
git commit -m "refactor: limpiar_tareas.py simplifica filtro de folder (empresa directa, sin --excel)"
```

---

### Task 8: Documentar la jerarquía nueva en `CLAUDE.md`

**Files:**
- Modify: `CLAUDE.md`

**Interfaces:** N/A (solo documentación).

- [ ] **Step 1: Actualizar la sección "Estado actual en ClickUp"**

Reemplazar el bloque completo (desde `## Estado actual en ClickUp` hasta la línea `Statuses: **PENDIENTE** (open) → **EN EJECUCIÓN** (custom) → **EJECUTADO** (closed)`) por:

```markdown
## Estado actual en ClickUp

**Space único `CI CONTROL INTERNO`:** todas las empresas del Excel comparten este Space (resuelto por nombre fijo vía la constante `CLICKUP_SPACE_NAME` en `renovar_tareas.py`). Dentro del Space, la jerarquía es:

```
Folder = {EMPRESA}            "NEOMARKET SA", "APOLO IMPORT SA" (sin prefijo "PANEL")
  └─ Lista = {SUCURSAL}         "BOX MINGA GUAZU", "CDE" (sin prefijo "PANEL")
      └─ Tarea contenedora = {SECTOR} o "Tarea {cod}: {nombre}"
          │   (sin due date, nunca se cierra ni se actualiza tras crearse;
          │    sin asignado, watchers ni checklist propio — puramente organizativa)
          └─ Subtarea = "Tarea {cod}: {nombre} - {periodo}"
                  (asignado, checklist CRITERIOS, campos personalizados, watchers)
```

- Empresas con SECTOR en el Excel (hoy NEOMARKET SA): la contenedora es el sector; varias definiciones de tarea comparten esa misma contenedora (ver "Estructura por sector" abajo).
- Empresas sin SECTOR (hoy APOLO IMPORT SA): cada definición de tarea es su propia contenedora exclusiva.
- ⚠️ Riesgo aceptado: los nombres de sucursal/sector no llevan prefijo de empresa — si dos empresas tuvieran una sucursal con el mismo nombre, no colisionarían entre sí porque ahora cada una vive en su propio Folder (a diferencia del modelo anterior a este cambio).
- ⚠️ `gtecontrolinterno@apolo.com.py` no tiene acceso al Space `CI CONTROL INTERNO` — falla al intentar agregarlo como watcher (400 "must have access to all lists"). Las subtareas nuevas de todas las empresas quedan con `controlinternoauditorcampo9@apolo.com.py` como único watcher hasta que se le dé acceso al Space.

**Spaces legacy (sin uso, sin datos migrados):** `APOLO IMPORT SA` (Space `90176219637`), `NEOMARKET SA` (Space `90176217379`) y `CONTROL INTERNO` (Space `90176162847`). Ninguno recibe tareas nuevas.

Statuses: **PENDIENTE** (open) → **EN EJECUCIÓN** (custom) → **EJECUTADO** (closed)
```

- [ ] **Step 2: Actualizar "Estructura de cada tarea" para aclarar que describe la SUBTAREA**

Reemplazar la línea de encabezado:

```markdown
## Estructura de cada tarea
```

por:

```markdown
## Estructura de cada subtarea (tarea de período)

Todo lo de esta sección aplica a la SUBTAREA (el período de auditoría), no a la tarea contenedora — la contenedora no tiene nombre-con-período, campos personalizados, checklist, asignado ni watchers propios.
```

- [ ] **Step 3: Actualizar "Estructura por sector (NEOMARKET SA)"**

Reemplazar el primer párrafo de esa sección:

```markdown
Cuando el Excel trae columna `SECTOR` para una fila, la jerarquía cambia: en vez de una lista por tarea, varias definiciones de tarea que comparten sector quedan en una sola lista nombrada como el sector (ej. `SALA VENTA` agrupa Tarea 55, 65 y 130). El folder pasa a ser `PANEL {SUCURSAL}` (sin prefijo de empresa). Decisión 100% por datos (`tarea_def["sector"]` no vacío), nunca por nombre de empresa — si APOLO IMPORT SA agregara SECTOR a su Excel, se agruparía igual sin tocar código.
```

por:

```markdown
Cuando el Excel trae columna `SECTOR` para una fila, varias definiciones de tarea que comparten sector quedan bajo la misma tarea contenedora (ej. la contenedora `SALA VENTA` agrupa las subtareas de Tarea 55, 65 y 130). Decisión 100% por datos (`tarea_def["sector"]` no vacío), nunca por nombre de empresa — si APOLO IMPORT SA agregara SECTOR a su Excel, se agruparía igual sin tocar código.
```

Y reemplazar la mención de "checklists ... nunca se filtran a tareas hermanas de la misma lista" para que diga "de la misma contenedora" en vez de "de la misma lista", ya que ahora conviven varias contenedoras en una misma Lista:

Buscar:
```markdown
Por eso viven en un checklist creado por tarea (ver arriba, "Checklist CRITERIOS") — los checklists de ClickUp son exclusivos de la tarea que los contiene, nunca se filtran a tareas hermanas de la misma lista.
```

Reemplazar por:
```markdown
Por eso viven en un checklist creado por subtarea (ver arriba, "Checklist CRITERIOS") — los checklists de ClickUp son exclusivos de la tarea que los contiene, nunca se filtran a tareas hermanas de la misma contenedora.
```

- [ ] **Step 4: Actualizar los ejemplos de uso de `limpiar_tareas.py` en "Cómo ejecutar"**

`limpiar_tareas.py` ya no requiere `--excel` (Task 7 lo eliminó). Reemplazar:

```markdown
# Eliminar todas las tareas y listas de una empresa (útil para resetear)
python limpiar_tareas.py --empresa "APOLO IMPORT SA" --excel ci_clickup.xlsx
python limpiar_tareas.py --empresa "APOLO IMPORT SA" --excel ci_clickup.xlsx --sucursal CDE
```

por:

```markdown
# Eliminar todas las tareas y listas de una empresa (útil para resetear)
python limpiar_tareas.py --empresa "APOLO IMPORT SA"
python limpiar_tareas.py --empresa "APOLO IMPORT SA" --sucursal CDE
```

- [ ] **Step 5: Actualizar el quirk de `get_space_by_name`**

Confirmar que la línea ya dice "por nombre fijo (`CLICKUP_SPACE_NAME`...)" (quedó así del plan anterior) — no requiere cambios.

- [ ] **Step 6: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar jerarquia con tarea contenedora y subtareas"
```

## Self-Review

**Spec coverage:**
- Jerarquía Folder=empresa/Lista=sucursal/Contenedora/Subtarea → Tasks 2-5. ✓
- `parent` en `create_task`, subtareas en `get_all_tasks` → Task 1. ✓
- Contenedora vacía (sin asignado/watchers/checklist), creada una sola vez → `get_or_create_container` (Task 2), usada en Tasks 3-5. ✓
- Modelo unificado sin ramas por empresa → `container_name_for`/`_group_by_list` reutilizados sin condicionales de empresa (Task 2). ✓
- S/necesidad respeta "una instancia abierta" dentro de su contenedora → Task 3 (`_run_bajo_demanda` con `container_tasks`/`container_id`). ✓
- `exportar_tareas.py`: `Sector/Lista` desde contenedora, `Sucursal` desde Lista, folder=empresa directo → Task 6. ✓
- `limpiar_tareas.py` simplificado (folder=empresa directo, sin `--excel`) → Task 7. ✓
- Documentación actualizada → Task 8. ✓
- Limpieza de datos de prueba de NEOMARKET → Prerrequisito (antes de Task 1), ejecutado directamente, no delegado a un subagente.

**Placeholder scan:** sin TBD/TODO, código completo en cada step.

**Type consistency:** `container_id`/`parent_id` se usan consistentemente entre `renovar_tareas.py` (Tasks 2-4) y `create_tasks.py` (Task 5) — mismo nombre de parámetro `container_id` en `run()`, y `parent_id` en `_crear_tarea` (que lo pasa como `parent=` a `client.create_task`, coincidiendo con el nombre de parámetro agregado en Task 1). `folder_name_for(empresa)` y `container_name_for(group)` mantienen la misma firma en los 3 módulos que los consumen (Tasks 2, 4, 5).
