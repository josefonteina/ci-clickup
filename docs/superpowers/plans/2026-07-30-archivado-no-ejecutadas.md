# Archivado de Tareas No Ejecutadas — Plan de Implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Archivar automáticamente (cambiar de status a `NO EJECUTADO`) las tareas Diario/Semanal/Quincenal/Mensual vencidas que nunca se cerraron, salvo excepciones como la Tarea 2 (conciliación), guardar un histórico durable de lo archivado para el Panel de Control, y optimizar el generador de snapshot del panel con un cache incremental por `date_updated`.

**Architecture:** Un script nuevo (`archivar_no_ejecutadas.py`) corre mensualmente vía GitHub Actions y cambia el status de las tareas candidatas en ClickUp, acumulando un histórico en una clave nueva de Upstash. `generar_snapshot_panel.py` se actualiza para exponer ese histórico embebido en el snapshot que ya sirve el panel, y para cachear en Upstash las instancias ya fetcheadas (invalidando por `date_updated`) en vez de re-fetchear todo el año en cada corrida. El frontend del panel gana una pestaña nueva "Histórico" y corrige `isCumplida` para que el status nuevo no altere el % de cumplimiento ya calculado.

**Tech Stack:** Python 3.11 (requests, pandas/openpyxl vía `excel_parser.py`), pytest, JavaScript ES modules (`panel/js/`), `node --test`, GitHub Actions, Upstash Redis REST API.

## Global Constraints

- Frecuencias archivables: únicamente `Diario`, `Semanal`, `Quincenal`, `Mensual` — nunca Trimestral/Cuatrimestral/Semestral/Anual ni `S/necesidad`.
- `COD_EXCLUIDOS = {2}` — la Tarea 2 (Conciliación Banco) nunca se archiva, sin importar cuánto tiempo lleve vencida.
- El archivado es un cambio de status (`NO EJECUTADO`, `type: closed`), nunca un `delete_task`.
- Corte temporal: `due_date` anterior al primer día del mes en curso, hora Paraguay (UTC-3 fijo).
- Cron mensual, día 5 de cada mes.
- El % de cumplimiento de un mes ya cerrado no puede cambiar por archivar una tarea — `isCumplida` debe seguir tratando `NO EJECUTADO` como no-cumplida, igual que hoy trata una vencida-sin-cerrar.
- Histórico durable en Upstash, clave `panel:historico_no_ejecutadas`, acumulativo (no se sobreescribe, se agrega).
- Cache de snapshot en Upstash, clave `panel:instances_cache`, invalidado por `date_updated` de ClickUp.
- Se elimina el disparo de cron de respaldo de `renovar_diario.yml` — queda un único disparo diario.
- Spec completo: `docs/superpowers/specs/2026-07-30-archivado-no-ejecutadas-design.md`.

---

## Task 1: Nuevo status `NO EJECUTADO` en `clickup_api.py`

**Files:**
- Modify: `clickup_api.py:10-14`
- Test: `tests/test_clickup_api.py`

**Interfaces:**
- Produces: `STATUSES` (lista de dicts) ahora incluye una 4ta entrada `{"status": "NO EJECUTADO", "type": "closed", "color": "#b00020"}`.

- [ ] **Step 1: Write the failing test**

Agregar al final de `tests/test_clickup_api.py`:

```python
def test_statuses_includes_no_ejecutado_as_closed():
    from clickup_api import STATUSES
    no_ejecutado = next((s for s in STATUSES if s["status"] == "NO EJECUTADO"), None)
    assert no_ejecutado is not None
    assert no_ejecutado["type"] == "closed"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest tests/test_clickup_api.py::test_statuses_includes_no_ejecutado_as_closed -v`
Expected: FAIL (`no_ejecutado is not None` → `AssertionError`, ya que `STATUSES` todavía no tiene esa entrada)

- [ ] **Step 3: Write minimal implementation**

En `clickup_api.py`, reemplazar:

```python
STATUSES = [
    {"status": "PENDIENTE",    "type": "open",   "color": "#d3d3d3"},
    {"status": "EN EJECUCIÓN", "type": "custom", "color": "#4169e1"},
    {"status": "EJECUTADO",    "type": "closed", "color": "#008000"},
]
```

por:

```python
STATUSES = [
    {"status": "PENDIENTE",    "type": "open",   "color": "#d3d3d3"},
    {"status": "EN EJECUCIÓN", "type": "custom", "color": "#4169e1"},
    {"status": "EJECUTADO",    "type": "closed", "color": "#008000"},
    {"status": "NO EJECUTADO", "type": "closed", "color": "#b00020"},
]
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest tests/test_clickup_api.py -v`
Expected: PASS (todos los tests de `test_clickup_api.py`, incluido el nuevo)

- [ ] **Step 5: Commit**

```bash
git add clickup_api.py tests/test_clickup_api.py
git commit -m "feat: agregar status NO EJECUTADO para tareas archivadas"
```

---

## Task 2: Exponer el status crudo en `instance_to_dict` (`generar_snapshot_panel.py`)

**Files:**
- Modify: `generar_snapshot_panel.py:92-111`
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Produces: `instance_to_dict(...)` ahora incluye la clave `"status"` (nombre crudo del status, ej. `"ejecutado"`, `"no ejecutado"`, `"pendiente"`), además de `"status_type"` que ya existía.

- [ ] **Step 1: Write the failing test**

Agregar en `tests/test_generar_snapshot_panel.py`, junto a los demás tests de `instance_to_dict`:

```python
def test_instance_to_dict_includes_raw_status_name():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["status"] == "pendiente"
```

(`_tarea_fixture()` ya define `"status": {"status": "pendiente", "type": "open"}`, ver línea 90 del archivo de test.)

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest tests/test_generar_snapshot_panel.py::test_instance_to_dict_includes_raw_status_name -v`
Expected: FAIL con `KeyError: 'status'`

- [ ] **Step 3: Write minimal implementation**

En `generar_snapshot_panel.py`, dentro de `instance_to_dict`, agregar la clave `"status"` junto a `"status_type"`:

```python
        "status_type": task.get("status", {}).get("type", ""),
        "status": task.get("status", {}).get("status", ""),
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: PASS (todos los tests de `instance_to_dict`, incluido el nuevo)

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "feat: exponer el nombre crudo del status en el snapshot del panel"
```

---

## Task 3: `isCumplida` no cuenta `NO EJECUTADO` como cumplida (`panel/js/metrics.js`)

**Files:**
- Modify: `panel/js/metrics.js:7-9`
- Test: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: `instance.status` (string cruda, ej. `"no ejecutado"`) — nueva clave producida en Task 2.
- Produces: `isCumplida(instance)` con el mismo nombre y firma, ahora también excluye `status === "no ejecutado"`.

- [ ] **Step 1: Write the failing test**

Reemplazar el test existente en `panel/js/metrics.test.js:26-30`:

```javascript
test("isCumplida: true solo si status_type es closed", () => {
  assert.equal(isCumplida({ status_type: "closed" }), true);
  assert.equal(isCumplida({ status_type: "open" }), false);
  assert.equal(isCumplida({ status_type: "custom" }), false);
});
```

por:

```javascript
test("isCumplida: true solo si status_type es closed", () => {
  assert.equal(isCumplida({ status_type: "closed", status: "ejecutado" }), true);
  assert.equal(isCumplida({ status_type: "open", status: "pendiente" }), false);
  assert.equal(isCumplida({ status_type: "custom", status: "en ejecución" }), false);
});

