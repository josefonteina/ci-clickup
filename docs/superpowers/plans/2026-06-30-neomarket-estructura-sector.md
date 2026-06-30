# Estructura por Sector en NEOMARKET SA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Para empresas cuyo Excel trae una columna `SECTOR` (hoy solo NEOMARKET SA), agrupar varias definiciones de tarea bajo una sola Lista de ClickUp por sector (en vez de una Lista por tarea), logrando la jerarquía Space → Folder (sucursal) → Lista (sector) → Tarea de ClickUp (período de un control).

**Architecture:** El comportamiento se activa por datos (presencia de `tarea_def["sector"]`), no por nombre de empresa. Se agregan tres funciones puras en `renovar_tareas.py` (`_group_by_list`, `folder_name_for`, `list_name_for`) que tanto `renovar_tareas.py` como `create_tasks.py` usan para decidir el nombre del folder, agrupar definiciones de tarea en listas compartidas, y nombrar cada lista. La función de creación de tareas por período (`renovar_tareas.run()`) no cambia. `limpiar_tareas.py` deja de requerir que el nombre del folder empiece con el nombre de la empresa, ya que cada empresa tiene su propio Space.

**Tech Stack:** Python 3.11, pandas (excel_parser), requests (clickup_api), pytest.

## Global Constraints

- El agrupamiento se decide por la presencia de `SECTOR` en los datos de la fila, nunca por un chequeo de nombre de empresa hardcodeado.
- Con sector: folder `PANEL {SUCURSAL}` (sin prefijo de empresa), lista `{SECTOR}` tal cual viene del Excel.
- Sin sector (caso APOLO IMPORT SA, sin cambios): folder `PANEL {EMPRESA} - {SUCURSAL}`, lista `Tarea {cod}: {nombre}` — comportamiento idéntico al actual.
- El nombre de cada tarea de ClickUp (el período) no cambia: `Tarea {cod}: {nombre} - {periodo}`.
- No se modifica nada de APOLO IMPORT SA ni de la asignación de responsables.
- Dentro de una misma sucursal, se asume que todas las filas tienen sector o ninguna lo tiene (válido con los datos actuales).

---

### Task 1: `excel_parser.py` — parsear columna SECTOR

**Files:**
- Modify: `excel_parser.py`
- Test: `tests/test_excel_parser.py`

**Interfaces:**
- Produces: cada dict devuelto por `parse_excel()` gana la clave `'sector': str` (vacío si la columna no existe o la celda está vacía) — usado por Task 2.

- [ ] **Step 1: Write the failing test**

Agregar a `tests/test_excel_parser.py`:

```python
def test_parse_excel_sector_present(tmp_path):
    import pandas as pd
    data = {
        "TIPO DE TAREA": ["CAMPO"],
        "ÁREA DE CONTROL": ["Operaciones"],
        "CONTROLES ESPECÍFICOS": ["Arqueo en riñoneras de supervisores"],
        "COD.\n TAREA": [55],
        "CRITERIO 0": ["Sin anomalías"],
        "CRITERIO 1": ["Sobrante"],
        "CRITERIO 2": [None],
        "CRITERIO 3": [None],
        "CRITERIO 4": [None],
        "CRITERIO 5": [None],
        "CRITERIO 6": [None],
        "FRECUENCIA": ["Semanal"],
        "EMPRESA": ["NEOMARKET SA"],
        "SUCURSAL": ["BOX MINGA GUAZU"],
        "SECTOR": ["SALA VENTA"],
        "RESPONSABLE": [""],
        "CORREO RESPONSABLE": [""],
        "METODOLOGÍA ACTUALIZADA 2026": [""],
        "PREMISAS": [""],
        "EVIDENCIA": [""],
    }
    xl_path = tmp_path / "test.xlsx"
    pd.DataFrame(data).to_excel(xl_path, index=False)

    tasks = parse_excel(str(xl_path))
    assert tasks[0]["sector"] == "SALA VENTA"


def test_parse_excel_sector_absent_defaults_to_empty_string(tmp_path):
    import pandas as pd
    data = {
        "TIPO DE TAREA": ["ANÁLISIS"],
        "ÁREA DE CONTROL": ["Finanzas"],
        "CONTROLES ESPECÍFICOS": ["Conciliación Cuentas Banco"],
        "COD.\n TAREA": [2],
        "CRITERIO 0": ["Sin anomalías"],
        "CRITERIO 1": [None],
        "CRITERIO 2": [None],
        "CRITERIO 3": [None],
        "CRITERIO 4": [None],
        "CRITERIO 5": [None],
        "CRITERIO 6": [None],
        "FRECUENCIA": ["Mensual"],
        "EMPRESA": ["APOLO IMPORT SA"],
        "RESPONSABLE": ["CLARA AVEIRO"],
        "CORREO RESPONSABLE": ["campo8@apolo.com.py"],
        "METODOLOGÍA ACTUALIZADA 2026": [""],
        "PREMISAS": [""],
        "EVIDENCIA": [""],
    }
    xl_path = tmp_path / "test.xlsx"
    pd.DataFrame(data).to_excel(xl_path, index=False)

    tasks = parse_excel(str(xl_path))
    assert tasks[0]["sector"] == ""
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_excel_parser.py -k sector -v`
Expected: FAIL with `KeyError: 'sector'`

