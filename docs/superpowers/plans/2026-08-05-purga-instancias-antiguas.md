# Purga de Instancias Antiguas — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Borrar de ClickUp las tareas `NO EJECUTADO` con más de 60 días desde su período, guardando antes el detalle completo en Upstash, para que el Panel de Control siga mostrando exactamente los mismos datos sin depender de que la tarea siga existiendo en ClickUp. `EJECUTADO` queda fuera de esta purga (riesgo de perder adjuntos/imágenes que `instance_to_dict` no captura).

**Architecture:** Un script nuevo (`purgar_instancias_antiguas.py`) recorre el Space de ClickUp igual que `archivar_no_ejecutadas.py`, detecta subtareas NO EJECUTADO y vencidas hace 60+ días, persiste su detalle completo (reusando `instance_to_dict` de `generar_snapshot_panel.py`) en una clave nueva de Upstash **antes** de borrarlas de ClickUp, y agrupa la persistencia por sucursal para acotar el riesgo de una escritura fallida. `generar_snapshot_panel.py` se modifica para mezclar esas instancias archivadas con las que siguen vivas en ClickUp antes de calcular el snapshot — `metrics.js`/`render.js` no cambian porque el shape es idéntico.

**Tech Stack:** Python 3.11, `requests` (Upstash REST API), `pytest` + `unittest.mock`, GitHub Actions.

## Global Constraints

- Frecuencias incluidas: `Diario`, `Semanal`, `Quincenal`, `Mensual` (mismas que `archivar_no_ejecutadas.py`).
- Códigos excluidos siempre: `{2, 10, 29, 159, 69}` — pueden cerrarse legítimamente mucho después de vencidos.
- Umbral de antigüedad: 60 días corridos desde `due_date` (aproximación de "2 meses", sin agregar la dependencia `dateutil`).
- Nunca se tocan tareas contenedoras (`parent is None`).
- Persistir en Upstash **siempre antes** de llamar `delete_task` — nunca al revés.
- Deduplicar por clave natural `(empresa, sucursal, cod, periodo)`, no por `task_id`.
- Todo script nuevo sigue el patrón ya establecido: `--dry-run`, `--empresa` (nargs+), `try/except` por sucursal que no aborta las demás, `sys.exit(1)` si algo falló.
- Spec de referencia: `docs/superpowers/specs/2026-08-05-purga-instancias-antiguas-design.md`.

---

## Task 1: Funciones puras de elegibilidad (`purgar_instancias_antiguas.py`)

**Files:**
- Create: `purgar_instancias_antiguas.py`
- Test: `tests/test_purgar_instancias_antiguas.py`

**Interfaces:**
- Produces:
  - `PARAGUAY_TZ: timezone` — `timezone(timedelta(hours=-3))`
  - `FRECUENCIAS_PURGABLES: set[str]` — `{"Diario", "Semanal", "Quincenal", "Mensual"}`
  - `COD_EXCLUIDOS: set[int]` — `{2, 10, 29, 159, 69}`
  - `ESTADOS_PURGABLES: set[str]` — `{"no ejecutado"}`
  - `UMBRAL_DIAS: int` — `60`
  - `cutoff_actual(ahora: datetime = None) -> datetime`
  - `es_purgable(task: dict, frecuencia: str, cod: int, cutoff: datetime) -> bool`
  - `clave_natural(empresa: str, sucursal: str, cod: int, periodo: str) -> tuple`

- [ ] **Step 1: Write the failing tests**

Create `tests/test_purgar_instancias_antiguas.py`:

```python
from datetime import datetime, timezone, timedelta
import purgar_instancias_antiguas
from purgar_instancias_antiguas import (
    cutoff_actual, es_purgable, clave_natural,
    FRECUENCIAS_PURGABLES, COD_EXCLUIDOS, ESTADOS_PURGABLES, UMBRAL_DIAS, PARAGUAY_TZ,
)

CUTOFF = datetime(2026, 8, 1, tzinfo=timezone.utc)


def _task(status="no ejecutado", due_date="1780000000000"):
    return {"status": {"status": status}, "due_date": due_date}


def test_frecuencias_purgables_no_incluye_baja_frecuencia_ni_bajo_demanda():
    assert FRECUENCIAS_PURGABLES == {"Diario", "Semanal", "Quincenal", "Mensual"}


def test_cod_excluidos_incluye_los_cinco_codigos():
    assert COD_EXCLUIDOS == {2, 10, 29, 159, 69}


def test_estados_purgables_incluye_solo_no_ejecutado():
    assert ESTADOS_PURGABLES == {"no ejecutado"}


def test_umbral_dias_es_60():
    assert UMBRAL_DIAS == 60


def test_cutoff_actual_resta_umbral_dias_a_ahora():
    ahora = datetime(2026, 8, 15, 14, 30, tzinfo=PARAGUAY_TZ)
    resultado = cutoff_actual(ahora)
    assert resultado == ahora - timedelta(days=60)


def test_cutoff_actual_usa_ahora_real_si_no_se_pasa_argumento():
    resultado = cutoff_actual()
    assert resultado.tzinfo is not None


def test_es_purgable_true_para_status_no_ejecutado_frecuencia_purgable_y_vencida():
    assert es_purgable(_task(status="no ejecutado"), "Mensual", cod=61, cutoff=CUTOFF) is True


def test_es_purgable_false_para_status_ejecutado():
    """EJECUTADO se excluye a proposito (2026-08-05): instance_to_dict no
    captura adjuntos/imagenes, y las tareas EJECUTADO suelen tenerlos
    cargados por el auditor -- borrarlas de ClickUp los perderia para
    siempre. NO EJECUTADO no arriesga esto porque nunca se ejecuto."""
    assert es_purgable(_task(status="ejecutado"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_purgable_false_para_status_pendiente():
    assert es_purgable(_task(status="pendiente"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_purgable_false_para_status_en_ejecucion():
    assert es_purgable(_task(status="en ejecución"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_purgable_false_para_frecuencia_no_purgable():
    assert es_purgable(_task(), "Trimestral", cod=80, cutoff=CUTOFF) is False


def test_es_purgable_false_para_frecuencia_bajo_demanda():
    assert es_purgable(_task(), "S/necesidad", cod=96, cutoff=CUTOFF) is False


def test_es_purgable_false_para_cod_excluido():
    for cod in (2, 10, 29, 159, 69):
        assert es_purgable(_task(), "Mensual", cod=cod, cutoff=CUTOFF) is False


def test_es_purgable_false_si_no_tiene_due_date():
    assert es_purgable(_task(due_date=None), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_purgable_false_si_due_date_es_posterior_al_corte():
    # 1786838400000 ms == 2026-08-16, posterior al corte (2026-08-01)
    assert es_purgable(_task(due_date="1786838400000"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_clave_natural_devuelve_tupla_empresa_sucursal_cod_periodo():
    assert clave_natural("APOLO IMPORT SA", "CDE", 61, "2026-07-15") == ("APOLO IMPORT SA", "CDE", 61, "2026-07-15")
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_purgar_instancias_antiguas.py -v`
Expected: `ModuleNotFoundError: No module named 'purgar_instancias_antiguas'` (o `ImportError` si el archivo existe vacío)

