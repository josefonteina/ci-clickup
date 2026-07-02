# Frecuencia "S/necesidad" (tareas a demanda) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agregar soporte para una frecuencia `"S/necesidad"` que no sigue un calendario: mantiene una única instancia de tarea abierta en ClickUp (sin due date) y crea la siguiente automáticamente cuando la anterior se cierra, detectado en la corrida diaria existente de `renovar_tareas.py`.

**Architecture:** Las frecuencias calendario (Diario...Anual) siguen siendo puras (`generate_periods`/`period_label`, sin tocar ClickUp). `"S/necesidad"` es fundamentalmente distinta — depende del estado real de las tareas en ClickUp — así que se resuelve con una rama separada dentro de `run()` (`renovar_tareas.py`), que ya trae `all_tasks` (abiertas y cerradas) antes de decidir qué crear. Se extrae primero un helper `_crear_tarea()` (usado tanto por el loop de periodos existente como por la rama nueva) para no duplicar la lógica de creación de tarea + checklist + watchers.

**Tech Stack:** Python 3, `unittest.mock` (MagicMock/patch), pytest.

## Global Constraints

- Valor literal de frecuencia: `"S/necesidad"` (comparación exacta `==`, mismo estilo que las demás frecuencias).
- Una sola instancia abierta por vez: si existe alguna con `status["type"] != "closed"`, no se crea otra.
- Nomenclatura: `Tarea {cod}: {nombre} - {fecha de creación}` (formato `YYYY-MM-DD`), calculada directamente en `run()`, **no** a través de `period_label`/`generate_periods`.
- Sin `due_date`; `start_date` = fecha de creación.
- Idempotencia same-day: si `f"{base_name} - {hoy}"` ya está en `existing_names`, no se crea otra aunque no haya ninguna abierta.
- La detección de cierre corre en la misma corrida diaria de `renovar_tareas.py` (cron GitHub Actions 6am) — no hay webhooks, demora de hasta ~24hs es aceptada.
- `create_tasks.py::dry_run()` no toca ClickUp — no puede predecir si hay una instancia abierta para esta frecuencia.
- Sin tests de integración contra ClickUp real — convención ya usada en el resto de la suite.

---

## Task 1: `ClickUpClient.create_task` acepta `due_ms=None`

**Files:**
- Modify: `clickup_api.py:133-148` (método `create_task`)
- Test: `tests/test_clickup_api.py`

**Interfaces:**
- Consumes: nada nuevo.
- Produces: `create_task(list_id, name, assignee_ids, start_ms, due_ms=None, private=True, custom_fields=None, description="") -> str`. Cuando `due_ms` es `None`, el payload enviado a `_post` NO incluye las claves `due_date`/`due_date_time`. Task 2 y Task 3 llaman a este método con `due_ms=None` para las instancias "S/necesidad".

- [ ] **Step 1: Escribir el test que falla**

Agregar en `tests/test_clickup_api.py`, justo después de `test_create_task_returns_task_id` (línea 66):

```python
def test_create_task_omite_due_date_si_es_none(client):
    task_data = {"id": "task_123"}
    with patch('requests.Session.request', return_value=mock_response(task_data)) as mock_req:
        client.create_task(
            list_id="list_xyz",
            name="Tarea 82: Revision especial - 2026-07-02",
            assignee_ids=[111],
            start_ms=1767225600000,
            due_ms=None,
            private=True,
            custom_fields=[],
        )
    payload = mock_req.call_args_list[0][1]["json"]
    assert "due_date" not in payload
    assert "due_date_time" not in payload
    assert payload["start_date"] == 1767225600000
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `python -m pytest tests/test_clickup_api.py -k omite_due_date -v`
Expected: FAIL — `create_task` hoy es `due_ms: int` (posicional/obligatorio) sin default, y siempre incluye `"due_date": due_ms` en el payload aunque `due_ms` sea `None`, así que la aserción `"due_date" not in payload` falla.

- [ ] **Step 3: Implementar el cambio**

Reemplazar en `clickup_api.py:133-148`:

```python
    def create_task(self, list_id: str, name: str, assignee_ids: list,
                    start_ms: int, due_ms: int, private: bool,
                    custom_fields: list, description: str = "") -> str:
        payload = {
            "name": name,
            "description": description,
            "assignees": assignee_ids,
            "start_date": start_ms,
            "start_date_time": True,
            "due_date": due_ms,
            "due_date_time": True,
            "private": private,
            "custom_fields": custom_fields,
            "status": "PENDIENTE",
        }
        return self._post(f"/list/{list_id}/task", payload)["id"]