- [ ] **Step 3: Implement**

En `excel_parser.py`, dentro del dict que arma `parse_excel` (junto a `'sucursal': safe_str('SUCURSAL')` — agregar la línea inmediatamente después):

```python
            'sector': safe_str('SECTOR'),
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_excel_parser.py -v`
Expected: all pass (incluyendo los 2 nuevos)

- [ ] **Step 5: Run full test suite**

Run: `python -m pytest tests/ -v`
Expected: 32 passed, 1 failed (la falla preexistente y no relacionada `test_create_list_view_returns_existing_id_without_recreating`)

- [ ] **Step 6: Commit**

```bash
git add excel_parser.py tests/test_excel_parser.py
git commit -m "feat: parsear columna SECTOR del Excel"
```

---

### Task 2: Helpers de agrupación en `renovar_tareas.py`

**Files:**
- Modify: `renovar_tareas.py`
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: cada `tarea_def: dict` con las claves `sector`, `cod`, `nombre` (de Task 1 y `excel_parser.py` existente).
- Produces:
  - `_group_by_list(tareas: list[dict]) -> list[list[dict]]`
  - `folder_name_for(empresa: str, sucursal: str, tareas: list[dict]) -> str`
  - `list_name_for(group: list[dict]) -> str`
  - usadas por Task 3 y Task 4.

- [ ] **Step 1: Write the failing tests**

Agregar a `tests/test_renovar_tareas.py`:

```python
from renovar_tareas import _group_by_list, folder_name_for, list_name_for


def test_group_by_list_groups_by_sector_when_present():
    tareas = [
        {"cod": 55, "nombre": "Arqueo riñoneras", "sector": "SALA VENTA"},
        {"cod": 65, "nombre": "Arqueo fondo fijo", "sector": "SALA VENTA"},
        {"cod": 56, "nombre": "Cambio sucursales", "sector": "DEPOSITO"},
    ]
    groups = _group_by_list(tareas)
    assert len(groups) == 2
    sala_venta = next(g for g in groups if g[0]["sector"] == "SALA VENTA")
    assert {t["cod"] for t in sala_venta} == {55, 65}
    deposito = next(g for g in groups if g[0]["sector"] == "DEPOSITO")
    assert {t["cod"] for t in deposito} == {56}


def test_group_by_list_one_group_per_task_when_no_sector():
    tareas = [
        {"cod": 2, "nombre": "Conciliacion", "sector": ""},
        {"cod": 29, "nombre": "Pagos IPS", "sector": ""},
    ]
    groups = _group_by_list(tareas)
    assert len(groups) == 2
    assert sorted(g[0]["cod"] for g in groups) == [2, 29]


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

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_renovar_tareas.py -k "group_by_list or folder_name_for or list_name_for" -v`
Expected: FAIL with `ImportError: cannot import name '_group_by_list' from 'renovar_tareas'`