- [ ] **Step 3: Write minimal implementation**

Create `purgar_instancias_antiguas.py`:

```python
# -*- coding: utf-8 -*-
"""
Purga de ClickUp las tareas NO EJECUTADO con mas de 60 dias desde su
periodo, guardando antes el detalle completo en Upstash
(panel:instancias_archivadas) para que el Panel de Control siga mostrando
los mismos datos sin depender de que la tarea siga en ClickUp. EJECUTADO
queda fuera a proposito: instance_to_dict no captura adjuntos/imagenes, y
las tareas EJECUTADO suelen tenerlos cargados por el auditor. Corre
mensualmente el dia 5 via GitHub Actions (ver
.github/workflows/purgar_instancias_antiguas.yml).

Uso:
  python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --dry-run
  python purgar_instancias_antiguas.py --excel ci_clickup.xlsx
  python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
"""

from datetime import datetime, timezone, timedelta

PARAGUAY_TZ = timezone(timedelta(hours=-3))

FRECUENCIAS_PURGABLES = {"Diario", "Semanal", "Quincenal", "Mensual"}
# Mismo motivo que la Tarea 2 en archivar_no_ejecutadas.py: pueden cerrarse
# legitimamente mucho despues de vencidas, nunca se purgan sin importar la
# antiguedad. Agregar aca cualquier otro cod que necesite la misma excepcion.
COD_EXCLUIDOS = {2, 10, 29, 159, 69}
ESTADOS_PURGABLES = {"no ejecutado"}
UMBRAL_DIAS = 60


def cutoff_actual(ahora: datetime = None) -> datetime:
    ahora = ahora or datetime.now(PARAGUAY_TZ)
    return ahora - timedelta(days=UMBRAL_DIAS)


def es_purgable(task: dict, frecuencia: str, cod: int, cutoff: datetime) -> bool:
    """True si la tarea debe purgarse: frecuencia purgable, cod no
    exceptuado, status NO EJECUTADO (EJECUTADO se excluye a proposito, ver
    docstring del modulo), y su due_date es anterior al corte (60 dias
    atras)."""
    if frecuencia not in FRECUENCIAS_PURGABLES:
        return False
    if cod in COD_EXCLUIDOS:
        return False
    status = str(task.get("status", {}).get("status", "")).strip().lower()
    if status not in ESTADOS_PURGABLES:
        return False
    due_ms = task.get("due_date")
    if not due_ms:
        return False
    due = datetime.fromtimestamp(int(due_ms) / 1000, tz=timezone.utc)
    return due < cutoff


def clave_natural(empresa: str, sucursal: str, cod: int, periodo: str) -> tuple:
    return (empresa, sucursal, cod, periodo)
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_purgar_instancias_antiguas.py -v`
Expected: `16 passed`

- [ ] **Step 5: Commit**

```bash
git add purgar_instancias_antiguas.py tests/test_purgar_instancias_antiguas.py
git commit -m "feat: funciones de elegibilidad para purgar_instancias_antiguas.py"
```

---

## Task 2: `procesar_lista()` — detección de candidatas y armado del registro completo

**Files:**
- Modify: `purgar_instancias_antiguas.py`
- Test: `tests/test_purgar_instancias_antiguas.py`

**Interfaces:**
- Consumes: `es_purgable`, `clave_natural` (Task 1); `parse_task_name(name: str) -> tuple`, `resolve_excel_def(excel_lookup: dict, empresa: str, cod: int, sucursal: str, container_name: str) -> dict` (de `exportar_tareas.py`); `instance_to_dict(task: dict, empresa: str, sucursal: str, container_name: str, excel_lookup: dict) -> dict` (de `generar_snapshot_panel.py`)
- Produces: `procesar_lista(client, list_id: str, empresa: str, sucursal: str, excel_lookup: dict, cutoff: datetime, claves_archivadas: set, dry_run: bool) -> list[dict]` — cada elemento es `{"task_id": str, "registro": dict | None}` (`registro` es `None` si la clave natural ya estaba en `claves_archivadas`, solo falta reintentar el borrado)

- [ ] **Step 1: Write the failing tests**

Agregar a `tests/test_purgar_instancias_antiguas.py`:

```python
from unittest.mock import MagicMock
from purgar_instancias_antiguas import procesar_lista


def _excel_lookup():
    return {
        ("APOLO IMPORT SA", 61, "CDE", ""): {"frecuencia": "Diario"},
        ("APOLO IMPORT SA", 2, "CDE", ""): {"frecuencia": "Mensual"},
        ("APOLO IMPORT SA", 80, "CDE", ""): {"frecuencia": "Trimestral"},
    }


def _mock_client_con_tareas(tareas):
    client = MagicMock()
    todas = [
        {"id": "cont_1", "name": "Tarea 61: Verificacion cierres", "parent": None},
        {"id": "cont_2", "name": "Tarea 2: Conciliacion Banco", "parent": None},
        {"id": "cont_3", "name": "Tarea 80: Revision presupuesto", "parent": None},
        *tareas,
    ]
    client.get_all_tasks.return_value = todas
    por_id = {t["id"]: t for t in todas}
    client.get_task_detail.side_effect = lambda tid: {
        **por_id[tid], "custom_fields": [], "assignees": [], "checklists": [],
    }
    return client


def test_procesar_lista_detecta_candidata_nueva_y_arma_registro_completo():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1784084400000"},
    ])
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert len(candidatas) == 1
    assert candidatas[0]["task_id"] == "sub_1"
    registro = candidatas[0]["registro"]
    assert registro is not None
    assert registro["empresa"] == "APOLO IMPORT SA"
    assert registro["sucursal"] == "CDE"
    assert registro["cod"] == 61
    assert registro["periodo"] == "2026-07-15"
    assert "archivado_en" in registro
    client.get_task_detail.assert_called_once_with("sub_1")


def test_procesar_lista_candidata_ya_archivada_no_llama_get_task_detail():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1784084400000"},
    ])
    clave = ("APOLO IMPORT SA", "CDE", 61, "2026-07-15")
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas={clave}, dry_run=False)
    assert len(candidatas) == 1
    assert candidatas[0]["task_id"] == "sub_1"
    assert candidatas[0]["registro"] is None
    client.get_task_detail.assert_not_called()


def test_procesar_lista_dry_run_no_llama_get_task_detail_y_no_devuelve_candidatas(capsys):
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1784084400000"},
    ])
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=True)
    assert candidatas == []
    client.get_task_detail.assert_not_called()
    salida = capsys.readouterr().out
    assert "[DRY-RUN]" in salida
    assert "61" in salida
    assert "Verificacion cierres" in salida


def test_procesar_lista_omite_frecuencia_no_purgable():
    client = _mock_client_con_tareas([
        {"id": "sub_3", "name": "Tarea 80: Revision presupuesto - 2do Trimestre 2026",
         "parent": "cont_3", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1750000000000"},
    ])
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert candidatas == []


def test_procesar_lista_omite_cod_excluido():
    client = _mock_client_con_tareas([
        {"id": "sub_2", "name": "Tarea 2: Conciliacion Banco - Junio 2026",
         "parent": "cont_2", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1750000000000"},
    ])
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert candidatas == []


def test_procesar_lista_omite_status_pendiente():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"status": "pendiente", "type": "open"},
         "due_date": "1784084400000"},
    ])
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert candidatas == []


def test_procesar_lista_omite_due_date_posterior_al_corte():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-08-16",
         "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1786838400000"},
    ])
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert candidatas == []


def test_procesar_lista_omite_tarea_con_nombre_no_conforme(capsys):
    client = _mock_client_con_tareas([
        {"id": "sub_manual", "name": "RR.HH.", "parent": "cont_manual",
         "status": {"status": "no ejecutado", "type": "done"}, "due_date": "1750000000000"},
    ])
    client.get_all_tasks.return_value.append({"id": "cont_manual", "name": "Finanzas", "parent": None})
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert candidatas == []
    assert "[WARN]" in capsys.readouterr().out


def test_procesar_lista_continua_tras_error_en_get_task_detail(capsys):
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1784084400000"},
        {"id": "sub_1b", "name": "Tarea 61: Verificacion cierres - 2026-07-16",
         "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1784170800000"},
    ])
    client.get_task_detail.side_effect = [
        Exception("500 boom"),
        {"id": "sub_1b", "name": "Tarea 61: Verificacion cierres - 2026-07-16",
         "status": {"status": "no ejecutado", "type": "done"}, "due_date": "1784170800000",
         "custom_fields": [], "assignees": [], "checklists": []},
    ]
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert len(candidatas) == 1
    assert candidatas[0]["registro"]["periodo"] == "2026-07-16"
    assert "[ERROR]" in capsys.readouterr().out
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_purgar_instancias_antiguas.py -v -k procesar_lista`
Expected: `ImportError: cannot import name 'procesar_lista'`

- [ ] **Step 3: Write minimal implementation**

Agregar a `purgar_instancias_antiguas.py` (junto a los imports del encabezado):

```python
from datetime import datetime, timezone, timedelta

from exportar_tareas import parse_task_name, resolve_excel_def, build_excel_lookup
from generar_snapshot_panel import instance_to_dict
```

Y la función:

```python
def procesar_lista(client, list_id: str, empresa: str, sucursal: str, excel_lookup: dict,
                    cutoff: datetime, claves_archivadas: set, dry_run: bool) -> list:
    """Recorre las subtareas de una List y devuelve las candidatas a purgar.
    Cada elemento es {"task_id": ..., "registro": dict|None} -- registro es
    None si la clave natural ya estaba archivada (solo falta reintentar el
    borrado en ClickUp, no hay que volver a pedir el detalle ni persistir de
    nuevo)."""
    all_list_tasks = client.get_all_tasks(list_id, include_subtasks=True)
    containers = {t["id"]: t["name"] for t in all_list_tasks if t.get("parent") is None}
    subtasks = [t for t in all_list_tasks if t.get("parent") is not None]

    candidatas = []
    for task_ref in subtasks:
        try:
            cod_str, nombre, periodo = parse_task_name(task_ref["name"])
        except ValueError:
            print(f"  [WARN] Nombre de tarea '{task_ref['name']}' no sigue el formato 'Tarea {{cod}}: {{nombre}} - {{periodo}}' para la sucursal '{sucursal}' — se omite (probablemente una tarea ajena al sistema de auditoría).")
            continue
        cod = int(cod_str)
        container_name = containers.get(task_ref.get("parent"), "")
        excel_def = resolve_excel_def(excel_lookup, empresa, cod, sucursal, container_name)
        frecuencia = excel_def.get("frecuencia", "")
        if not es_purgable(task_ref, frecuencia, cod, cutoff):
            continue

        if dry_run:
            print(f"  [DRY-RUN] Purgaria: {empresa} / {sucursal} / Tarea {cod}: {nombre} - {periodo}")
            continue

        clave = clave_natural(empresa, sucursal, cod, periodo)
        if clave in claves_archivadas:
            candidatas.append({"task_id": task_ref["id"], "registro": None})
            continue

        try:
            detail = client.get_task_detail(task_ref["id"])
            registro = instance_to_dict(detail, empresa, sucursal, container_name, excel_lookup)
            registro["archivado_en"] = datetime.now(timezone.utc).isoformat()
        except Exception as e:
            print(f"    [ERROR] {empresa} / {sucursal} / Tarea {cod}: {nombre} - {periodo}: {e}")
            continue
        candidatas.append({"task_id": task_ref["id"], "registro": registro})

    return candidatas
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_purgar_instancias_antiguas.py -v`
Expected: `25 passed`

- [ ] **Step 5: Commit**

```bash
git add purgar_instancias_antiguas.py tests/test_purgar_instancias_antiguas.py
git commit -m "feat: procesar_lista detecta candidatas a purgar y arma el registro completo"
```

---

## Task 3: Persistencia en Upstash (`_leer_archivo` / `_escribir_archivo`)

**Files:**
- Modify: `purgar_instancias_antiguas.py`
- Test: `tests/test_purgar_instancias_antiguas.py`

**Interfaces:**
- Produces: `_leer_archivo() -> list` (lee `panel:instancias_archivadas` de Upstash, `os.environ["UPSTASH_REDIS_REST_URL"]`/`["UPSTASH_REDIS_REST_TOKEN"]`), `_escribir_archivo(archivo: list) -> None` (sobrescribe la clave completa)

- [ ] **Step 1: Write the failing tests**

Agregar a `tests/test_purgar_instancias_antiguas.py`:

```python
import json
from unittest.mock import patch
from purgar_instancias_antiguas import _leer_archivo, _escribir_archivo


def test_leer_archivo_devuelve_lista_vacia_si_no_hay_clave_previa(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("purgar_instancias_antiguas.requests.get") as mock_get:
        mock_get.return_value.json.return_value = {"result": None}
        mock_get.return_value.raise_for_status = lambda: None
        resultado = _leer_archivo()
    assert resultado == []


def test_leer_archivo_devuelve_lista_existente(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("purgar_instancias_antiguas.requests.get") as mock_get:
        mock_get.return_value.json.return_value = {"result": json.dumps([{"cod": 61}])}
        mock_get.return_value.raise_for_status = lambda: None
        resultado = _leer_archivo()
    assert resultado == [{"cod": 61}]


def test_leer_archivo_usa_la_clave_instancias_archivadas(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("purgar_instancias_antiguas.requests.get") as mock_get:
        mock_get.return_value.json.return_value = {"result": None}
        mock_get.return_value.raise_for_status = lambda: None
        _leer_archivo()
    url = mock_get.call_args.args[0]
    assert "panel:instancias_archivadas" in url


def test_escribir_archivo_hace_post_con_la_lista_completa(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("purgar_instancias_antiguas.requests.post") as mock_post:
        mock_post.return_value.raise_for_status = lambda: None
        _escribir_archivo([{"cod": 61}, {"cod": 62}])
    body = json.loads(mock_post.call_args.kwargs["data"])
    assert body == [{"cod": 61}, {"cod": 62}]
    url = mock_post.call_args.args[0]
    assert "panel:instancias_archivadas" in url
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_purgar_instancias_antiguas.py -v -k archivo`
Expected: `ImportError: cannot import name '_leer_archivo'`

- [ ] **Step 3: Write minimal implementation**

Agregar a `purgar_instancias_antiguas.py` (imports adicionales al encabezado: `import os`, `import json`, `import requests`):

```python
import os
import json
import requests
```

Y las funciones:

```python
def _leer_archivo() -> list:
    upstash_url = os.environ["UPSTASH_REDIS_REST_URL"]
    upstash_token = os.environ["UPSTASH_REDIS_REST_TOKEN"]
    headers = {"Authorization": f"Bearer {upstash_token}"}
    r = requests.get(f"{upstash_url}/get/panel:instancias_archivadas", headers=headers)
    r.raise_for_status()
    raw = r.json().get("result")
    return json.loads(raw) if raw else []


def _escribir_archivo(archivo: list) -> None:
    upstash_url = os.environ["UPSTASH_REDIS_REST_URL"]
    upstash_token = os.environ["UPSTASH_REDIS_REST_TOKEN"]
    headers = {"Authorization": f"Bearer {upstash_token}"}
    r = requests.post(
        f"{upstash_url}/set/panel:instancias_archivadas",
        headers=headers,
        data=json.dumps(archivo).encode("utf-8"),
    )
    r.raise_for_status()
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_purgar_instancias_antiguas.py -v`
Expected: `29 passed`

- [ ] **Step 5: Commit**

```bash
git add purgar_instancias_antiguas.py tests/test_purgar_instancias_antiguas.py
git commit -m "feat: leer y escribir el archivo completo de instancias purgadas en Upstash"
```

---

## Task 4: Orquestación `run()` / `main()` — persistir antes de borrar

**Files:**
- Modify: `purgar_instancias_antiguas.py`
- Test: `tests/test_purgar_instancias_antiguas.py`