```

por:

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

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_clickup_api.py -v`
Expected: todos PASS, incluyendo `test_create_task_returns_task_id` (sigue pasando `due_ms` explícito, sin cambio de comportamiento) y el test nuevo.

- [ ] **Step 5: Commit**

```bash
git add clickup_api.py tests/test_clickup_api.py
git commit -m "feat: create_task acepta due_ms=None para tareas sin fecha de vencimiento"
```

---

## Task 2: Extraer helper `_crear_tarea` en `renovar_tareas.py`

**Files:**
- Modify: `renovar_tareas.py:295-323` (loop de creación dentro de `run()`)
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: `ClickUpClient.create_task(list_id, name, assignee_ids, start_ms, due_ms=None, private=True, custom_fields=None, description="") -> str` de Task 1. `checklist_item_text(criterio: str) -> str` ya existente en el mismo archivo.
- Produces: `_crear_tarea(t: dict, empresa: str, task_name: str, start_ms: int, due_ms, client: ClickUpClient, list_id: str, assignee_ids: list, cf_values: list, description: str, watcher_ids: list) -> bool`. Devuelve `True` si la tarea se creó sin excepciones (imprime `[OK] {task_name}`), `False` si `client.create_task`/`create_checklist`/`add_checklist_item`/`add_watcher` lanzó una excepción (imprime `[ERROR] {task_name}: {e}`). Task 3 usa esta misma función para crear la instancia "S/necesidad".

- [ ] **Step 1: Escribir los tests que fallan para `_crear_tarea`**

Agregar al final de `tests/test_renovar_tareas.py` (después del import existente, agregar `MagicMock` al import):

Reemplazar la línea 1 actual:

```python
from datetime import datetime, timezone

from renovar_tareas import checklist_item_text, _es_sin_anomalias, _group_by_list, folder_name_for, list_name_for, CUSTOM_FIELDS_DEF, RESULTADO_FIELD_NAME, build_custom_field_values, period_label, generate_periods
```

por:

```python
from datetime import datetime, timezone
from unittest.mock import MagicMock

from renovar_tareas import checklist_item_text, _es_sin_anomalias, _group_by_list, folder_name_for, list_name_for, CUSTOM_FIELDS_DEF, RESULTADO_FIELD_NAME, build_custom_field_values, period_label, generate_periods, _crear_tarea
```

Agregar al final del archivo:

```python
def test_crear_tarea_success_calls_checklist_and_watchers():
    t = {"criterios": ["Sobrante", "Faltante"]}
    client = MagicMock()
    client.create_task.return_value = "task_123"
    client.create_checklist.return_value = "checklist_1"

    ok = _crear_tarea(
        t, "APOLO IMPORT SA", "Tarea 82: Revision especial - 2026-07-02",
        start_ms=1767225600000, due_ms=None,
        client=client, list_id="list_xyz", assignee_ids=[111],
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
    )
    client.create_checklist.assert_called_once_with("task_123", "CRITERIOS")
    assert client.add_checklist_item.call_count == 2
    assert client.add_watcher.call_count == 2


def test_crear_tarea_sin_criterios_omite_checklist():
    t = {"criterios": []}
    client = MagicMock()
    client.create_task.return_value = "task_123"

    ok = _crear_tarea(
        t, "APOLO IMPORT SA", "Tarea 82: Revision especial - 2026-07-02",
        start_ms=1767225600000, due_ms=None,
        client=client, list_id="list_xyz", assignee_ids=[111],
        cf_values=[], description="desc", watcher_ids=[111],
    )

    assert ok is True
    client.create_checklist.assert_not_called()


def test_crear_tarea_devuelve_false_si_falla():
    t = {"criterios": []}
    client = MagicMock()
    client.create_task.side_effect = Exception("boom")

    ok = _crear_tarea(
        t, "APOLO IMPORT SA", "Tarea 82: Revision especial - 2026-07-02",
        start_ms=1767225600000, due_ms=None,
        client=client, list_id="list_xyz", assignee_ids=[111],
        cf_values=[], description="desc", watcher_ids=[111],
    )

    assert ok is False
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_renovar_tareas.py -k crear_tarea -v`
Expected: FAIL con `ImportError: cannot import name '_crear_tarea'` — la función todavía no existe.