- [ ] **Step 3: Implement**

En `renovar_tareas.py`, agregar después de `_es_sin_anomalias` (después de la línea `return " ".join(criterio.strip().lower().split()) == "sin anomalías"`):

```python
def _group_by_list(tareas: list[dict]) -> list[list[dict]]:
    """Agrupa definiciones de tarea que comparten una Lista de ClickUp.
    Con sector: agrupa por sector. Sin sector: cada tarea es su propio grupo."""
    groups = {}
    for t in tareas:
        key = ("sector", t["sector"]) if t.get("sector") else ("cod", t["cod"])
        groups.setdefault(key, []).append(t)
    return list(groups.values())


def folder_name_for(empresa: str, sucursal: str, tareas: list[dict]) -> str:
    if any(t.get("sector") for t in tareas):
        return f"PANEL {sucursal}"
    return f"PANEL {empresa} - {sucursal}"


def list_name_for(group: list[dict]) -> str:
    if group[0].get("sector"):
        return group[0]["sector"]
    return f"Tarea {group[0]['cod']}: {group[0]['nombre']}"
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: all pass (13 = 7 anteriores + 6 nuevos)

- [ ] **Step 5: Run full test suite**

Run: `python -m pytest tests/ -v`
Expected: 38 passed, 1 failed (la falla preexistente)

- [ ] **Step 6: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: agregar helpers de agrupacion por sector (_group_by_list, folder_name_for, list_name_for)"
```

---

### Task 3: Wire-up en `renovar_tareas.py` (`_setup_infra` y `main`)

**Files:**
- Modify: `renovar_tareas.py:276-296` (función `_setup_infra`) y `renovar_tareas.py:336-357` (loop final de `main`)

**Interfaces:**
- Consumes: `_group_by_list`, `folder_name_for`, `list_name_for` (Task 2); `client.get_or_create_folder`, `client.create_list`, `client.create_custom_field`, `client.create_labels_field`, `client.create_dropdown_field`, `client.create_list_view` (ya existentes en `clickup_api.py`); `criterios_field_name`, `evidencia_field_name`, `_es_sin_anomalias`, `CUSTOM_FIELDS_DEF`, `RESULTADO_FIELD_NAME`, `RESULTADO_OPTIONS` (ya existentes en `renovar_tareas.py`).
- Produces: `_setup_infra(client, space_id, empresa, sucursal, group: list[dict]) -> tuple[str, dict]` — cambia de firma (antes recibía un solo `tarea_def` y devolvía `(list_id, field_ids, evidencia_field_ids)`; ahora recibe un `group` y devuelve `(list_id, field_ids)`). Único call site: `main()` en este mismo archivo.

- [ ] **Step 1: Reemplazar `_setup_infra`**

Reemplazar la función completa actual (líneas 276-296):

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

    for tarea_def in group:
        if tarea_def.get("criterios"):
            client.create_labels_field(list_id, criterios_field_name(tarea_def["cod"]), tarea_def["criterios"])
        for criterio in tarea_def.get("criterios", []):
            if _es_sin_anomalias(criterio):
                continue
            client.create_custom_field(list_id, evidencia_field_name(criterio), "number")

    client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)
    client.create_list_view(list_id)
    return list_id, field_ids