**Interfaces:**
- Consumes: `cutoff_actual`, `clave_natural`, `procesar_lista`, `_leer_archivo`, `_escribir_archivo` (Tasks 1-3); `parse_excel(path: str) -> list` (de `excel_parser.py`); `build_excel_lookup(all_tasks: list) -> dict` (de `exportar_tareas.py`); `ClickUpClient` (de `clickup_api.py`); `CLICKUP_SPACE_NAME` (de `renovar_tareas.py`)
- Produces: `run(excel_path: str, empresas_filtro: list = None, dry_run: bool = False) -> None`, `main()` (CLI entry point)

- [ ] **Step 1: Write the failing tests**

Agregar a `tests/test_purgar_instancias_antiguas.py`:

```python
from purgar_instancias_antiguas import run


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
    tarea_viva = {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
                  "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
                  "due_date": "1784084400000"}
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 61: Verificacion cierres", "parent": None},
        tarea_viva,
    ]
    client.get_task_detail.side_effect = lambda tid: {
        **tarea_viva, "custom_fields": [], "assignees": [], "checklists": [],
    }
    return client


def test_run_procesa_todas_las_empresas_del_excel_por_defecto(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("purgar_instancias_antiguas.parse_excel", return_value=_excel_tasks()), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=[]), \
         patch("purgar_instancias_antiguas._escribir_archivo") as mock_escribir:
        run("dummy.xlsx")
    assert mock_client.get_lists.call_count == 2
    assert mock_client.delete_task.call_count == 2
    assert mock_escribir.call_count == 2


def test_run_persiste_antes_de_borrar(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    llamadas = []
    mock_client.delete_task.side_effect = lambda tid: llamadas.append("borrar")
    with patch("purgar_instancias_antiguas.parse_excel", return_value=[_excel_tasks()[0]]), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=[]), \
         patch("purgar_instancias_antiguas._escribir_archivo",
               side_effect=lambda a: llamadas.append("escribir")):
        run("dummy.xlsx", empresas_filtro=["APOLO IMPORT SA"])
    assert llamadas == ["escribir", "borrar"]


def test_run_no_borra_si_falla_la_persistencia(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("purgar_instancias_antiguas.parse_excel", return_value=[_excel_tasks()[0]]), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=[]), \
         patch("purgar_instancias_antiguas._escribir_archivo", side_effect=Exception("upstash caido")):
        try:
            run("dummy.xlsx", empresas_filtro=["APOLO IMPORT SA"])
            assert False, "debia salir con sys.exit(1)"
        except SystemExit as e:
            assert e.code == 1
    mock_client.delete_task.assert_not_called()


def test_run_reintenta_borrado_de_candidata_ya_archivada_sin_volver_a_escribir(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    archivo_previo = [{"empresa": "APOLO IMPORT SA", "sucursal": "CDE", "cod": 61, "periodo": "2026-07-15"}]
    with patch("purgar_instancias_antiguas.parse_excel", return_value=[_excel_tasks()[0]]), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=archivo_previo), \
         patch("purgar_instancias_antiguas._escribir_archivo") as mock_escribir:
        run("dummy.xlsx", empresas_filtro=["APOLO IMPORT SA"])
    mock_escribir.assert_not_called()
    mock_client.delete_task.assert_called_once_with("sub_1")
    mock_client.get_task_detail.assert_not_called()


def test_run_dry_run_no_llama_upstash_ni_delete_task(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    mock_client = _mock_client_dos_empresas()
    with patch("purgar_instancias_antiguas.parse_excel", return_value=_excel_tasks()), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo") as mock_leer, \
         patch("purgar_instancias_antiguas._escribir_archivo") as mock_escribir:
        run("dummy.xlsx", dry_run=True)
    mock_leer.assert_not_called()
    mock_escribir.assert_not_called()
    mock_client.delete_task.assert_not_called()


def test_run_filtra_por_empresa(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("purgar_instancias_antiguas.parse_excel", return_value=_excel_tasks()), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=[]), \
         patch("purgar_instancias_antiguas._escribir_archivo"):
        run("dummy.xlsx", empresas_filtro=["APOLO IMPORT SA"])
    mock_client.get_lists.assert_called_once_with("f1")


def test_run_avisa_si_empresa_filtro_no_existe_en_excel(monkeypatch, capsys):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("purgar_instancias_antiguas.parse_excel", return_value=_excel_tasks()), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=[]), \
         patch("purgar_instancias_antiguas._escribir_archivo"):
        run("dummy.xlsx", empresas_filtro=["APOLO IMPORT S.A."])
    salida = capsys.readouterr().out
    assert "[WARN]" in salida
    mock_client.get_lists.assert_not_called()


def test_run_continua_tras_error_en_una_sucursal_y_sale_con_codigo_1(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    mock_client.get_all_tasks.side_effect = [Exception("429 boom"), mock_client.get_all_tasks.return_value]
    with patch("purgar_instancias_antiguas.parse_excel", return_value=_excel_tasks()), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=[]), \
         patch("purgar_instancias_antiguas._escribir_archivo"):
        try:
            run("dummy.xlsx")
            assert False, "debia salir con sys.exit(1)"
        except SystemExit as e:
            assert e.code == 1
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_purgar_instancias_antiguas.py -v -k "test_run"`
Expected: `ImportError: cannot import name 'run'`

- [ ] **Step 3: Write minimal implementation**

Agregar a `purgar_instancias_antiguas.py` (imports adicionales: `import sys`, `import argparse`, `from dotenv import load_dotenv`, `from excel_parser import parse_excel`, `from clickup_api import ClickUpClient`, `from renovar_tareas import CLICKUP_SPACE_NAME`):

```python
import sys
import argparse
from dotenv import load_dotenv

from excel_parser import parse_excel
from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()
```

Y las funciones:

```python
def run(excel_path: str, empresas_filtro: list = None, dry_run: bool = False) -> None:
    """Recorre todas las empresas/sucursales del Space Control Interno,
    purga las instancias NO EJECUTADO vencidas hace 60+ dias (persistiendo su
    detalle completo en Upstash antes de borrarlas de ClickUp) y termina con
    sys.exit(1) si alguna sucursal falló, tras procesar todo lo que pudo."""
    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]
    client = ClickUpClient(api_key)

    all_tasks = parse_excel(excel_path)
    excel_lookup = build_excel_lookup(all_tasks)
    empresas = set(t["empresa"] for t in all_tasks if t.get("empresa"))
    if empresas_filtro:
        desconocidas = set(empresas_filtro) - empresas
        if desconocidas:
            print(f"[WARN] Empresa(s) no encontrada(s) en el Excel: {', '.join(sorted(desconocidas))}")
        empresas = empresas & set(empresas_filtro)

    cutoff = cutoff_actual()
    print(f"\nPurgando instancias antiguas (corte: {cutoff.date()})...")
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    archivo = [] if dry_run else _leer_archivo()
    claves_archivadas = {clave_natural(r["empresa"], r["sucursal"], r["cod"], r["periodo"]) for r in archivo}

    total_purgadas = 0
    sucursales_fallidas = []
    for folder in client.get_folders(space_id):
        if folder["name"] not in empresas:
            continue
        empresa = folder["name"]
        try:
            lists = client.get_lists(folder["id"])
        except Exception as e:
            print(f"  [ERROR] {empresa}: no se pudieron obtener las listas ({e}), se continúa con las demás empresas")
            sucursales_fallidas.append(f"{empresa} (todas las sucursales)")
            continue
        for lst in lists:
            sucursal = lst["name"]
            try:
                candidatas = procesar_lista(client, lst["id"], empresa, sucursal, excel_lookup,
                                             cutoff, claves_archivadas, dry_run)
            except Exception as e:
                print(f"  [ERROR] {empresa} / {sucursal} falló, se continúa con las demás: {e}")
                sucursales_fallidas.append(f"{empresa} / {sucursal}")
                continue

            if dry_run or not candidatas:
                continue

            nuevos = [c for c in candidatas if c["registro"] is not None]
            if nuevos:
                archivo_actualizado = archivo + [c["registro"] for c in nuevos]
                try:
                    _escribir_archivo(archivo_actualizado)
                except Exception as e:
                    print(f"  [ERROR] {empresa} / {sucursal}: no se pudo persistir el archivo, no se borra nada de esta sucursal: {e}")
                    sucursales_fallidas.append(f"{empresa} / {sucursal}")
                    continue
                archivo = archivo_actualizado
                for c in nuevos:
                    r = c["registro"]
                    claves_archivadas.add(clave_natural(r["empresa"], r["sucursal"], r["cod"], r["periodo"]))

            for c in candidatas:
                try:
                    client.delete_task(c["task_id"])
                    total_purgadas += 1
                except Exception as e:
                    print(f"    [ERROR] No se pudo borrar la tarea {c['task_id']} de {empresa} / {sucursal}: {e}")

    print(f"\nListo. {total_purgadas} tarea(s) purgada(s) en total.")
    if sucursales_fallidas:
        print(f"[WARN] {len(sucursales_fallidas)} sucursal(es) fallaron: {', '.join(sucursales_fallidas)}")
        sys.exit(1)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Purgar instancias antiguas NO EJECUTADO")
    parser.add_argument("--excel", required=True)
    parser.add_argument("--empresa", nargs="+", default=None)
    parser.add_argument("--dry-run", action="store_true", dest="dry_run")
    args = parser.parse_args()
    run(args.excel, empresas_filtro=args.empresa, dry_run=args.dry_run)


if __name__ == "__main__":
    main()
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_purgar_instancias_antiguas.py -v`
Expected: `37 passed`

- [ ] **Step 5: Commit**

```bash
git add purgar_instancias_antiguas.py tests/test_purgar_instancias_antiguas.py
git commit -m "feat: run() orquesta la purga, persistiendo en Upstash antes de borrar de ClickUp"
```

---

## Task 5: Workflow de GitHub Actions

**Files:**
- Create: `.github/workflows/purgar_instancias_antiguas.yml`

**Interfaces:**
- Consumes: `purgar_instancias_antiguas.py` (Task 4), secrets ya existentes `CLICKUP_API_KEY`, `CLICKUP_TEAM_ID`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`

- [ ] **Step 1: Create the workflow file**

Create `.github/workflows/purgar_instancias_antiguas.yml`:

```yaml
name: Purgar instancias antiguas

on:
  schedule:
    - cron: '43 9 5 * *'   # 6:43 AM Paraguay (UTC-3), dia 5 de cada mes
  workflow_dispatch:

jobs:
  purgar:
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

      - name: Purgar instancias antiguas
        env:
          CLICKUP_API_KEY: ${{ secrets.CLICKUP_API_KEY }}
          CLICKUP_TEAM_ID: ${{ secrets.CLICKUP_TEAM_ID }}
          UPSTASH_REDIS_REST_URL: ${{ secrets.UPSTASH_REDIS_REST_URL }}
          UPSTASH_REDIS_REST_TOKEN: ${{ secrets.UPSTASH_REDIS_REST_TOKEN }}
        run: |
          python purgar_instancias_antiguas.py --excel ci_clickup.xlsx
```

- [ ] **Step 2: Verify the YAML is well-formed**

Run: `python -c "import yaml; yaml.safe_load(open('.github/workflows/purgar_instancias_antiguas.yml'))"`
Expected: no output, exit code 0 (parseo exitoso)

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/purgar_instancias_antiguas.yml
git commit -m "feat: workflow mensual para purgar instancias antiguas"
```

---

## Task 6: `generar_snapshot_panel.py` — cargar instancias archivadas