- [ ] **Step 3: Implementar `_crear_tarea` y refactorizar el loop de `run()`**

En `renovar_tareas.py`, agregar la función nueva justo antes de `def run(` (línea actual 250):

```python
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
```

Reemplazar el loop existente en `renovar_tareas.py:295-323`:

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

    print(f"  Resumen: {created} creadas | {errors} errores.")
```

por:

```python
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

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: todos PASS (24 preexistentes + 3 nuevos de `_crear_tarea`).

- [ ] **Step 5: Correr la suite completa**

Run: `python -m pytest tests/ -v`
Expected: el único fallo es el preexistente y no relacionado `tests/test_clickup_api.py::test_create_list_view_returns_existing_id_without_recreating` (ya documentado en el ledger del proyecto). Ningún fallo nuevo.

- [ ] **Step 6: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "refactor: extraer _crear_tarea de run() para reutilizar en frecuencia S/necesidad"
```

---

## Task 3: Rama `_run_bajo_demanda` en `renovar_tareas.py`

**Files:**
- Modify: `renovar_tareas.py` (agregar constante, función nueva, y wiring en `run()`)
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: `_crear_tarea(...)` de Task 2. `build_custom_field_values(task, field_ids) -> list` y `build_doc_content(task, empresa) -> str` ya existentes en el archivo.
- Produces: `FRECUENCIA_BAJO_DEMANDA = "S/necesidad"` (constante de módulo). `_run_bajo_demanda(t, empresa, base_name, all_tasks, existing_names, now, client, list_id, field_ids, members, watcher_ids) -> None`. `run()` delega a esta función y hace `return` cuando `t["frecuencia"] == FRECUENCIA_BAJO_DEMANDA`, sin llamar a `generate_periods`/`period_label` para esta frecuencia.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al import de `tests/test_renovar_tareas.py` (la misma línea 1 que quedó después de Task 2):

```python
from renovar_tareas import checklist_item_text, _es_sin_anomalias, _group_by_list, folder_name_for, list_name_for, CUSTOM_FIELDS_DEF, RESULTADO_FIELD_NAME, build_custom_field_values, period_label, generate_periods, _crear_tarea, _run_bajo_demanda
```

Agregar al final del archivo:

```python
def _tarea_bajo_demanda():
    return {
        "cod": 82, "nombre": "Revision especial", "empresa": "APOLO IMPORT SA",
        "tipo": "CAMPO", "area": "Finanzas", "frecuencia": "S/necesidad",
        "correos": ["auditor@apolo.com.py"], "criterios": ["Sobrante", "Faltante"],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }


def test_run_bajo_demanda_crea_primera_instancia_si_no_hay_ninguna():
    t = _tarea_bajo_demanda()
    base_name = f"Tarea {t['cod']}: {t['nombre']}"
    now = datetime(2026, 7, 2, 10, 0, 0, tzinfo=timezone.utc)
    client = MagicMock()
    client.create_task.return_value = "task_123"

    _run_bajo_demanda(
        t, t["empresa"], base_name, all_tasks=[], existing_names=set(), now=now,
        client=client, list_id="list_xyz",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        members={"auditor@apolo.com.py": 111}, watcher_ids=[111],
    )

    client.create_task.assert_called_once()
    kwargs = client.create_task.call_args.kwargs
    assert kwargs["name"] == f"{base_name} - 2026-07-02"
    assert kwargs["due_ms"] is None
    assert kwargs["start_ms"] == int(datetime(2026, 7, 2, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)


def test_run_bajo_demanda_no_crea_si_hay_instancia_abierta():
    t = _tarea_bajo_demanda()
    base_name = f"Tarea {t['cod']}: {t['nombre']}"
    now = datetime(2026, 7, 2, 10, 0, 0, tzinfo=timezone.utc)
    client = MagicMock()
    all_tasks = [{"name": f"{base_name} - 2026-06-01", "status": {"type": "open"}}]

    _run_bajo_demanda(
        t, t["empresa"], base_name, all_tasks=all_tasks, existing_names={f"{base_name} - 2026-06-01"},
        now=now, client=client, list_id="list_xyz",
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
    all_tasks = [{"name": f"{base_name} - 2026-06-01", "status": {"type": "closed"}}]

    _run_bajo_demanda(
        t, t["empresa"], base_name, all_tasks=all_tasks, existing_names={f"{base_name} - 2026-06-01"},
        now=now, client=client, list_id="list_xyz",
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
    all_tasks = [{"name": hoy_name, "status": {"type": "closed"}}]

    _run_bajo_demanda(
        t, t["empresa"], base_name, all_tasks=all_tasks, existing_names={hoy_name},
        now=now, client=client, list_id="list_xyz",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        members={"auditor@apolo.com.py": 111}, watcher_ids=[111],
    )

    client.create_task.assert_not_called()
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_renovar_tareas.py -k bajo_demanda -v`
Expected: FAIL con `ImportError: cannot import name '_run_bajo_demanda'`.

- [ ] **Step 3: Implementar `FRECUENCIA_BAJO_DEMANDA`, `_run_bajo_demanda` y el wiring en `run()`**

En `renovar_tareas.py`, agregar la constante junto a `TRIMESTRE_ORDINAL` (línea actual 119):

```python
TRIMESTRE_ORDINAL = {1: "1er", 2: "2do", 3: "3er", 4: "4to"}

FRECUENCIA_BAJO_DEMANDA = "S/necesidad"
```

Agregar `_run_bajo_demanda` justo antes de `_crear_tarea` (la función agregada en Task 2, antes de `def run(`):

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
```

Modificar `run()` — agregar el bloque de despacho inmediatamente después de calcular `base_name` (línea actual 270), antes de `periods = generate_periods(...)`:

```python
    base_name = f"Tarea {t['cod']}: {t['nombre']}"

    if t["frecuencia"] == FRECUENCIA_BAJO_DEMANDA:
        _run_bajo_demanda(t, empresa, base_name, all_tasks, existing_names, now,
                           client, list_id, field_ids, members, watcher_ids)
        return

    periods   = generate_periods(t["frecuencia"], año, now, desde=desde)
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: todos PASS (27 preexistentes tras Task 2 + 4 nuevos de `_run_bajo_demanda`).

- [ ] **Step 5: Correr la suite completa**

Run: `python -m pytest tests/ -v`
Expected: mismo único fallo preexistente y no relacionado que en Task 2 (`test_create_list_view_returns_existing_id_without_recreating`), ningún fallo nuevo.

- [ ] **Step 6: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: agregar frecuencia S/necesidad con deteccion de cierre en run()"
```

---

## Task 4: `create_tasks.py::dry_run()` caso especial para S/necesidad

**Files:**
- Modify: `create_tasks.py:76-89` (loop `for t in group:` dentro de `dry_run`)
- Test: `tests/test_create_tasks.py` (archivo nuevo)

**Interfaces:**
- Consumes: nada nuevo — usa el mismo `t["frecuencia"]` que ya lee del Excel.
- Produces: nada consumido por otro código — solo afecta el texto impreso por `dry_run()`.

- [ ] **Step 1: Escribir el test que falla**

Crear `tests/test_create_tasks.py`:

```python
from unittest.mock import patch

import create_tasks


def _tarea_bajo_demanda():
    return {
        "cod": 82, "nombre": "Revision especial", "tipo": "CAMPO", "area": "Finanzas",
        "frecuencia": "S/necesidad", "empresa": "APOLO IMPORT SA", "sucursal": "MATRIZ",
        "sector": "", "correos": ["auditor@apolo.com.py"], "criterios": ["Sobrante", "Faltante"],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }


def test_dry_run_s_necesidad_no_genera_periodos(capsys):
    with patch("create_tasks.parse_excel", return_value=[_tarea_bajo_demanda()]):
        create_tasks.dry_run("APOLO IMPORT SA", 2026, "dummy.xlsx")
    out = capsys.readouterr().out
    assert "S/necesidad — no genera periodos fijos." in out
    assert "Periodos a crear: 0" not in out
    assert "Total tareas a crear: 0" in out
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `python -m pytest tests/test_create_tasks.py -v`
Expected: FAIL — `dry_run` hoy llama a `generate_periods("S/necesidad", ...)` que devuelve `[]` (ninguna rama la reconoce), así que imprime `"Frecuencia : S/necesidad | Periodos a crear: 0"` en vez del mensaje especial esperado; la aserción `"S/necesidad — no genera periodos fijos." in out` falla.

- [ ] **Step 3: Implementar el caso especial**

Reemplazar en `create_tasks.py:76-89`:

```python
            for t in group:
                base_name = f"Tarea {t['cod']}: {t['nombre']}"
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
```

por:

```python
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
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `python -m pytest tests/test_create_tasks.py -v`
Expected: PASS

- [ ] **Step 5: Correr la suite completa**

Run: `python -m pytest tests/ -v`
Expected: mismo único fallo preexistente y no relacionado (`test_create_list_view_returns_existing_id_without_recreating`), ningún fallo nuevo. El nuevo archivo `tests/test_create_tasks.py` se suma a la colección.

- [ ] **Step 6: Commit**

```bash
git add create_tasks.py tests/test_create_tasks.py
git commit -m "feat: dry_run explica frecuencia S/necesidad en vez de mostrar 0 periodos"
```

---

## Task 5: Documentar en `CLAUDE.md`

**Files:**
- Modify: `CLAUDE.md` (sección nueva + fila de la tabla de columnas del Excel)

**Interfaces:**
- Consumes: el comportamiento implementado en Tasks 1-4 (para describirlo con precisión).
- Produces: nada consumido por código — solo documentación.

- [ ] **Step 1: Agregar la sección nueva**

Reemplazar en `CLAUDE.md:99-101`:

```markdown
Helpers en `renovar_tareas.py`: `_group_by_list`, `folder_name_for`, `list_name_for` — los usan tanto `create_tasks.py` como `renovar_tareas.py`.

## Modelo de períodos (sin recurrencia nativa de ClickUp)
```

por:

```markdown
Helpers en `renovar_tareas.py`: `_group_by_list`, `folder_name_for`, `list_name_for` — los usan tanto `create_tasks.py` como `renovar_tareas.py`.

## Frecuencia "S/necesidad" (tareas a demanda)

Para tareas que el auditor ejecuta según necesidad (sin periodo fijo), la fila del Excel lleva `FRECUENCIA` = `S/necesidad`. A diferencia de las demás frecuencias, no pasa por `period_label`/`generate_periods` (esas son funciones de calendario puras; esta depende del estado real de la tarea en ClickUp) — la resuelve una rama separada en `run()` (`renovar_tareas.py`):

- Se mantiene **una sola instancia abierta a la vez**, sin `due_date` (solo `start_date` = fecha de creación).
- Nombre: `Tarea {cod}: {nombre} - {fecha de creación}` (formato `YYYY-MM-DD`).
- Cuando el auditor cierra la instancia (`EJECUTADO`), la siguiente corrida diaria de `renovar_tareas.py` (cron 6am, ver sección GitHub Actions) detecta que no queda ninguna abierta y crea la próxima — demora de hasta ~24hs, no es instantáneo (el sistema no tiene webhooks de ClickUp).
- `create_tasks.py --dry-run` no puede predecir esta frecuencia (no toca ClickUp) — solo indica que es a demanda, sin contar periodos.

## Modelo de períodos (sin recurrencia nativa de ClickUp)
```

- [ ] **Step 2: Actualizar la tabla de columnas del Excel**

Reemplazar en `CLAUDE.md:230`:

```
| FRECUENCIA | Diario / Semanal / Quincenal / Mensual / Trimestral / Semestral / Anual |
```

por:

```
| FRECUENCIA | Diario / Semanal / Quincenal / Mensual / Trimestral / Semestral / Anual / S/necesidad |
```

- [ ] **Step 3: Correr la suite completa para confirmar que no se rompió nada (cambio es solo documentación)**

Run: `python -m pytest tests/ -v`
Expected: mismo único fallo preexistente y no relacionado, ningún fallo nuevo.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar frecuencia S/necesidad en CLAUDE.md"
```

---

## Fuera de alcance (heredado del spec)

- Detección inmediata (webhook de ClickUp) — se acepta la demora del cron diario existente.
- Cambios en `excel_parser.py`, `doc_builder.py`, `exportar_tareas.py`.
- Migrar o agregar filas al Excel real (`ci_clickup.xlsx`) — queda a criterio del usuario.
- Un límite de reintentos o alerta si falla la creación — mismo manejo de errores que las demás frecuencias (`_crear_tarea` atrapa la excepción y la reporta como `[ERROR]`).