```

Nota: ya no recibe `año` como parámetro (no lo usaba) ni devuelve `evidencia_field_ids` (no se usaba en `main`).

- [ ] **Step 2: Actualizar el loop final de `main()`**

Reemplazar (líneas ~336-357, desde `all_tasks = parse_excel(args.excel)` hasta el cierre del `for tarea_def in suc_tasks:`):

```python
    all_tasks     = parse_excel(args.excel)
    empresa_tasks = [t for t in all_tasks if t["empresa"] == args.empresa]
    all_sucursales = sorted(set(t["sucursal"] for t in empresa_tasks if t.get("sucursal")))
    target = [args.sucursal] if args.sucursal else all_sucursales

    space_id = client.get_space_by_name(team_id, args.empresa)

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
```

- [ ] **Step 3: Verificar que el archivo importa y compila**

Run: `python -c "import renovar_tareas"`
Expected: sin errores

- [ ] **Step 4: Run full test suite**

Run: `python -m pytest tests/ -v`
Expected: 38 passed, 1 failed (la falla preexistente)

- [ ] **Step 5: Commit**

```bash
git add renovar_tareas.py
git commit -m "feat: agrupar tareas por sector en renovar_tareas (_setup_infra y main)"
```

---

### Task 4: Wire-up en `create_tasks.py` (`run` y `dry_run`)

**Files:**
- Modify: `create_tasks.py`

**Interfaces:**
- Consumes: `_group_by_list`, `folder_name_for`, `list_name_for` (Task 2, importadas de `renovar_tareas`).
- Produces: nada consumido por otras tasks (script de entrada).

- [ ] **Step 1: Importar los helpers nuevos**

En el bloque de imports de `create_tasks.py` (líneas 30-40), agregar `_group_by_list`, `folder_name_for` y `list_name_for`:

```python
from renovar_tareas import (
    CUSTOM_FIELDS_DEF,
    criterios_field_name,
    evidencia_field_name,
    _es_sin_anomalias,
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

- [ ] **Step 2: Reemplazar el loop de `dry_run()`**

Reemplazar el cuerpo del `for s in target:` en `dry_run()` (líneas 67-86):

```python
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

- [ ] **Step 3: Reemplazar el loop de `run()`**

Reemplazar el cuerpo del `for s in target:` en `run()` (líneas 124-175):

```python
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

            vista_fields = []
            for tarea_def in group:
                if tarea_def.get("criterios"):
                    fname = criterios_field_name(tarea_def["cod"])
                    print(f"  Creando campo '{fname}' ({len(tarea_def['criterios'])} criterios)...")
                    criterio_id, _ = client.create_labels_field(list_id, fname, tarea_def["criterios"])
                    vista_fields.append(criterio_id)
                for criterio in tarea_def.get("criterios", []):
                    if _es_sin_anomalias(criterio):
                        continue
                    fname = evidencia_field_name(criterio)
                    print(f"  Creando campo '{fname}'...")
                    vista_fields.append(client.create_custom_field(list_id, fname, "number"))

            print(f"  Creando campo '{RESULTADO_FIELD_NAME}'...")
            resultado_id = client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)
            vista_fields.append(resultado_id)

            print("  Creando/actualizando vista 'Vista CI'...")
            client.create_list_view(list_id, custom_field_ids=vista_fields)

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

- [ ] **Step 4: Verificar que el archivo importa y compila**

Run: `python -c "import create_tasks"`
Expected: sin errores

- [ ] **Step 5: Probar con `--dry-run` para ambas empresas**

Run: `python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --dry-run`
Expected: imprime 2 folders (`PANEL BOX MINGA GUAZU`, `PANEL BOX SAN JOSE`), cada uno con 2 listas (`SALA VENTA`, `DEPOSITO`), cada lista mostrando sus 3 tareas agrupadas.

Run: `python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --dry-run`
Expected: comportamiento idéntico al de antes de este cambio — folders `PANEL APOLO IMPORT SA - {SUCURSAL}`, una lista por tarea.

- [ ] **Step 6: Run full test suite**

Run: `python -m pytest tests/ -v`
Expected: 38 passed, 1 failed (la falla preexistente)

- [ ] **Step 7: Commit**

```bash
git add create_tasks.py
git commit -m "feat: agrupar tareas por sector en create_tasks (run y dry_run)"
```

---

### Task 5: `limpiar_tareas.py` — matching de folder sin prefijo de empresa

**Files:**
- Modify: `limpiar_tareas.py`

**Interfaces:** ninguna (script de entrada independiente).

- [ ] **Step 1: Reemplazar el filtro de folders**

Reemplazar el bloque (líneas 32-37):