**Files:**
- Modify: `generar_snapshot_panel.py`
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Consumes: `_upstash_get(key: str, upstash_url: str, upstash_token: str) -> str | None` (ya existe en el archivo)
- Produces: `_año_de_instancia(registro: dict) -> int | None`, `cargar_instancias_archivadas(año: int, upstash_url: str, upstash_token: str) -> list`

- [ ] **Step 1: Write the failing tests**

Agregar a `tests/test_generar_snapshot_panel.py`:

```python
def test_año_de_instancia_extrae_el_año_de_start_date():
    assert generar_snapshot_panel._año_de_instancia(
        {"start_date": "2026-07-15T03:00:00+00:00"}) == 2026


def test_año_de_instancia_devuelve_none_si_no_hay_start_date():
    assert generar_snapshot_panel._año_de_instancia({"start_date": None}) is None


def test_cargar_instancias_archivadas_filtra_por_año():
    archivadas = [
        {"cod": 1, "start_date": "2026-07-15T03:00:00+00:00"},
        {"cod": 2, "start_date": "2025-12-01T03:00:00+00:00"},
    ]
    with patch("generar_snapshot_panel._upstash_get", return_value=json.dumps(archivadas)):
        resultado = generar_snapshot_panel.cargar_instancias_archivadas(2026, "https://x.upstash.io", "tok123")
    assert resultado == [archivadas[0]]


def test_cargar_instancias_archivadas_devuelve_lista_vacia_si_no_hay_clave():
    with patch("generar_snapshot_panel._upstash_get", return_value=None):
        resultado = generar_snapshot_panel.cargar_instancias_archivadas(2026, "https://x.upstash.io", "tok123")
    assert resultado == []
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v -k "año_de_instancia or cargar_instancias_archivadas"`
Expected: `AttributeError: module 'generar_snapshot_panel' has no attribute '_año_de_instancia'`

- [ ] **Step 3: Write minimal implementation**

Agregar a `generar_snapshot_panel.py`, después de `_is_current_year`:

```python
def _año_de_instancia(registro: dict) -> int | None:
    """Extrae el año de start_date (ISO string) de un registro ya archivado
    -- a diferencia de _is_current_year, que lee start_date epoch-ms de la
    respuesta cruda de ClickUp, un registro archivado ya no tiene ese objeto
    crudo disponible."""
    start = registro.get("start_date")
    if not start:
        return None
    return datetime.fromisoformat(start).year


def cargar_instancias_archivadas(año: int, upstash_url: str, upstash_token: str) -> list:
    raw = _upstash_get("panel:instancias_archivadas", upstash_url, upstash_token)
    archivadas = json.loads(raw) if raw else []
    return [a for a in archivadas if _año_de_instancia(a) == año]
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: todos los tests existentes siguen en verde, más los 4 nuevos.

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "feat: cargar instancias archivadas de Upstash filtradas por año"
```

---

## Task 7: `generar_snapshot_panel.py` — `merge_instancias()`

**Files:**
- Modify: `generar_snapshot_panel.py`
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Produces: `merge_instancias(vivas: list, archivadas: list) -> list`

- [ ] **Step 1: Write the failing tests**

Agregar a `tests/test_generar_snapshot_panel.py`:

```python
def test_merge_instancias_combina_vivas_y_archivadas_sin_solapar():
    vivas = [{"empresa": "A", "sucursal": "CDE", "cod": 1, "periodo": "2026-07-15"}]
    archivadas = [{"empresa": "A", "sucursal": "CDE", "cod": 2, "periodo": "2026-05-01"}]
    resultado = generar_snapshot_panel.merge_instancias(vivas, archivadas)
    assert resultado == vivas + archivadas


def test_merge_instancias_prefiere_la_viva_si_hay_conflicto_de_clave():
    viva = {"empresa": "A", "sucursal": "CDE", "cod": 1, "periodo": "2026-07-15", "status": "ejecutado"}
    archivada_duplicada = {"empresa": "A", "sucursal": "CDE", "cod": 1, "periodo": "2026-07-15", "status": "obsoleto"}
    resultado = generar_snapshot_panel.merge_instancias([viva], [archivada_duplicada])
    assert resultado == [viva]


def test_merge_instancias_con_listas_vacias():
    assert generar_snapshot_panel.merge_instancias([], []) == []
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v -k merge_instancias`
Expected: `AttributeError: module 'generar_snapshot_panel' has no attribute 'merge_instancias'`

- [ ] **Step 3: Write minimal implementation**

Agregar a `generar_snapshot_panel.py`, después de `cargar_instancias_archivadas`:

```python
def merge_instancias(vivas: list, archivadas: list) -> list:
    """Combina instancias vivas (siguen en ClickUp) con archivadas (ya
    borradas de ClickUp, solo en Upstash), deduplicando por clave natural
    (empresa, sucursal, cod, periodo). La viva gana en caso de conflicto --
    no deberia pasar en la practica (una vez borrada de ClickUp una tarea no
    puede reaparecer en fetch_instances), pero es una guarda barata contra
    cualquier inconsistencia de timing entre corridas."""
    vistas = {(i["empresa"], i["sucursal"], i["cod"], i["periodo"]) for i in vivas}
    return vivas + [
        a for a in archivadas
        if (a["empresa"], a["sucursal"], a["cod"], a["periodo"]) not in vistas
    ]
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: todos los tests existentes siguen en verde, más los 3 nuevos.

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "feat: merge_instancias combina vivas y archivadas, la viva gana en conflicto"
```

---

## Task 8: Conectar el merge en `generate()`

**Files:**
- Modify: `generar_snapshot_panel.py:262-297` (función `generate`)
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Consumes: `cargar_instancias_archivadas`, `merge_instancias` (Tasks 6-7)
- Produces: `generate()` sin cambios de firma, pero `snapshot["instances"]` ahora incluye instancias archivadas mezcladas con las vivas

- [ ] **Step 1: Write the failing test**