test("isCumplida: NO EJECUTADO nunca cuenta como cumplida aunque su type sea closed", () => {
  assert.equal(isCumplida({ status_type: "closed", status: "no ejecutado" }), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd panel && node --test js/metrics.test.js`
Expected: FAIL en `"isCumplida: NO EJECUTADO nunca cuenta como cumplida aunque su type sea closed"` (hoy devuelve `true` porque solo mira `status_type`)

- [ ] **Step 3: Write minimal implementation**

En `panel/js/metrics.js`, reemplazar:

```javascript
export function isCumplida(instance) {
  return instance.status_type === "closed";
}
```

por:

```javascript
export function isCumplida(instance) {
  return instance.status_type === "closed" && instance.status !== "no ejecutado";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd panel && node --test js/metrics.test.js`
Expected: PASS (todos los tests de `metrics.test.js`)

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "fix: NO EJECUTADO no cuenta como cumplida en el panel"
```

---

## Task 4: `archivar_no_ejecutadas.py` — constantes y lógica de filtrado (`es_candidata`)

**Files:**
- Create: `archivar_no_ejecutadas.py`
- Test: `tests/test_archivar_no_ejecutadas.py` (nuevo)

**Interfaces:**
- Produces:
  - `FRECUENCIAS_ARCHIVABLES: set` = `{"Diario", "Semanal", "Quincenal", "Mensual"}`
  - `COD_EXCLUIDOS: set` = `{2}`
  - `NUEVO_STATUS: str` = `"NO EJECUTADO"`
  - `PARAGUAY_TZ: timezone` (UTC-3 fijo)
  - `primer_dia_mes_actual(ahora: datetime = None) -> datetime`
  - `es_candidata(task: dict, frecuencia: str, cod: int, cutoff: datetime) -> bool`

- [ ] **Step 1: Write the failing test**

Crear `tests/test_archivar_no_ejecutadas.py`:

```python
from datetime import datetime, timezone, timedelta
from archivar_no_ejecutadas import es_candidata, primer_dia_mes_actual, FRECUENCIAS_ARCHIVABLES, COD_EXCLUIDOS

CUTOFF = datetime(2026, 8, 1, tzinfo=timezone.utc)


def _task(status_type="open", due_date="1780000000000"):
    return {"status": {"type": status_type}, "due_date": due_date}


def test_es_candidata_true_para_frecuencia_archivable_abierta_y_vencida():
    assert es_candidata(_task(), "Diario", cod=61, cutoff=CUTOFF) is True


def test_es_candidata_false_para_frecuencia_no_archivable():
    assert es_candidata(_task(), "Trimestral", cod=80, cutoff=CUTOFF) is False


def test_es_candidata_false_para_frecuencia_bajo_demanda():
    assert es_candidata(_task(), "S/necesidad", cod=96, cutoff=CUTOFF) is False


def test_es_candidata_false_para_cod_excluido():
    assert es_candidata(_task(), "Mensual", cod=2, cutoff=CUTOFF) is False


def test_es_candidata_false_si_ya_esta_cerrada():
    assert es_candidata(_task(status_type="closed"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_candidata_false_si_no_tiene_due_date():
    assert es_candidata(_task(due_date=None), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_candidata_false_si_due_date_es_posterior_al_corte():
    # 1786838400000 ms == 2026-08-16, posterior al corte (2026-08-01)
    assert es_candidata(_task(due_date="1786838400000"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_frecuencias_archivables_no_incluye_baja_frecuencia_ni_bajo_demanda():
    assert FRECUENCIAS_ARCHIVABLES == {"Diario", "Semanal", "Quincenal", "Mensual"}


def test_cod_excluidos_incluye_tarea_2():
    assert 2 in COD_EXCLUIDOS


def test_primer_dia_mes_actual_devuelve_primer_dia_a_medianoche():
    ahora = datetime(2026, 8, 15, 14, 30, tzinfo=timezone(timedelta(hours=-3)))
    resultado = primer_dia_mes_actual(ahora)
    assert (resultado.year, resultado.month, resultado.day) == (2026, 8, 1)
    assert (resultado.hour, resultado.minute, resultado.second) == (0, 0, 0)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest tests/test_archivar_no_ejecutadas.py -v`
Expected: FAIL con `ModuleNotFoundError: No module named 'archivar_no_ejecutadas'`

- [ ] **Step 3: Write minimal implementation**

Crear `archivar_no_ejecutadas.py`:

```python
# -*- coding: utf-8 -*-
"""
Archiva tareas Diario/Semanal/Quincenal/Mensual vencidas que nunca se
cerraron, cambiandolas al status NO EJECUTADO (cerrado). Corre mensualmente
el dia 5 via GitHub Actions (ver .github/workflows/archivar_no_ejecutadas.yml).

Uso:
  python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --dry-run
  python archivar_no_ejecutadas.py --excel ci_clickup.xlsx
  python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
"""

from datetime import datetime, timezone, timedelta

PARAGUAY_TZ = timezone(timedelta(hours=-3))

FRECUENCIAS_ARCHIVABLES = {"Diario", "Semanal", "Quincenal", "Mensual"}
# Tarea 2 (Conciliacion Banco): se puede cerrar mas adelante de lo previsto,
# nunca se archiva por estar vencida. Agregar acá cualquier otro cod que
# necesite la misma excepcion.
COD_EXCLUIDOS = {2}
NUEVO_STATUS = "NO EJECUTADO"


def primer_dia_mes_actual(ahora: datetime = None) -> datetime:
    ahora = ahora or datetime.now(PARAGUAY_TZ)
    return ahora.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def es_candidata(task: dict, frecuencia: str, cod: int, cutoff: datetime) -> bool:
    """True si la tarea debe archivarse: frecuencia archivable, cod no
    exceptuado, sigue abierta, y su due_date es anterior al corte (primer
    dia del mes en curso)."""
    if frecuencia not in FRECUENCIAS_ARCHIVABLES:
        return False
    if cod in COD_EXCLUIDOS:
        return False
    if task.get("status", {}).get("type") == "closed":
        return False
    due_ms = task.get("due_date")
    if not due_ms:
        return False
    due = datetime.fromtimestamp(int(due_ms) / 1000, tz=timezone.utc)
    return due < cutoff
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest tests/test_archivar_no_ejecutadas.py -v`
Expected: PASS (los 10 tests)

- [ ] **Step 5: Commit**

```bash
git add archivar_no_ejecutadas.py tests/test_archivar_no_ejecutadas.py
git commit -m "feat: agregar filtrado de candidatas para archivar_no_ejecutadas.py"
```

---

## Task 5: `procesar_lista` — recorrer una List y archivar candidatas en ClickUp

**Files:**
- Modify: `archivar_no_ejecutadas.py`
- Test: `tests/test_archivar_no_ejecutadas.py`

**Interfaces:**
- Consumes: `es_candidata`, `NUEVO_STATUS`, `COD_EXCLUIDOS` (Task 4); `build_excel_lookup`, `resolve_excel_def`, `parse_task_name` de `exportar_tareas.py`; `_epoch_ms_to_iso` de `generar_snapshot_panel.py`; `ClickUpClient.get_all_tasks`, `update_list_statuses`, `update_task_status` de `clickup_api.py`.
- Produces: `procesar_lista(client, list_id, empresa, sucursal, excel_lookup, cutoff, dry_run) -> list[dict]` — lista de registros de histórico (uno por tarea archivada en esta lista, `[]` si no hubo ninguna o es `dry_run`).

- [ ] **Step 1: Write the failing test**

Agregar en `tests/test_archivar_no_ejecutadas.py`:

```python
from unittest.mock import MagicMock
from archivar_no_ejecutadas import procesar_lista

CUTOFF = datetime(2026, 8, 1, tzinfo=timezone.utc)


def _excel_lookup():
    return {
        ("APOLO IMPORT SA", 61, "CDE", ""): {"frecuencia": "Diario"},
        ("APOLO IMPORT SA", 2, "CDE", ""): {"frecuencia": "Mensual"},
        ("APOLO IMPORT SA", 80, "CDE", ""): {"frecuencia": "Trimestral"},
    }


def _mock_client_con_tareas(tareas):
    client = MagicMock()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 61: Verificacion cierres", "parent": None},
        {"id": "cont_2", "name": "Tarea 2: Conciliacion Banco", "parent": None},
        {"id": "cont_3", "name": "Tarea 80: Revision presupuesto", "parent": None},
        *tareas,
    ]
    return client


def test_procesar_lista_archiva_tarea_candidata_y_devuelve_registro():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"type": "open"}, "due_date": "1784084400000"},  # 2026-07-15T03:00:00Z
    ])
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    client.update_list_statuses.assert_called_once_with("l1")
    client.update_task_status.assert_called_once_with("sub_1", "NO EJECUTADO")
    assert len(registros) == 1
    assert registros[0]["empresa"] == "APOLO IMPORT SA"
    assert registros[0]["sucursal"] == "CDE"
    assert registros[0]["cod"] == 61
    assert registros[0]["nombre"] == "Verificacion cierres"
    assert registros[0]["periodo"] == "2026-07-15"
    assert "archivado_en" in registros[0]


def test_procesar_lista_no_archiva_tarea_de_conciliacion_excluida():
    client = _mock_client_con_tareas([
        {"id": "sub_2", "name": "Tarea 2: Conciliacion Banco - Junio 2026",
         "parent": "cont_2", "status": {"type": "open"}, "due_date": "1750000000000"},
    ])
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    client.update_task_status.assert_not_called()
    assert registros == []


def test_procesar_lista_no_archiva_frecuencia_no_archivable():
    client = _mock_client_con_tareas([
        {"id": "sub_3", "name": "Tarea 80: Revision presupuesto - 2do Trimestre 2026",
         "parent": "cont_3", "status": {"type": "open"}, "due_date": "1750000000000"},
    ])
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    client.update_task_status.assert_not_called()
    assert registros == []


def test_procesar_lista_ignora_tarea_ya_cerrada():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"type": "closed"}, "due_date": "1784084400000"},
    ])
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    client.update_task_status.assert_not_called()
    assert registros == []


def test_procesar_lista_no_llama_update_list_statuses_si_no_hay_candidatas():
    client = _mock_client_con_tareas([])
    procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    client.update_list_statuses.assert_not_called()


def test_procesar_lista_dry_run_no_llama_a_clickup_para_escribir():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"type": "open"}, "due_date": "1784084400000"},
    ])
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=True)
    client.update_list_statuses.assert_not_called()
    client.update_task_status.assert_not_called()
    assert registros == []


def test_procesar_lista_continua_tras_error_en_una_tarea(capsys):
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"type": "open"}, "due_date": "1784084400000"},
        {"id": "sub_1b", "name": "Tarea 61: Verificacion cierres - 2026-07-16",
         "parent": "cont_1", "status": {"type": "open"}, "due_date": "1784170800000"},
    ])
    client.update_task_status.side_effect = [Exception("500 boom"), None]
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    assert len(registros) == 1
    assert registros[0]["periodo"] == "2026-07-16"
    assert "[ERROR]" in capsys.readouterr().out
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest tests/test_archivar_no_ejecutadas.py -v`
Expected: FAIL con `ImportError: cannot import name 'procesar_lista' from 'archivar_no_ejecutadas'`

- [ ] **Step 3: Write minimal implementation**

Agregar a `archivar_no_ejecutadas.py`, después de `es_candidata`:

```python
from datetime import datetime, timezone, timedelta

from clickup_api import ClickUpClient
from exportar_tareas import resolve_excel_def, parse_task_name
from generar_snapshot_panel import _epoch_ms_to_iso


def procesar_lista(client: ClickUpClient, list_id: str, empresa: str, sucursal: str,
                    excel_lookup: dict, cutoff: datetime, dry_run: bool) -> list:
    """Recorre las subtareas de una List, archiva las candidatas (cambia su
    status a NO EJECUTADO), y devuelve los registros de histórico de lo
    archivado en esta lista (vacío si no hubo ninguna o es dry_run)."""
    all_list_tasks = client.get_all_tasks(list_id, include_subtasks=True)
    containers = {t["id"]: t["name"] for t in all_list_tasks if t.get("parent") is None}
    subtasks = [t for t in all_list_tasks if t.get("parent") is not None]

    candidatas = []
    for task_ref in subtasks:
        cod_str, nombre, periodo = parse_task_name(task_ref["name"])
        cod = int(cod_str)
        container_name = containers.get(task_ref.get("parent"), "")
        excel_def = resolve_excel_def(excel_lookup, empresa, cod, sucursal, container_name)
        frecuencia = excel_def.get("frecuencia", "")
        if es_candidata(task_ref, frecuencia, cod, cutoff):
            candidatas.append((task_ref, cod, nombre, periodo, container_name))

    if not candidatas or dry_run:
        return []

    client.update_list_statuses(list_id)

    registros = []
    ahora_iso = datetime.now(timezone.utc).isoformat()
    for task_ref, cod, nombre, periodo, container_name in candidatas:
        try:
            client.update_task_status(task_ref["id"], NUEVO_STATUS)
            registros.append({
                "empresa": empresa, "sucursal": sucursal, "sector_lista": container_name,
                "cod": cod, "nombre": nombre, "periodo": periodo,
                "due_date": _epoch_ms_to_iso(task_ref.get("due_date")),
                "archivado_en": ahora_iso,
            })
        except Exception as e:
            print(f"    [ERROR] {empresa} / {sucursal} / Tarea {cod}: {nombre} - {periodo}: {e}")
    return registros
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest tests/test_archivar_no_ejecutadas.py -v`
Expected: PASS (los 17 tests acumulados de este archivo)

- [ ] **Step 5: Commit**

```bash
git add archivar_no_ejecutadas.py tests/test_archivar_no_ejecutadas.py
git commit -m "feat: archivar candidatas de una lista via procesar_lista"
```

---

## Task 6: `run`/`main`/`_guardar_historico` — CLI, recorrido completo e histórico en Upstash

**Files:**
- Modify: `archivar_no_ejecutadas.py`
- Test: `tests/test_archivar_no_ejecutadas.py`

**Interfaces:**
- Consumes: `procesar_lista` (Task 5); `parse_excel` de `excel_parser.py`; `build_excel_lookup` de `exportar_tareas.py`; `CLICKUP_SPACE_NAME` de `renovar_tareas.py`; `ClickUpClient.get_space_by_name/get_folders/get_lists`.
- Produces: `run(excel_path: str, empresas_filtro: list = None, dry_run: bool = False) -> None`, `_guardar_historico(registros_nuevos: list) -> None`, `main()` (entry point CLI).

- [ ] **Step 1: Write the failing test**

Agregar en `tests/test_archivar_no_ejecutadas.py`:

```python
import json
from unittest.mock import patch
import archivar_no_ejecutadas
from archivar_no_ejecutadas import run, _guardar_historico


def _excel_tasks():
    return [
        {"empresa": "APOLO IMPORT SA", "cod": 61, "sucursal": "CDE", "frecuencia": "Diario"},
        {"empresa": "NEOMARKET SA", "cod": 61, "sucursal": "MATRIZ", "frecuencia": "Diario"},
    ]


def _mock_client_dos_empresas():
    client = MagicMock()
    client.get_space_by_name.return_value = "space_1"
    client.get_folders.return_value = [
        {"id": "f1", "name": "APOLO IMPORT SA"},
        {"id": "f2", "name": "NEOMARKET SA"},
    ]
    client.get_lists.side_effect = lambda folder_id: (
        [{"id": "l1", "name": "CDE"}] if folder_id == "f1" else [{"id": "l2", "name": "MATRIZ"}]
    )
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 61: Verificacion cierres", "parent": None},
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"type": "open"}, "due_date": "1784084400000"},
    ]
    return client


def test_guardar_historico_agrega_a_lista_existente(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("archivar_no_ejecutadas.requests.get") as mock_get, \
         patch("archivar_no_ejecutadas.requests.post") as mock_post:
        mock_get.return_value.json.return_value = {"result": json.dumps([{"cod": 1}])}
        mock_get.return_value.raise_for_status = lambda: None
        mock_post.return_value.raise_for_status = lambda: None
        _guardar_historico([{"cod": 61}])
    body = json.loads(mock_post.call_args.kwargs["data"])
    assert body == [{"cod": 1}, {"cod": 61}]


def test_guardar_historico_arranca_vacio_si_no_hay_clave_previa(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("archivar_no_ejecutadas.requests.get") as mock_get, \
         patch("archivar_no_ejecutadas.requests.post") as mock_post:
        mock_get.return_value.json.return_value = {"result": None}
        mock_get.return_value.raise_for_status = lambda: None
        mock_post.return_value.raise_for_status = lambda: None
        _guardar_historico([{"cod": 61}])
    body = json.loads(mock_post.call_args.kwargs["data"])
    assert body == [{"cod": 61}]


def test_run_procesa_todas_las_empresas_del_excel_por_defecto(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("archivar_no_ejecutadas.parse_excel", return_value=_excel_tasks()), \
         patch("archivar_no_ejecutadas.ClickUpClient", return_value=mock_client), \
         patch("archivar_no_ejecutadas._guardar_historico") as mock_guardar:
        run("dummy.xlsx")
    assert mock_client.get_lists.call_count == 2
    registros = mock_guardar.call_args.args[0]
    assert len(registros) == 2  # una tarea archivada por sucursal


def test_run_filtra_por_empresa(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("archivar_no_ejecutadas.parse_excel", return_value=_excel_tasks()), \
         patch("archivar_no_ejecutadas.ClickUpClient", return_value=mock_client), \
         patch("archivar_no_ejecutadas._guardar_historico") as mock_guardar:
        run("dummy.xlsx", empresas_filtro=["APOLO IMPORT SA"])
    mock_client.get_lists.assert_called_once_with("f1")
    assert len(mock_guardar.call_args.args[0]) == 1


def test_run_dry_run_nunca_llama_guardar_historico(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    mock_client = _mock_client_dos_empresas()
    with patch("archivar_no_ejecutadas.parse_excel", return_value=_excel_tasks()), \
         patch("archivar_no_ejecutadas.ClickUpClient", return_value=mock_client), \
         patch("archivar_no_ejecutadas._guardar_historico") as mock_guardar:
        run("dummy.xlsx", dry_run=True)
    mock_guardar.assert_not_called()


def test_run_continua_tras_error_en_una_sucursal_y_sale_con_codigo_1(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    mock_client.get_all_tasks.side_effect = [Exception("429 boom"), mock_client.get_all_tasks.return_value]
    with patch("archivar_no_ejecutadas.parse_excel", return_value=_excel_tasks()), \
         patch("archivar_no_ejecutadas.ClickUpClient", return_value=mock_client), \
         patch("archivar_no_ejecutadas._guardar_historico"):
        try:
            run("dummy.xlsx")
            assert False, "debia salir con sys.exit(1)"
        except SystemExit as e:
            assert e.code == 1
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest tests/test_archivar_no_ejecutadas.py -v`
Expected: FAIL con `ImportError: cannot import name 'run' from 'archivar_no_ejecutadas'`

- [ ] **Step 3: Write minimal implementation**

Agregar a `archivar_no_ejecutadas.py` (ajustar el import de `exportar_tareas` para incluir `build_excel_lookup`, y agregar los imports restantes al tope del archivo):

```python
import argparse
import json
import os
import sys

import requests
from dotenv import load_dotenv

from excel_parser import parse_excel
from exportar_tareas import build_excel_lookup, resolve_excel_def, parse_task_name
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()
```

(Reemplaza el import parcial de Task 5, que solo traía `resolve_excel_def, parse_task_name`.)

Y al final del archivo:

```python
def _guardar_historico(registros_nuevos: list) -> None:
    upstash_url = os.environ["UPSTASH_REDIS_REST_URL"]
    upstash_token = os.environ["UPSTASH_REDIS_REST_TOKEN"]
    headers = {"Authorization": f"Bearer {upstash_token}"}

    r = requests.get(f"{upstash_url}/get/panel:historico_no_ejecutadas", headers=headers)
    r.raise_for_status()
    raw = r.json().get("result")
    historico = json.loads(raw) if raw else []
    historico.extend(registros_nuevos)

    r2 = requests.post(
        f"{upstash_url}/set/panel:historico_no_ejecutadas",
        headers=headers,
        data=json.dumps(historico).encode("utf-8"),
    )
    r2.raise_for_status()


def run(excel_path: str, empresas_filtro: list = None, dry_run: bool = False) -> None:
    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]
    client = ClickUpClient(api_key)

    all_tasks = parse_excel(excel_path)
    excel_lookup = build_excel_lookup(all_tasks)
    empresas = set(t["empresa"] for t in all_tasks if t.get("empresa"))
    if empresas_filtro:
        empresas = empresas & set(empresas_filtro)

    cutoff = primer_dia_mes_actual()
    print(f"\nArchivando tareas vencidas no ejecutadas (corte: {cutoff.date()})...")
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    historico_nuevo = []
    sucursales_fallidas = []
    for folder in client.get_folders(space_id):
        if folder["name"] not in empresas:
            continue
        empresa = folder["name"]
        for lst in client.get_lists(folder["id"]):
            sucursal = lst["name"]
            try:
                registros = procesar_lista(client, lst["id"], empresa, sucursal, excel_lookup, cutoff, dry_run)
                historico_nuevo.extend(registros)
                if registros:
                    print(f"  {empresa} / {sucursal}: {len(registros)} tarea(s) archivada(s)")
            except Exception as e:
                print(f"  [ERROR] {empresa} / {sucursal} falló, se continúa con las demás: {e}")
                sucursales_fallidas.append(f"{empresa} / {sucursal}")

    if not dry_run and historico_nuevo:
        _guardar_historico(historico_nuevo)

    print(f"\nListo. {len(historico_nuevo)} tarea(s) archivada(s) en total.")
    if sucursales_fallidas:
        print(f"[WARN] {len(sucursales_fallidas)} sucursal(es) fallaron: {', '.join(sucursales_fallidas)}")
        sys.exit(1)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Archivar tareas vencidas no ejecutadas")
    parser.add_argument("--excel", required=True)
    parser.add_argument("--empresa", nargs="+", default=None)
    parser.add_argument("--dry-run", action="store_true", dest="dry_run")
    args = parser.parse_args()
    run(args.excel, empresas_filtro=args.empresa, dry_run=args.dry_run)


if __name__ == "__main__":
    main()
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest tests/test_archivar_no_ejecutadas.py -v`
Expected: PASS (todos los tests del archivo)

- [ ] **Step 5: Commit**

```bash
git add archivar_no_ejecutadas.py tests/test_archivar_no_ejecutadas.py
git commit -m "feat: CLI completo de archivar_no_ejecutadas.py con histórico en Upstash"
```

---

## Task 7: Workflow nuevo `.github/workflows/archivar_no_ejecutadas.yml`

**Files:**
- Create: `.github/workflows/archivar_no_ejecutadas.yml`

**Interfaces:**
- Consumes: `archivar_no_ejecutadas.py` (Task 6), secrets `CLICKUP_API_KEY`, `CLICKUP_TEAM_ID`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` (ya existen en GitHub, reusados de `panel_snapshot.yml`).

- [ ] **Step 1: Crear el workflow**

Sin tests de integración contra GitHub Actions (convención del proyecto, ver `CLAUDE.md`). Crear `.github/workflows/archivar_no_ejecutadas.yml`:

```yaml
name: Archivar tareas no ejecutadas

on:
  schedule:
    - cron: '13 9 5 * *'   # 6:13 AM Paraguay (UTC-3), dia 5 de cada mes
  workflow_dispatch:

jobs:
  archivar:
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

      - name: Archivar tareas vencidas no ejecutadas
        env:
          CLICKUP_API_KEY: ${{ secrets.CLICKUP_API_KEY }}
          CLICKUP_TEAM_ID: ${{ secrets.CLICKUP_TEAM_ID }}
          UPSTASH_REDIS_REST_URL: ${{ secrets.UPSTASH_REDIS_REST_URL }}
          UPSTASH_REDIS_REST_TOKEN: ${{ secrets.UPSTASH_REDIS_REST_TOKEN }}
        run: |
          python archivar_no_ejecutadas.py --excel ci_clickup.xlsx
```

- [ ] **Step 2: Validar el YAML**

Run: `python -c "import yaml; yaml.safe_load(open('.github/workflows/archivar_no_ejecutadas.yml', encoding='utf-8'))"`
Expected: sin errores (YAML válido). Si `pyyaml` no está instalado, `pip install pyyaml` primero o simplemente revisar visualmente la indentación contra `panel_snapshot.yml` como referencia.

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/archivar_no_ejecutadas.yml
git commit -m "feat: cron mensual para archivar tareas no ejecutadas"
```

---

## Task 8: Cache incremental por `date_updated` en `fetch_instances` (`generar_snapshot_panel.py`)

**Files:**
- Modify: `generar_snapshot_panel.py:114-187`
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Produces: `fetch_instances(client, excel_lookup, año, empresas, space_id, max_workers=8, cache=None) -> list` — firma retrocompatible (`cache` opcional, default `None` se trata como `{}` interno, sin persistencia); si se pasa un `dict`, se lee para reusar instancias y se **muta in-place** (se le agregan entradas nuevas y se podan las que ya no existen en ClickUp) para que el caller lo pueda persistir después de la llamada.

**Nota de compatibilidad:** con `cache=None` (el default, que usan los 8 tests existentes de `fetch_instances` sin tocarlos), el comportamiento es idéntico al actual — cada tarea es un "cache miss" porque el diccionario interno arranca vacío. Ningún test existente de `fetch_instances` necesita modificarse en este task.

- [ ] **Step 1: Write the failing test**

Agregar en `tests/test_generar_snapshot_panel.py`:

```python
def test_fetch_instances_reusa_instancia_cacheada_si_date_updated_no_cambio():
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    cache = {"sub_2026": {"date_updated": "1784090000000", "instance": {"cod": 12, "marca": "desde_cache"}}}
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                              empresas={"APOLO IMPORT SA"}, space_id="s1", cache=cache)
    client.get_task_detail.assert_not_called()
    assert result == [{"cod": 12, "marca": "desde_cache"}]


def test_fetch_instances_refetchea_si_date_updated_cambio():
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    cache = {"sub_2026": {"date_updated": "OTRO_VALOR_VIEJO", "instance": {"cod": 12, "marca": "desde_cache"}}}
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                              empresas={"APOLO IMPORT SA"}, space_id="s1", cache=cache)
    client.get_task_detail.assert_called_once_with("sub_2026")
    assert result[0]["cod"] == 12
    assert "marca" not in result[0]
    assert cache["sub_2026"]["date_updated"] == "1784090000000"


def test_fetch_instances_actualiza_cache_tras_fetch_exitoso():
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    cache = {}
    fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                     empresas={"APOLO IMPORT SA"}, space_id="s1", cache=cache)
    assert "sub_2026" in cache
    assert cache["sub_2026"]["date_updated"] == "1784090000000"
    assert cache["sub_2026"]["instance"]["cod"] == 12


def test_fetch_instances_poda_entradas_de_tareas_que_ya_no_existen():
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    cache = {
        "sub_2026": {"date_updated": "1784090000000", "instance": {"cod": 12}},
        "tarea_borrada": {"date_updated": "999", "instance": {"cod": 99}},
    }
    fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                     empresas={"APOLO IMPORT SA"}, space_id="s1", cache=cache)
    assert "tarea_borrada" not in cache
    assert "sub_2026" in cache


def test_fetch_instances_no_cachea_fetch_fallido(monkeypatch):
    monkeypatch.setattr("generar_snapshot_panel.time.sleep", lambda s: None)
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    client.get_task_detail.side_effect = ConnectionError("timeout")
    cache = {}
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                              empresas={"APOLO IMPORT SA"}, space_id="s1", cache=cache)
    assert result == []
    assert "sub_2026" not in cache
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -k "cache" -v`
Expected: FAIL con `TypeError: fetch_instances() got an unexpected keyword argument 'cache'`

- [ ] **Step 3: Write minimal implementation**

En `generar_snapshot_panel.py`, reemplazar la función `fetch_instances` completa por:

```python
def fetch_instances(client, excel_lookup: dict, año: int, empresas: set, space_id: str,
                     max_workers: int = 8, cache: dict = None) -> list:
    """Recorre la jerarquía de ClickUp (carpeta → lista → tarea → subtarea),
    filtra por año, reintenta en caso de fallos transitorios, y retorna una
    lista de diccionarios con los datos de cada instancia de tarea (período).

    Args:
        client: ClickUpClient con métodos get_folders, get_lists, get_all_tasks, get_task_detail
        excel_lookup: dict para resolver campos de tarea por (empresa, cod, sucursal, sector)
        año: año para filtrar subtareas (solo se incluyen las con start_date en ese año)
        empresas: set de nombres de empresa a incluir (filtra carpetas)
        space_id: ID del Space de ClickUp
        max_workers: número de workers para ThreadPoolExecutor
        cache: dict opcional {task_id: {"date_updated": str, "instance": dict}}. Si se
            pasa uno, se reusa para evitar volver a pedir el detalle de instancias que no
            cambiaron desde la última corrida, y se muta in-place (se agregan las nuevas,
            se podan las que ya no existen en ClickUp) para que el caller lo persista.
            Si es None (default), el comportamiento es idéntico al de antes de este cache:
            cada tarea se refetchea siempre, sin persistencia entre llamadas.

    Returns:
        list[dict]: una entrada por subtarea (período) que cumple los filtros

    Raises:
        RuntimeError: si >50% de las tareas que necesitaron refetch fallan tras reintentos
    """
    if cache is None:
        cache = {}

    pending = []   # (task_id, empresa, sucursal, container_name, date_updated) - cache misses
    reused = []    # instancias reusadas directo del cache
    seen_ids = set()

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
                container_name = containers.get(task_ref.get("parent"), "")
                if not resolve_excel_def(excel_lookup, empresa, int(cod_str), sucursal, container_name):
                    print(f"  [WARN] Código {cod_str} no reconocido en el Excel ('{task_ref['name']}') para la sucursal '{sucursal}' — se omite.")
                    continue
                task_id = task_ref["id"]
                seen_ids.add(task_id)
                date_updated = task_ref.get("date_updated")
                cached = cache.get(task_id)
                if cached is not None and cached.get("date_updated") == date_updated:
                    reused.append(cached["instance"])
                else:
                    pending.append((task_id, empresa, sucursal, container_name, date_updated))

    def _fetch_one(args):
        task_id, empresa, sucursal, container_name, date_updated = args
        for attempt in range(3):
            try:
                task = client.get_task_detail(task_id)
                return task_id, date_updated, instance_to_dict(task, empresa, sucursal, container_name, excel_lookup)
            except Exception as e:
                if attempt < 2:
                    time.sleep(2 ** attempt)
                    continue
                print(f"  [WARN] {task_id}: {e}")
                return task_id, date_updated, None

    fetched_instances, failures = [], 0
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        for task_id, date_updated, result in executor.map(_fetch_one, pending):
            if result is None:
                failures += 1
            else:
                cache[task_id] = {"date_updated": date_updated, "instance": result}
                fetched_instances.append(result)

    total = len(pending)
    # Only raise on majority failure if there's more than 1 task: a single isolated failure
    # is a normal skip, not evidence of systemic ClickUp outage. The percentage-based threshold
    # only carries meaning with sample size > 1.
    if total > 1 and failures / total > FAILURE_THRESHOLD:
        raise RuntimeError(
            f"Fallaron {failures} de {total} llamadas a get_task_detail — no se publica el snapshot."
        )

    for tid in list(cache.keys()):
        if tid not in seen_ids:
            del cache[tid]

    return reused + fetched_instances
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: PASS (todos los tests del archivo, incluidos los 8 preexistentes de `fetch_instances` sin ninguna modificación, y los 5 nuevos de cache)

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "perf: cache incremental de fetch_instances por date_updated"
```

---

## Task 9: Histórico embebido en el snapshot + helpers de Upstash (`generar_snapshot_panel.py`)

**Files:**
- Modify: `generar_snapshot_panel.py:190-244`
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Consumes: `fetch_instances(..., cache=...)` (Task 8).
- Produces: `_upstash_get(key: str, upstash_url: str, upstash_token: str)`, `_upstash_set(key: str, value, upstash_url: str, upstash_token: str) -> None`, `build_snapshot(instances: list, historico: list = None) -> dict` (ahora incluye `"historico"`), `generate(excel_path: str, año: int = None) -> dict` (ahora lee/escribe `panel:instances_cache` y lee `panel:historico_no_ejecutadas`).

- [ ] **Step 1: Write the failing test**

Agregar en `tests/test_generar_snapshot_panel.py`:

```python
def test_upstash_get_devuelve_el_campo_result():
    with patch("generar_snapshot_panel.requests.get") as mock_get:
        mock_get.return_value.json.return_value = {"result": '{"a": 1}'}
        mock_get.return_value.raise_for_status = lambda: None
        result = generar_snapshot_panel._upstash_get("some:key", "https://x.upstash.io", "tok123")
    mock_get.assert_called_once_with(
        "https://x.upstash.io/get/some:key", headers={"Authorization": "Bearer tok123"}
    )
    assert result == '{"a": 1}'


def test_upstash_set_envia_post_con_bearer_token_y_json():
    with patch("generar_snapshot_panel.requests.post") as mock_post:
        mock_post.return_value.raise_for_status = lambda: None
        generar_snapshot_panel._upstash_set("some:key", {"a": 1}, "https://x.upstash.io", "tok123")
    args, kwargs = mock_post.call_args
    assert args[0] == "https://x.upstash.io/set/some:key"
    assert kwargs["headers"]["Authorization"] == "Bearer tok123"
    assert kwargs["data"] == b'{"a": 1}'


def test_build_snapshot_incluye_historico_vacio_por_default():
    snapshot = generar_snapshot_panel.build_snapshot([{"cod": 1}])
    assert snapshot["historico"] == []


def test_build_snapshot_incluye_historico_cuando_se_provee():
    snapshot = generar_snapshot_panel.build_snapshot([], historico=[{"cod": 61, "sucursal": "CDE"}])
    assert snapshot["historico"] == [{"cod": 61, "sucursal": "CDE"}]


def test_generate_lee_historico_y_cache_y_los_persiste(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")

    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "sucursal": "CDE", "area": "TESORERÍA", "frecuencia": "Diario"}]
    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = []

    def fake_upstash_get(key, url, token):
        if key == "panel:historico_no_ejecutadas":
            return '[{"cod": 61, "sucursal": "CDE"}]'
        return None

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", side_effect=fake_upstash_get), \
         patch("generar_snapshot_panel._upstash_set") as mock_upstash_set, \
         patch("generar_snapshot_panel.publish_snapshot"):
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    assert snapshot["historico"] == [{"cod": 61, "sucursal": "CDE"}]
    mock_upstash_set.assert_called_once_with("panel:instances_cache", {}, "https://x.upstash.io", "tok123")
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -k "upstash or historico" -v`
Expected: FAIL con `AttributeError: module 'generar_snapshot_panel' has no attribute '_upstash_get'`

- [ ] **Step 3: Write minimal implementation**

En `generar_snapshot_panel.py`, reemplazar `build_snapshot`, `publish_snapshot` y `generate` por:

```python
def build_snapshot(instances: list, historico: list = None) -> dict:
    """Construye el snapshot con timestamp de generación, instancias, y el
    histórico de tareas archivadas como NO EJECUTADO (ver
    archivar_no_ejecutadas.py) para la pestaña "Histórico" del panel."""
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "instances": instances,
        "historico": historico or [],
    }


def _upstash_get(key: str, upstash_url: str, upstash_token: str):
    r = requests.get(f"{upstash_url}/get/{key}", headers={"Authorization": f"Bearer {upstash_token}"})
    r.raise_for_status()
    return r.json().get("result")


def _upstash_set(key: str, value, upstash_url: str, upstash_token: str) -> None:
    r = requests.post(
        f"{upstash_url}/set/{key}",
        headers={"Authorization": f"Bearer {upstash_token}"},
        data=json.dumps(value).encode("utf-8"),
    )
    r.raise_for_status()


def publish_snapshot(snapshot: dict, upstash_url: str, upstash_token: str) -> None:
    """Publica el snapshot a Upstash Redis via REST API."""
    _upstash_set("panel:snapshot", snapshot, upstash_url, upstash_token)


def generate(excel_path: str, año: int = None) -> dict:
    """Orquesta la generación del snapshot: lee Excel, consulta ClickUp, construye y publica."""
    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]
    upstash_url = os.environ["UPSTASH_REDIS_REST_URL"]
    upstash_token = os.environ["UPSTASH_REDIS_REST_TOKEN"]
    client = ClickUpClient(api_key)

    if año is None:
        año = datetime.now(timezone.utc).year

    all_tasks = parse_excel(excel_path)
    excel_lookup = build_excel_lookup(all_tasks)
    empresas = set(t["empresa"] for t in all_tasks if t.get("empresa"))

    print(f"\nGenerando snapshot del Panel de Control (año {año})...")
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    cache_raw = _upstash_get("panel:instances_cache", upstash_url, upstash_token)
    cache = json.loads(cache_raw) if cache_raw else {}

    instances = fetch_instances(client, excel_lookup, año, empresas, space_id, cache=cache)

    historico_raw = _upstash_get("panel:historico_no_ejecutadas", upstash_url, upstash_token)
    historico = json.loads(historico_raw) if historico_raw else []

    snapshot = build_snapshot(instances, historico)
    publish_snapshot(snapshot, upstash_url, upstash_token)
    _upstash_set("panel:instances_cache", cache, upstash_url, upstash_token)
    print(f"Snapshot publicado: {len(instances)} instancias.")
    return snapshot
```

Además, actualizar los 2 tests existentes que llaman a `generate(...)` sin mockear `_upstash_get`/`_upstash_set` (hoy harían una llamada de red real). En `tests/test_generar_snapshot_panel.py`:

En `test_generate_orchestrates_excel_clickup_and_publish`, agregar dos `patch` al `with`:

```python
    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", return_value=None), \
         patch("generar_snapshot_panel._upstash_set") as mock_upstash_set, \
         patch("generar_snapshot_panel.publish_snapshot") as mock_publish:
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    mock_client.get_space_by_name.assert_called_once_with("team1", generar_snapshot_panel.CLICKUP_SPACE_NAME)
    mock_publish.assert_called_once()
    mock_upstash_set.assert_called_once_with("panel:instances_cache", {}, "https://x.upstash.io", "tok123")
    assert snapshot["instances"] == []
    assert snapshot["historico"] == []
```

En `test_generate_resolves_frecuencia_per_sucursal_not_globally_by_cod`, reemplazar el bloque `with` (el resto de la función no cambia):

```python
    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", return_value=None), \
         patch("generar_snapshot_panel._upstash_set"), \
         patch("generar_snapshot_panel.publish_snapshot"):
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)
```

En `test_generate_resolves_frecuencia_per_sector_when_same_cod_and_sucursal`, reemplazar el bloque `with` de la misma forma (el resto de la función no cambia):

```python
    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", return_value=None), \
         patch("generar_snapshot_panel._upstash_set"), \
         patch("generar_snapshot_panel.publish_snapshot"):
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)
```

- [ ] **Step 4: Run test to verify it passes**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: PASS (todos los tests del archivo)

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "feat: embeber histórico de no ejecutadas en el snapshot del panel"
```

---

## Task 10: Pestaña "Histórico" en el panel (`render.js`, `app.js`, `index.html`)

**Files:**
- Modify: `panel/js/render.js`, `panel/js/app.js`, `panel/index.html`
- Test: `panel/js/render.test.js`

**Interfaces:**
- Consumes: `snapshot.historico` (array de `{empresa, sucursal, sector_lista, cod, nombre, periodo, due_date, archivado_en}`, producido en Task 9); `escapeHtml` de `charts.js`.
- Produces: `renderHistorico(container, historico, { orden, busqueda }) -> void` (setea `container.innerHTML`).

- [ ] **Step 1: Write the failing test**

Agregar en `panel/js/render.test.js`:

```javascript
import { renderResumen, renderDesglose, renderHistorico } from "./render.js";

function historicoBase(over) {
  return {
    empresa: "APOLO IMPORT SA", sucursal: "CDE", sector_lista: "Tarea 61: Verificacion cierres",
    cod: 61, nombre: "Verificacion cierres", periodo: "2026-06-15",
    due_date: "2026-06-16T02:59:59+00:00", archivado_en: "2026-07-05T09:13:00+00:00",
    ...over,
  };
}

test("renderHistorico: muestra estado vacío cuando no hay registros", () => {
  const container = {};
  renderHistorico(container, [], { orden: null, busqueda: "" });
  assert.match(container.innerHTML, /No hay tareas archivadas todavía/);
});

test("renderHistorico: filtra por texto libre en nombre y sucursal", () => {
  const historico = [
    historicoBase({ cod: 61, nombre: "Verificacion cierres", sucursal: "CDE" }),
    historicoBase({ cod: 30, nombre: "Arqueo caja", sucursal: "VILLA ELISA" }),
  ];
  const container = {};
  renderHistorico(container, historico, { orden: null, busqueda: "arqueo" });
  assert.match(container.innerHTML, /Arqueo caja/);
  assert.doesNotMatch(container.innerHTML, /Verificacion cierres/);
});

test("renderHistorico: ordena por columna", () => {
  const historico = [
    historicoBase({ cod: 61, nombre: "B tarea" }),
    historicoBase({ cod: 30, nombre: "A tarea" }),
  ];
  const container = {};
  renderHistorico(container, historico, { orden: { campo: "nombre", dir: "asc" }, busqueda: "" });
  const posicionA = container.innerHTML.indexOf("A tarea");
  const posicionB = container.innerHTML.indexOf("B tarea");
  assert.ok(posicionA < posicionB && posicionA !== -1);
});
```

(Nota: `render.test.js` ya importa `test` de `node:test` y `assert` de `node:assert/strict` en sus líneas 1-2 — no duplicar esos imports, solo agregar `renderHistorico` al import existente de `render.js` en la línea 3.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd panel && node --test js/render.test.js`
Expected: FAIL con `SyntaxError` o `undefined is not a function` (`renderHistorico` no existe todavía en `render.js`)

- [ ] **Step 3: Write minimal implementation**

En `panel/js/render.js`, agregar al final del archivo:

```javascript
export function renderHistorico(container, historico, { orden, busqueda }) {
  let filas = historico;

  if (busqueda) {
    const q = busqueda.toLowerCase();
    filas = filas.filter((h) =>
      String(h.cod).includes(q) || h.nombre.toLowerCase().includes(q) ||
      h.sucursal.toLowerCase().includes(q) || h.empresa.toLowerCase().includes(q));
  }
  if (orden) {
    const { campo, dir } = orden;
    filas = [...filas].sort((a, b) => {
      const va = a[campo] ?? "", vb = b[campo] ?? "";
      const cmp = va > vb ? 1 : va < vb ? -1 : 0;
      return dir === "asc" ? cmp : -cmp;
    });
  }

  container.innerHTML = `
    <input type="search" id="historico-buscador" placeholder="Buscar por código, nombre, sucursal o empresa" value="${escapeHtml(busqueda ?? "")}" />
    ${filas.length === 0 ? `<p class="estado-vacio">No hay tareas archivadas todavía.</p>` : `
      <div class="tabla-scroll"><table><thead><tr>
        ${encabezadoOrdenable("empresa", "Empresa", orden)}
        ${encabezadoOrdenable("sucursal", "Sucursal", orden)}
        ${encabezadoOrdenable("sector_lista", "Sector", orden)}
        ${encabezadoOrdenable("cod", "Código", orden)}
        ${encabezadoOrdenable("nombre", "Nombre", orden)}
        ${encabezadoOrdenable("periodo", "Período", orden)}
        ${encabezadoOrdenable("due_date", "Fecha Vencimiento", orden)}
        ${encabezadoOrdenable("archivado_en", "Fecha Archivado", orden)}
      </tr></thead><tbody>
        ${filas.map((h) => `
          <tr>
            <td>${escapeHtml(h.empresa)}</td><td>${escapeHtml(h.sucursal)}</td><td>${escapeHtml(h.sector_lista ?? "")}</td>
            <td>${h.cod}</td><td>${escapeHtml(h.nombre)}</td><td>${escapeHtml(h.periodo)}</td>
            <td>${formatFechaVencimiento(h.due_date)}</td><td>${formatFechaVencimiento(h.archivado_en)}</td>
          </tr>`).join("")}
      </tbody></table></div>`}
  `;
}
```

(`encabezadoOrdenable` y `formatFechaVencimiento` ya existen como funciones privadas en `render.js`, reusadas tal cual.)

- [ ] **Step 4: Run test to verify it passes**

Run: `cd panel && node --test js/render.test.js`
Expected: PASS (todos los tests de `render.test.js`)

- [ ] **Step 5: Wire la pestaña en `app.js` e `index.html`**

En `panel/index.html`, agregar el botón de tab y la sección:

```html
    <nav id="tabs">
      <button data-tab="resumen" class="tab-active">Resumen</button>
      <button data-tab="desglose">Desglose</button>
      <button data-tab="anomalias">Anomalías</button>
      <button data-tab="historico">Histórico</button>
      <span id="tabs-indicador" aria-hidden="true"></span>
    </nav>
```

```html
      <div id="main-contenido">
        <section id="tab-resumen" class="tab-panel"></section>
        <section id="tab-desglose" class="tab-panel" hidden></section>
        <section id="tab-anomalias" class="tab-panel" hidden></section>
        <section id="tab-historico" class="tab-panel" hidden></section>
      </div>
```

En `panel/js/app.js`:

1. Actualizar el import de `render.js` (línea 2):

```javascript
import { renderResumen, renderDesglose, renderAnomalias, renderHistorico } from "./render.js";
```

2. Agregar campos al `state` (junto a `anomaliasOrden`/`anomaliasBusqueda`):

```javascript
  historicoOrden: null,
  historicoBusqueda: "",
```

3. Agregar una función helper junto a `instanciasFiltradas()`:

```javascript
function historicoFiltrado() {
  return (state.snapshot.historico || []).filter((h) => {
    if (state.empresa !== "todas" && h.empresa !== state.empresa) return false;
    if (state.sucursal !== "todas" && h.sucursal !== state.sucursal) return false;
    return true;
  });
}
```

4. En `rerender()`, agregar la llamada junto a las otras 3 (después de `renderAnomalias`):

```javascript
  renderHistorico(document.getElementById("tab-historico"), historicoFiltrado(), {
    orden: state.historicoOrden, busqueda: state.historicoBusqueda,
  });
```

5. En `wireFiltros()`, agregar las entradas correspondientes a los dos mapas ya existentes:

```javascript
  const BUSQUEDA_STATE_KEY = { "desglose-buscador": "desgloseBusqueda", "anomalias-buscador": "anomaliasBusqueda", "historico-buscador": "historicoBusqueda" };
  const ORDEN_STATE_KEY = { "tab-desglose": "desgloseOrden", "tab-anomalias": "anomaliasOrden", "tab-historico": "historicoOrden" };
```

- [ ] **Step 6: Correr toda la suite de JS para verificar que nada se rompió**

Run: `cd panel && npm test`
Expected: PASS (todos los `.test.js` de `panel/js/`)

- [ ] **Step 7: Commit**

```bash
git add panel/js/render.js panel/js/render.test.js panel/js/app.js panel/index.html
git commit -m "feat: pestaña Histórico en el Panel de Control"
```

---

## Task 11: Sacar el cron de respaldo de `renovar_diario.yml`

**Files:**
- Modify: `.github/workflows/renovar_diario.yml`

**Interfaces:** Ninguna (solo config de GitHub Actions, sin tests — convención del proyecto).

- [ ] **Step 1: Editar el workflow**

En `.github/workflows/renovar_diario.yml`, reemplazar:

```yaml
on:
  schedule:
    - cron: '13 6 * * *'   # 3:13 AM Paraguay (UTC-3) - primario, con colchon por atrasos del scheduler de GitHub
    - cron: '13 9 * * *'   # 6:13 AM Paraguay (UTC-3) - respaldo idempotente si el primario se atraso o no corrio
  workflow_dispatch:         # permite disparar manualmente desde la UI de GitHub
```

por:

```yaml
on:
  schedule:
    - cron: '13 6 * * *'   # 3:13 AM Paraguay (UTC-3) - unico disparo diario
  workflow_dispatch:         # permite disparar manualmente desde la UI de GitHub
```

El resto del archivo (los dos steps por empresa con `continue-on-error`, el step final que falla el job si alguna falló) no cambia.

- [ ] **Step 2: Validar el YAML**

Run: `python -c "import yaml; yaml.safe_load(open('.github/workflows/renovar_diario.yml', encoding='utf-8'))"`
Expected: sin errores

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/renovar_diario.yml
git commit -m "chore: sacar el cron de respaldo diario de renovar_tareas"
```

---

## Task 12: Documentar en `CLAUDE.md`

**Files:**
- Modify: `CLAUDE.md`

**Interfaces:** Ninguna (documentación).

- [ ] **Step 1: Agregar sección nueva**

Insertar una sección nueva en `CLAUDE.md`, después de la sección "Panel de Control (dashboard web)" y antes de "GitHub Actions (automatización en la nube)":

```markdown
## Archivado de tareas no ejecutadas

Las tareas Diario/Semanal/Quincenal/Mensual que nunca se cierran dentro de su período quedaban abiertas indefinidamente en ClickUp (vencidas en rojo para siempre), ensuciando la vista de las Lists. `archivar_no_ejecutadas.py` corre mensualmente (día 5, `.github/workflows/archivar_no_ejecutadas.yml`) y cambia el status de esas tareas a **NO EJECUTADO** (`type: closed`, agregado a `STATUSES` en `clickup_api.py`) — nunca las elimina, solo las cierra con un status distinto de `EJECUTADO`.

- **Alcance:** solo frecuencias Diario/Semanal/Quincenal/Mensual. Trimestral/Cuatrimestral/Semestral/Anual y `S/necesidad` quedan fuera.
- **Excepción:** `COD_EXCLUIDOS = {2}` en `archivar_no_ejecutadas.py` — la Tarea 2 (Conciliación Banco) nunca se archiva por estar vencida, puede cerrarse legítimamente más adelante.
- **Corte temporal:** cualquier instancia candidata cuyo `due_date` sea anterior al primer día del mes en curso (hora Paraguay).
- **% de cumplimiento sin cambios:** `isCumplida` (`panel/js/metrics.js`) trata `NO EJECUTADO` igual que una vencida-sin-cerrar (nunca cuenta como cumplida) — archivar una tarea no altera el % de un mes ya calculado.
- **Histórico:** clave Upstash acumulativa `panel:historico_no_ejecutadas`, escrita por `archivar_no_ejecutadas.py`, embebida en `panel:snapshot` (`generar_snapshot_panel.py`) y mostrada en la pestaña "Histórico" del panel — registro de auditoría de cuándo se archivó cada tarea, sobrevive incluso si la tarea se llegara a borrar de ClickUp más adelante.
- Uso manual: `python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --dry-run` (o sin `--dry-run` para aplicar; `--empresa "X"` para acotar).

## Cache incremental del snapshot del panel

`generar_snapshot_panel.py:fetch_instances` cachea en Upstash (clave `panel:instances_cache`) las instancias ya fetcheadas, invalidando por `date_updated` de ClickUp — evita repetir `get_task_detail` (la llamada cara) para instancias que no cambiaron desde la corrida anterior, reduciendo el volumen de requests en estado estable (la mayoría de las tareas del año ya están cerradas y sin cambios). Si el cache se pierde o corrompe, el próximo run simplemente refetchea todo (mismo comportamiento y costo que sin cache, sin riesgo de corrección).

Spec completo de ambos cambios: `docs/superpowers/specs/2026-07-30-archivado-no-ejecutadas-design.md`.
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar archivado de no ejecutadas y cache de snapshot"
```

---

## Self-Review (completado por el autor del plan)

**Cobertura del spec:** los 8 cambios del spec (`docs/superpowers/specs/2026-07-30-archivado-no-ejecutadas-design.md`) están cubiertos: status nuevo (Task 1), script de archivado completo (Tasks 4-6), workflow (Task 7), fix de `isCumplida` (Task 3), campo `status` en `instance_to_dict` (Task 2), histórico embebido + pestaña del panel (Tasks 9-10), cache incremental (Task 8), y remover el cron de respaldo (Task 11). Documentación en Task 12.

**Placeholders:** ninguno — cada step tiene código completo, sin "TBD"/"similar a".

**Consistencia de tipos:** `es_candidata(task, frecuencia, cod, cutoff)` (Task 4) se usa igual en `procesar_lista` (Task 5). `fetch_instances(..., cache=None)` (Task 8) se consume igual en `generate()` (Task 9). `renderHistorico(container, historico, {orden, busqueda})` (Task 10) recibe exactamente los campos que produce el histórico de Task 6/9 (`empresa, sucursal, sector_lista, cod, nombre, periodo, due_date, archivado_en`) — verificado que los nombres de clave coinciden en las tres capas (Python → Upstash → JS).

**Orden de tareas:** Task 5 depende de Task 4; Task 6 depende de Task 5; Task 9 depende de Task 8 (ambas tocan `generar_snapshot_panel.py`, en ese orden evita conflictos de merge dentro del mismo archivo); Task 10 depende de Task 9 (consume `snapshot.historico`). Tasks 1, 2, 3, 7, 11, 12 no tienen dependencias entre sí y podrían reordenarse, pero se dejan en este orden por legibilidad del plan.