```python
    prefix = f"PANEL {args.empresa} -"
    target_folders = [
        f for f in folders
        if f["name"].startswith(prefix)
        and (args.sucursal is None or f["name"].endswith(f"- {args.sucursal}"))
    ]
```

por:

```python
    def _matches_sucursal(folder_name: str, sucursal: str) -> bool:
        return folder_name == f"PANEL {sucursal}" or folder_name.endswith(f"- {sucursal}")

    target_folders = [
        f for f in folders
        if args.sucursal is None or _matches_sucursal(f["name"], args.sucursal)
    ]
```

Sin `--sucursal`, ahora se toman todos los folders del Space (ya scopeado por empresa vía `get_space_by_name`). Con `--sucursal`, matchea tanto `PANEL {SUCURSAL}` (folders con sector) como `PANEL {EMPRESA} - {SUCURSAL}` (folders sin sector, ej. Apolo).

- [ ] **Step 2: Verificar que el archivo importa y compila**

Run: `python -c "import limpiar_tareas"`
Expected: sin errores

- [ ] **Step 3: Run full test suite**

Run: `python -m pytest tests/ -v`
Expected: 38 passed, 1 failed (la falla preexistente — `limpiar_tareas.py` no tiene tests propios, no se agregan en este task)

- [ ] **Step 4: Commit**

```bash
git add limpiar_tareas.py
git commit -m "fix: limpiar_tareas ya no requiere prefijo de empresa en el nombre del folder"
```

---

### Task 6: Migración de NEOMARKET SA y validación end-to-end contra ClickUp real

**Files:** ninguno (operación + validación manual).

- [ ] **Step 1: Eliminar la estructura vieja de NEOMARKET SA**

Run: `python limpiar_tareas.py --empresa "NEOMARKET SA"`
Expected: elimina los 2 folders (`PANEL NEOMARKET SA - BOX MINGA GUAZU`, `PANEL NEOMARKET SA - BOX SAN JOSE`) con sus 6 listas y 20 tareas creadas en la sesión anterior.

- [ ] **Step 2: Recrear con la estructura nueva**

Run: `python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-06-26`
Expected: crea 2 folders (`PANEL BOX MINGA GUAZU`, `PANEL BOX SAN JOSE`), cada uno con 2 listas (`SALA VENTA`, `DEPOSITO`), 0 errores.

- [ ] **Step 3: Verificar la jerarquía en ClickUp**

Usar `clickup_get_workspace_hierarchy` (o la UI) sobre el Space `NEOMARKET SA` (`90176217379`) con `max_depth=2` y confirmar:
- Folders: `PANEL BOX MINGA GUAZU`, `PANEL BOX SAN JOSE` (sin "NEOMARKET SA" en el nombre).
- Cada folder tiene exactamente 2 listas: `SALA VENTA`, `DEPOSITO`.

- [ ] **Step 4: Verificar los campos personalizados de una lista compartida**

Usar `clickup_get_custom_fields` sobre la lista `SALA VENTA` de `PANEL BOX MINGA GUAZU` y confirmar que existen los campos de las 3 tareas que comparte (55, 65, 130): `CRITERIOS T55`, `CRITERIOS T65`, `CRITERIOS T130`, `EVIDENCIA SOBRANTE`, `EVIDENCIA FALTANTE`, `EVIDENCIA INCUMPLIMIENTO DE PROCEDIMIENTOS` (compartido entre las 3, sin duplicar), `RESULTADO`, y los 5 campos genéricos (`TIPO DE TAREA`, `AREA DE CONTROL`, `COD. TAREA`, `FRECUENCIA`, `COMENTARIOS`).

- [ ] **Step 5: Verificar que APOLO IMPORT SA no cambió**

Usar `clickup_get_workspace_hierarchy` sobre el Space `APOLO IMPORT SA` (`90176219637`) con `max_depth=2` y confirmar que los folders siguen siendo `PANEL APOLO IMPORT SA - CDE/MATRIZ/VILLA ELISA` con una lista por tarea, sin cambios respecto al estado antes de este plan.

No commit en este task — es operación + validación manual contra ClickUp real.