Agregar a `tests/test_generar_snapshot_panel.py`:

```python
def test_generate_mezcla_instancias_archivadas_con_las_vivas(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")

    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "sucursal": "CDE",
                     "area": "TESORERÍA", "frecuencia": "Diario"}]
    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = []

    archivada = {"empresa": "APOLO IMPORT SA", "sucursal": "CDE", "cod": 61,
                 "periodo": "2026-05-01", "start_date": "2026-05-01T03:00:00+00:00"}

    def fake_upstash_get(key, url, token):
        if key == "panel:instancias_archivadas":
            return json.dumps([archivada])
        return None

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", side_effect=fake_upstash_get), \
         patch("generar_snapshot_panel._upstash_set"), \
         patch("generar_snapshot_panel.publish_snapshot"):
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    assert archivada in snapshot["instances"]
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v -k mezcla_instancias_archivadas`
Expected: `AssertionError` (`archivada` no está en `snapshot["instances"]` todavía)

- [ ] **Step 3: Write minimal implementation**

En `generar_snapshot_panel.py`, dentro de `generate()`, reemplazar:

```python
    instances = fetch_instances(client, excel_lookup, año, empresas, space_id, cache=cache)
```

por:

```python
    instances_vivas = fetch_instances(client, excel_lookup, año, empresas, space_id, cache=cache)
    instances_archivadas = cargar_instancias_archivadas(año, upstash_url, upstash_token)
    instances = merge_instancias(instances_vivas, instances_archivadas)
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: todos los tests pasan, incluido el nuevo.

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "feat: generate() mezcla instancias archivadas con las vivas de ClickUp"
```

---

## Task 9: Suite completa, documentación y cierre

**Files:**
- Modify: `CLAUDE.md`

**Interfaces:**
- Consumes: todo lo de las Tasks 1-8

- [ ] **Step 1: Correr la suite completa**

Run: `python -m pytest tests/ -v`
Expected: todos los tests pasan, sin regresiones (el conteo total sube en ~40 respecto al baseline antes de este plan).

- [ ] **Step 2: Documentar en `CLAUDE.md`**

Agregar una sección nueva `## Purga de instancias antiguas`, después de la sección existente `## Archivado de tareas no ejecutadas` (buscar el texto `Spec completo de ambos cambios:` al final de esa sección e insertar después):

```markdown
## Purga de instancias antiguas (NO EJECUTADO)

Además de la etapa anterior (vencida sin cerrar → `NO EJECUTADO`, sigue viva en ClickUp), `purgar_instancias_antiguas.py` corre mensualmente (día 5, `.github/workflows/purgar_instancias_antiguas.yml`) y **borra de ClickUp** cualquier subtarea `NO EJECUTADO` cuyo `due_date` tenga más de 60 días — guardando antes el detalle completo (mismo shape que `instance_to_dict`) en la clave Upstash `panel:instancias_archivadas`. `EJECUTADO` queda fuera a propósito: `instance_to_dict` no captura adjuntos/imágenes, y las tareas `EJECUTADO` suelen tener fotos/evidencia adjunta cargadas por el auditor que se perderían para siempre si se borraran — `NO EJECUTADO` no arriesga esto porque nunca se ejecutó.

- **Alcance:** mismas 4 frecuencias que la etapa anterior (Diario/Semanal/Quincenal/Mensual). `COD_EXCLUIDOS = {2, 10, 29, 159, 69}` — pueden cerrarse legítimamente mucho después de vencidas, nunca se purgan.
- **Umbral:** 60 días corridos desde `due_date` (aproximación de "2 meses", sin agregar la dependencia `dateutil` solo para este cálculo).
- **Persistir antes de borrar, por sucursal:** a diferencia de `archivar_no_ejecutadas.py` (que persiste al final de toda la corrida, aceptable porque cambiar de status no es destructivo), acá `delete_task` es irreversible — el registro completo tiene que estar confirmado en Upstash antes de borrar. Si la escritura a Upstash falla para una sucursal, no se borra nada de esa sucursal.
- **Deduplicación por clave natural** `(empresa, sucursal, cod, periodo)`: si una corrida anterior ya persistió el registro pero falló al borrar la tarea de ClickUp, la siguiente corrida no lo vuelve a persistir, solo reintenta el borrado.
- **`panel:instancias_archivadas` es distinta de `panel:historico_no_ejecutadas`:** la primera tiene el detalle completo de cualquier tarea `NO EJECUTADO` ya borrada de ClickUp y alimenta todas las pestañas del panel (Resumen/Desglose/Anomalías/Histórico); la segunda sigue siendo el log liviano de *cuándo* se archivó cada `NO EJECUTADO` (sin relación con este cambio), y alimenta solo la pestaña Histórico.
- **`EJECUTADO` sigue acumulándose sin límite en ClickUp** — riesgo de volumen/desorden aceptado a propósito por el riesgo de pérdida de adjuntos; revisar si en el futuro se justifica capturar adjuntos en `instance_to_dict` para poder incluirlo en la purga.
- **El panel mezcla vivas + archivadas de forma transparente:** `generar_snapshot_panel.py:generate()` combina `fetch_instances` (lo que sigue en ClickUp) con `cargar_instancias_archivadas` (lo que ya se borró), vía `merge_instancias` (la instancia viva gana en caso de conflicto de clave). Como el shape es idéntico al de una instancia viva, `metrics.js`/`render.js` no necesitan saber de dónde vino cada una — el panel muestra exactamente los mismos datos antes y después de que ClickUp pierda la tarea.
- Uso manual: `python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --dry-run` (recomendado correr así primero la primera vez, para dimensionar el volumen del backlog acumulado antes de habilitar el cron).

Spec completo: `docs/superpowers/specs/2026-08-05-purga-instancias-antiguas-design.md`.
```

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar purgar_instancias_antiguas.py y panel:instancias_archivadas"
```
