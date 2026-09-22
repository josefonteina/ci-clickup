# Folder PATRIMONIALES y baja de SINERGIS SA — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que las 5 empresas con `ÁREA DE CONTROL = PATRIMONIALES` vivan como Lists de un único Folder `PATRIMONIALES` en ClickUp, sin que cambie nada de lo que el panel, el histórico y el CSV entienden por empresa y sucursal; y dar de baja SINERGIS SA.

**Architecture:** El layout Folder/List de ClickUp pasa a ser una capa de presentación. Un único builder, `mapa_ubicaciones`, traduce el Excel a `{(empresa, sucursal): (folder, lista)}`; los caminos de escritura leen ese mapa y los de lectura lo invierten con `resolver_ubicacion`. La regla se evalúa en un solo lugar, así que las dos direcciones no pueden desincronizarse.

**Tech Stack:** Python 3.13, pytest, `requests` contra ClickUp API v2, Upstash Redis REST, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-09-22-folder-patrimoniales-design.md`

## Global Constraints

- `AREA_COMO_FOLDER = "PATRIMONIALES"` — constante única, en `renovar_tareas.py`.
- Una empresa va al Folder agrupado si **todas** sus filas declaran esa área. Mezcla de áreas ⇒ `ValueError`, nunca adivinanza.
- Un par `(empresa, sucursal)` que no está en el mapa cae al **layout clásico** `(empresa, sucursal)`. Ese fallback es la razón por la que agregar el mapa no rompe ninguna empresa existente.
- `empresa` y `sucursal` no cambian de valor en ningún lado fuera de ClickUp: ni en `panel/js/*`, ni en las claves naturales `(empresa, sucursal, sector_lista, cod, periodo)`, ni en `panel:historico_no_ejecutadas`, `panel:instancias_archivadas`, `panel:instances_cache`, ni en el CSV de `exportar_tareas.py`.
- Baseline de tests antes de empezar: **461 passed**. Ninguna tarea puede bajar ese número.
- Comandos desde la raíz del repo, en PowerShell o bash: `python -m pytest tests/ -q`.

---

### Task 1: El mapa de ubicaciones (funciones puras)

Todo el resto del plan depende de esta tarea. Son funciones puras, sin red ni I/O: se testean enteras con diccionarios en memoria.

**Files:**
- Modify: `renovar_tareas.py` (agregar después de `container_name_for`, alrededor de la línea 98)
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: la lista de dicts que devuelve `excel_parser.parse_excel` (claves relevantes: `empresa`, `sucursal`, `area`).
- Produces:
  - `AREA_COMO_FOLDER: str`
  - `mapa_ubicaciones(all_tasks: list[dict]) -> dict[tuple[str, str], tuple[str, str]]`
  - `folder_name_for(mapa: dict, empresa: str) -> str`
  - `list_name_for(mapa: dict, empresa: str, sucursal: str) -> str`
  - `resolver_ubicacion(mapa: dict, folder_name: str, lista_name: str) -> tuple[str, str] | None`
  - `folders_conocidos(mapa: dict) -> set[str]`

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `tests/test_renovar_tareas.py`. El import de la primera línea del archivo hay que ampliarlo con `AREA_COMO_FOLDER, mapa_ubicaciones, list_name_for, resolver_ubicacion, folders_conocidos`.

```python
def _fila(empresa, sucursal, area, cod=1):
    """Fila mínima de Excel: mapa_ubicaciones solo mira empresa/sucursal/area."""
    return {"empresa": empresa, "sucursal": sucursal, "area": area, "cod": cod,
            "nombre": "X", "sector": "", "frecuencia": "Mensual",
            "correos": [], "criterios": []}


EXCEL_MIXTO = [
    _fila("NEOMARKET SA", "BOX LUQUE", "Finanzas"),
    _fila("NEOMARKET SA", "BOX ARATIRI", "Inventarios"),
    _fila("BETANZOS SA", "MATRIZ", "PATRIMONIALES"),
    _fila("COTA SA", "MATRIZ", "PATRIMONIALES"),
]


def test_mapa_ubicaciones_empresa_normal_conserva_folder_empresa_y_lista_sucursal():
    mapa = mapa_ubicaciones(EXCEL_MIXTO)
    assert mapa[("NEOMARKET SA", "BOX LUQUE")] == ("NEOMARKET SA", "BOX LUQUE")
    assert mapa[("NEOMARKET SA", "BOX ARATIRI")] == ("NEOMARKET SA", "BOX ARATIRI")


def test_mapa_ubicaciones_empresa_patrimonial_va_a_folder_unico_con_lista_empresa():
    mapa = mapa_ubicaciones(EXCEL_MIXTO)
    assert mapa[("BETANZOS SA", "MATRIZ")] == (AREA_COMO_FOLDER, "BETANZOS SA")
    assert mapa[("COTA SA", "MATRIZ")] == (AREA_COMO_FOLDER, "COTA SA")


def test_mapa_ubicaciones_ignora_mayusculas_y_espacios_del_area():
    mapa = mapa_ubicaciones([_fila("TIEAGRI SA", "MATRIZ", "  patrimoniales ")])
    assert mapa[("TIEAGRI SA", "MATRIZ")] == (AREA_COMO_FOLDER, "TIEAGRI SA")


def test_mapa_ubicaciones_empresa_con_areas_mezcladas_es_error():
    # Una empresa vive en un solo Folder: si el Excel no lo dice sin ambiguedad
    # es un error de carga que hay que ver, no absorber.
    mezcla = [_fila("COTA SA", "MATRIZ", "PATRIMONIALES"),
              _fila("COTA SA", "MATRIZ", "Finanzas", cod=2)]
    with pytest.raises(ValueError, match="COTA SA"):
        mapa_ubicaciones(mezcla)


def test_resolver_ubicacion_invierte_los_dos_layouts():
    mapa = mapa_ubicaciones(EXCEL_MIXTO)
    assert resolver_ubicacion(mapa, "NEOMARKET SA", "BOX LUQUE") == ("NEOMARKET SA", "BOX LUQUE")
    assert resolver_ubicacion(mapa, AREA_COMO_FOLDER, "BETANZOS SA") == ("BETANZOS SA", "MATRIZ")


def test_resolver_ubicacion_par_desconocido_es_none():
    mapa = mapa_ubicaciones(EXCEL_MIXTO)
    assert resolver_ubicacion(mapa, "GERENCIA", "Pendientes") is None
    # El folder existe pero esa lista no es de ninguna empresa del Excel.
    assert resolver_ubicacion(mapa, AREA_COMO_FOLDER, "SINERGIS SA") is None


def test_folders_conocidos_son_los_folders_que_el_excel_pide():
    assert folders_conocidos(mapa_ubicaciones(EXCEL_MIXTO)) == {"NEOMARKET SA", AREA_COMO_FOLDER}


def test_folder_y_list_name_for_leen_el_mapa():
    mapa = mapa_ubicaciones(EXCEL_MIXTO)
    assert folder_name_for(mapa, "BETANZOS SA") == AREA_COMO_FOLDER
    assert list_name_for(mapa, "BETANZOS SA", "MATRIZ") == "BETANZOS SA"
    assert folder_name_for(mapa, "NEOMARKET SA") == "NEOMARKET SA"
    assert list_name_for(mapa, "NEOMARKET SA", "BOX LUQUE") == "BOX LUQUE"


def test_empresa_fuera_del_mapa_cae_al_layout_clasico():
    # Fallback deliberado: sin este, agregar el mapa romperia cualquier call site
    # que reciba una empresa que el Excel no declara.
    assert folder_name_for({}, "APOLO IMPORT SA") == "APOLO IMPORT SA"
    assert list_name_for({}, "APOLO IMPORT SA", "CDE") == "CDE"
```

Reemplazar el test viejo `test_folder_name_for_is_empresa_name_directly` (líneas 50-52), que usa la firma anterior, por:

```python
def test_folder_name_for_is_empresa_name_directly():
    mapa = mapa_ubicaciones([_fila("NEOMARKET SA", "BOX LUQUE", "Finanzas"),
                             _fila("APOLO IMPORT SA", "CDE", "Inventarios")])
    assert folder_name_for(mapa, "NEOMARKET SA") == "NEOMARKET SA"
    assert folder_name_for(mapa, "APOLO IMPORT SA") == "APOLO IMPORT SA"
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_renovar_tareas.py -q`
Expected: FAIL con `ImportError: cannot import name 'mapa_ubicaciones' from 'renovar_tareas'`

- [ ] **Step 3: Implementar**

En `renovar_tareas.py`, inmediatamente después de `container_name_for` (línea 98):

```python
# Nombre del Folder de ClickUp que agrupa a las empresas cuya ÁREA DE CONTROL es
# esta. El layout Folder/List es solo presentación: la empresa y la sucursal que
# ve el panel, el histórico y el CSV siguen saliendo del Excel, no del nombre del
# Folder (ver docs/superpowers/specs/2026-09-22-folder-patrimoniales-design.md).
AREA_COMO_FOLDER = "PATRIMONIALES"


def _empresa_agrupada(empresa: str, tareas: list[dict]) -> bool:
    areas = {(t.get("area") or "").strip().upper() for t in tareas}
    if AREA_COMO_FOLDER not in areas:
        return False
    if areas != {AREA_COMO_FOLDER}:
        raise ValueError(
            f"La empresa '{empresa}' mezcla '{AREA_COMO_FOLDER}' con otras áreas de "
            f"control ({sorted(areas)}). Una empresa vive en un solo Folder de "
            f"ClickUp: corregí ÁREA DE CONTROL en ci_clickup.xlsx."
        )
    return True


def mapa_ubicaciones(all_tasks: list[dict]) -> dict:
    """{(empresa, sucursal): (folder_name, list_name)} para todo el Excel.

    Es el ÚNICO lugar donde se evalúa la regla de agrupación. folder_name_for,
    list_name_for y resolver_ubicacion leen este mapa, no la recalculan: si cada
    una evaluara la condición por su cuenta terminarían desincronizándose en
    silencio, el cron escribiría en un lugar y el snapshot leería de otro, y el
    síntoma sería que las tareas desaparecen del panel sin ningún error."""
    por_empresa = {}
    for t in all_tasks:
        por_empresa.setdefault(t["empresa"], []).append(t)

    mapa = {}
    for empresa, tareas in por_empresa.items():
        agrupada = _empresa_agrupada(empresa, tareas)
        for t in tareas:
            mapa[(empresa, t["sucursal"])] = (
                (AREA_COMO_FOLDER, empresa) if agrupada else (empresa, t["sucursal"])
            )
    return mapa


def folder_name_for(mapa: dict, empresa: str) -> str:
    """Folder de una empresa. Una empresa que el mapa no conoce cae al layout
    clásico (Folder = empresa), igual que antes de que existiera el mapa."""
    for (e, _sucursal), (folder, _lista) in mapa.items():
        if e == empresa:
            return folder
    return empresa


def list_name_for(mapa: dict, empresa: str, sucursal: str) -> str:
    """List de una sucursal. Par desconocido -> layout clásico (List = sucursal)."""
    return mapa.get((empresa, sucursal), (empresa, sucursal))[1]


def resolver_ubicacion(mapa: dict, folder_name: str, lista_name: str):
    """La inversa del mapa: de (Folder, List) de ClickUp a (empresa, sucursal) del
    Excel. None si ese par no corresponde a nada del Excel — una lista ajena al
    sistema de auditoría, o una empresa dada de baja."""
    for par, ubicacion in mapa.items():
        if ubicacion == (folder_name, lista_name):
            return par
    return None


def folders_conocidos(mapa: dict) -> set:
    """Nombres de Folder que el Excel pide. Permite saltear un Folder entero sin
    pedir sus listas, que es como se evita que el Folder GERENCIA (tareas manuales,
    ajenas al sistema) cueste un request y un WARN por lista en cada corrida."""
    return {folder for folder, _lista in mapa.values()}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_renovar_tareas.py -q`
Expected: PASS

- [ ] **Step 5: Verificar contra el Excel real**

Run:
```bash
python -c "import sys,io; sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8'); from excel_parser import parse_excel; from renovar_tareas import mapa_ubicaciones, folders_conocidos; m=mapa_ubicaciones(parse_excel('ci_clickup.xlsx')); print(sorted(folders_conocidos(m))); print([k for k,v in m.items() if v[0]=='PATRIMONIALES'])"
```
Expected: la lista de folders incluye `PATRIMONIALES` y las 13 empresas no agrupadas; las 5 claves agrupadas son exactamente `('BETANZOS SA','MATRIZ')`, `('CASAGRANDE SA','MATRIZ')`, `('COTA SA','MATRIZ')`, `('SANTA MONICA SA','MATRIZ')`, `('TIEAGRI SA','MATRIZ')`. Si aparece alguna otra empresa, **parar**: el Excel cambió respecto de lo medido en el spec.

- [ ] **Step 6: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: mapa de ubicaciones Excel<->ClickUp con folder PATRIMONIALES"
```

---

### Task 2: Camino de escritura (crear en el lugar nuevo)

**Files:**
- Modify: `renovar_tareas.py:545-565` (`main()`)
- Modify: `create_tasks.py:35-47` (imports), `create_tasks.py:78-95` (`dry_run`), `create_tasks.py:157-172` (`run`)
- Test: `tests/test_renovar_tareas.py`, `tests/test_create_tasks.py`

**Interfaces:**
- Consumes: `mapa_ubicaciones`, `folder_name_for`, `list_name_for` de Task 1.
- Produces: nada nuevo. Cambia a qué Folder/List escriben el cron diario y la carga inicial.

- [ ] **Step 1: Escribir los tests que fallan**

En `tests/test_renovar_tareas.py`, junto al test existente que verifica el folder de `main()` (línea ~580):

```python
def test_main_crea_la_lista_de_una_empresa_patrimonial_bajo_el_folder_agrupado(monkeypatch, mock_client):
    """El cron diario tiene que escribir en PATRIMONIALES/BETANZOS SA, no en
    BETANZOS SA/MATRIZ: si escribe en el lugar viejo, crea una List paralela
    vacia al lado de la que tiene todo el historial."""
    monkeypatch.setattr(sys, "argv", ["renovar_tareas.py", "--empresa", "BETANZOS SA",
                                       "--anio", "2026", "--excel", "x.xlsx"])
    monkeypatch.setattr("renovar_tareas.parse_excel", lambda _p: [
        {"empresa": "BETANZOS SA", "sucursal": "MATRIZ", "area": "PATRIMONIALES",
         "cod": 2, "nombre": "Conciliación", "sector": "Finanzas",
         "frecuencia": "Mensual", "correos": [], "criterios": [],
         "tipo": "Control", "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ])
    mock_client.get_or_create_folder.return_value = "folder_1"

    renovar_main()

    mock_client.get_or_create_folder.assert_called_once_with(
        mock_client.get_space_by_name.return_value, "PATRIMONIALES")
    mock_client.create_list.assert_called_once_with("folder_1", "BETANZOS SA")
```

Reusar el fixture `mock_client` y el patrón de monkeypatch del test vecino `test_main_*` ya existente en ese archivo (línea ~568): copiá de ahí los `monkeypatch.setattr` de entorno y del `ClickUpClient` que ese test ya usa, para no duplicar el andamiaje a ciegas.

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `python -m pytest tests/test_renovar_tareas.py -q -k patrimonial`
Expected: FAIL — `get_or_create_folder` fue llamado con `"BETANZOS SA"`, no con `"PATRIMONIALES"`.

- [ ] **Step 3: Implementar en `renovar_tareas.main()`**

Reemplazar (línea ~546 y ~552):

```python
    all_tasks     = parse_excel(args.excel)
    empresa_tasks = [t for t in all_tasks if t["empresa"] == args.empresa]
```
por
```python
    all_tasks     = parse_excel(args.excel)
    mapa          = mapa_ubicaciones(all_tasks)
    empresa_tasks = [t for t in all_tasks if t["empresa"] == args.empresa]
```

y
```python
    folder_id = client.get_or_create_folder(space_id, folder_name_for(args.empresa))
```
por
```python
    folder_id = client.get_or_create_folder(space_id, folder_name_for(mapa, args.empresa))
```

y dentro del `for sucursal in target:` (línea ~558):
```python
            list_id   = client.create_list(folder_id, sucursal)
```
por
```python
            list_id   = client.create_list(folder_id, list_name_for(mapa, args.empresa, sucursal))
```

- [ ] **Step 4: Implementar en `create_tasks.py`**

En el bloque de import (línea 35), agregar `mapa_ubicaciones` y `list_name_for` a la lista que ya trae `folder_name_for`.

En `dry_run` (línea ~78), después de `tasks = parse_excel(excel_path)`:
```python
    mapa = mapa_ubicaciones(tasks)
```
y reemplazar `folder_name = folder_name_for(empresa)` por `folder_name = folder_name_for(mapa, empresa)`.

Dentro del `for s in target:` de `dry_run`, reemplazar la línea del print de la lista:
```python
        print(f"  Lista: {s} | {len(groups)} tareas contenedoras a crear\n")
```
por
```python
        print(f"  Lista: {list_name_for(mapa, empresa, s)} | {len(groups)} tareas contenedoras a crear\n")
```

En `run` (línea ~157), después de `all_tasks = parse_excel(excel_path)`:
```python
    mapa = mapa_ubicaciones(all_tasks)
```
reemplazar `folder_name = folder_name_for(empresa)` por `folder_name = folder_name_for(mapa, empresa)`, y dentro del `for s in target:`:
```python
        print(f"\n  Obteniendo/creando lista '{s}'...")
        list_id = client.create_list(folder_id, s)
        _share_list_with_responsables(client, list_id, s, _responsables_for_sucursal(suc_tasks), members)
```
por
```python
        nombre_lista = list_name_for(mapa, empresa, s)
        print(f"\n  Obteniendo/creando lista '{nombre_lista}'...")
        list_id = client.create_list(folder_id, nombre_lista)
        _share_list_with_responsables(client, list_id, nombre_lista,
                                       _responsables_for_sucursal(suc_tasks), members)
```

- [ ] **Step 5: Correr toda la batería**

Run: `python -m pytest tests/ -q`
Expected: PASS, ≥ 462 tests. Si algún test de `test_create_tasks.py` falla por la firma de `folder_name_for`, actualizarlo pasando el mapa — no revertir la firma.

- [ ] **Step 6: Dry-run real contra el Excel**

Run: `python create_tasks.py --empresa "BETANZOS SA" --anio 2026 --excel ci_clickup.xlsx --dry-run`
Expected: imprime `[DRY RUN] Folder: PATRIMONIALES` y `Lista: BETANZOS SA`. No toca ClickUp.

- [ ] **Step 7: Commit**

```bash
git add renovar_tareas.py create_tasks.py tests/
git commit -m "feat: el camino de escritura usa el mapa de ubicaciones"
```

---

### Task 3: Camino de lectura (los 4 scripts de recorrido)

Los 4 hacen el mismo bloque de 5 líneas con manejo de errores distinto, así que **no** se unifica el loop: se unifica la regla (`resolver_ubicacion` / `folders_conocidos`) y cada script conserva su forma de reportar fallos.

**Files:**
- Modify: `generar_snapshot_panel.py:306-312`
- Modify: `exportar_tareas.py:198-204`
- Modify: `archivar_no_ejecutadas.py:271-283`
- Modify: `purgar_instancias_antiguas.py:213-225`
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Consumes: `mapa_ubicaciones`, `resolver_ubicacion`, `folders_conocidos` de Task 1.
- Produces: nada nuevo. Las instancias que salen siguen teniendo `empresa="BETANZOS SA"`, `sucursal="MATRIZ"`.

- [ ] **Step 1: Escribir el test que falla**

En `tests/test_generar_snapshot_panel.py` (el test es representativo de los 4; los otros 3 comparten exactamente la misma lógica de resolución):

```python
def test_fetch_instances_traduce_el_folder_agrupado_a_empresa_y_sucursal(mock_client):
    """Una instancia que vive en PATRIMONIALES/BETANZOS SA tiene que salir del
    snapshot como empresa=BETANZOS SA, sucursal=MATRIZ: el panel, el historico y
    las claves naturales no se enteran de que ClickUp la archiva agrupada."""
    mock_client.get_folders.return_value = [{"id": "f1", "name": "PATRIMONIALES"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "BETANZOS SA"}]
    # ... armar una subtarea valida con el mismo helper que usan los tests vecinos
    # de este archivo (buscar el que arma {"id","name","parent","status",...}).

    instancias = fetch_instances(mock_client, "space_1", 2026, excel_lookup, mapa)

    assert instancias[0]["empresa"] == "BETANZOS SA"
    assert instancias[0]["sucursal"] == "MATRIZ"
```

Y el test del Folder desconocido, que protege el comportamiento de `GERENCIA`:

```python
def test_fetch_instances_saltea_el_folder_desconocido_sin_pedir_sus_listas():
    mock_client.get_folders.return_value = [{"id": "fx", "name": "GERENCIA"}]
    fetch_instances(mock_client, "space_1", 2026, excel_lookup, mapa)
    mock_client.get_lists.assert_not_called()
```

- [ ] **Step 2: Correr y verificar que falla**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -q -k agrupado`
Expected: FAIL — hoy el Folder `PATRIMONIALES` no está en `empresas` y se saltea entero.

- [ ] **Step 3: Implementar en los 4 scripts**

El patrón es idéntico en los cuatro. Donde hoy dice:

```python
    for folder in client.get_folders(space_id):
        if folder["name"] not in empresas:
            print(f"  [WARN] Folder '{folder['name']}' no reconocido en el Excel — se omite.")
            continue
        empresa = folder["name"]
        for lst in client.get_lists(folder["id"]):
            sucursal = lst["name"]
```

queda:

```python
    for folder in client.get_folders(space_id):
        if folder["name"] not in folders_conocidos(mapa):
            print(f"  [WARN] Folder '{folder['name']}' no reconocido en el Excel — se omite.")
            continue
        for lst in client.get_lists(folder["id"]):
            ubicacion = resolver_ubicacion(mapa, folder["name"], lst["name"])
            if ubicacion is None:
                print(f"  [WARN] Lista '{lst['name']}' del folder '{folder['name']}' "
                      f"no corresponde a ninguna empresa del Excel — se omite.")
                continue
            empresa, sucursal = ubicacion
```

Detalles por archivo:

- `generar_snapshot_panel.py`: el WARN dice `— se omite.`; `fetch_instances` recibe el mapa como parámetro nuevo (`mapa`), que `generate()` construye junto al `excel_lookup` (línea ~437: `excel_lookup = build_excel_lookup(all_tasks)` → agregar `mapa = mapa_ubicaciones(all_tasks)`).
- `exportar_tareas.py`: el WARN dice `— se omite del export.`; el mapa se construye junto a `excel_lookup` (línea ~191).
- `archivar_no_ejecutadas.py`: **hoy no imprime WARN** en el folder desconocido (`continue` pelado, línea 272) — conservarlo así, sin agregar el print, para no cambiar el ruido de un cron mensual. El `try/except` de `get_lists` y el `sucursales_fallidas.append(f"{empresa} (todas las sucursales)")` quedan igual, pero ahora `empresa` no existe antes del loop de listas: usar `folder['name']` en ese mensaje de error.
- `purgar_instancias_antiguas.py`: mismo caso que archivar, mismo tratamiento del mensaje de error.

En los 4, borrar la variable `empresas` si queda sin uso (verificar con `grep -n "empresas" <archivo>` antes de borrarla: en varios se usa también para otra cosa).

- [ ] **Step 4: Correr toda la batería**

Run: `python -m pytest tests/ -q`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py exportar_tareas.py archivar_no_ejecutadas.py purgar_instancias_antiguas.py tests/
git commit -m "feat: los scripts de lectura resuelven (folder, lista) contra el mapa"
```

---

### Task 4: `reasignar_auditor.py`

**Files:**
- Modify: `reasignar_auditor.py:71-83` (`find_folder_id`, `find_list_id`), `:136-145` (uso en `sync_sucursal`), `:249-255` (`main`)
- Test: `tests/test_reasignar_auditor.py`

**Interfaces:**
- Consumes: `mapa_ubicaciones`, `folder_name_for`, `list_name_for` de Task 1.
- Produces: `sync_sucursal(..., space_id, dry_run=False, cods=None, mapa=None)` — `mapa` es keyword con default `None`, que se trata como `{}` y equivale al layout clásico. Ese default es lo que deja intactos los 22 tests existentes que llaman `sync_sucursal` sin mapa.

- [ ] **Step 1: Escribir el test que falla**

```python
def test_sync_sucursal_busca_la_lista_en_el_folder_agrupado(client, members):
    client.get_folders.return_value = [{"id": "fp", "name": "PATRIMONIALES"}]
    client.get_lists.return_value = [{"id": "lb", "name": "BETANZOS SA"}]
    client.get_all_tasks.return_value = []
    mapa = mapa_ubicaciones([
        {"empresa": "BETANZOS SA", "sucursal": "MATRIZ", "area": "PATRIMONIALES",
         "cod": 2, "nombre": "X", "sector": "Finanzas", "frecuencia": "Mensual",
         "correos": ["controlinternoauditorcampo8@apolo.com.py"], "criterios": []},
    ])

    result = sync_sucursal(client, "BETANZOS SA", "MATRIZ",
                           {(2, "Finanzas"): ["controlinternoauditorcampo8@apolo.com.py"]},
                           members, "space_1", mapa=mapa)

    assert result["errores"] == 0
    client.get_lists.assert_called_once_with("fp")
```

- [ ] **Step 2: Correr y verificar que falla**

Run: `python -m pytest tests/test_reasignar_auditor.py -q -k agrupado`
Expected: FAIL con `[ERROR] No existe el folder 'BETANZOS SA'` y `errores == 1`.

- [ ] **Step 3: Implementar**

Cambiar las dos funciones de búsqueda para que reciban el nombre ya resuelto:

```python
def find_folder_id(client, space_id: str, folder_name: str) -> str:
    for folder in client.get_folders(space_id):
        if folder["name"] == folder_name:
            return folder["id"]
    return None


def find_list_id(client, folder_id: str, list_name: str) -> str:
    for lst in client.get_lists(folder_id):
        if lst["name"] == list_name:
            return lst["id"]
    return None
```

En `sync_sucursal`, agregar `mapa: dict = None` a la firma y reemplazar el bloque de las líneas 136-145:

```python
    mapa = mapa or {}
    folder_name = folder_name_for(mapa, empresa)
    lista_name  = list_name_for(mapa, empresa, sucursal)

    folder_id = find_folder_id(client, space_id, folder_name)
    if folder_id is None:
        print(f"  [ERROR] No existe el folder '{folder_name}'")
        return {"reasignadas": 0, "errores": 1}

    list_id = find_list_id(client, folder_id, lista_name)
    if list_id is None:
        print(f"  [ERROR] No existe la lista '{lista_name}' en el folder '{folder_name}'")
        return {"reasignadas": 0, "errores": 1}
```

En `main()` (línea ~249), construir el mapa y pasarlo:

```python
    tasks   = parse_excel(args.excel)
    mapa    = mapa_ubicaciones(tasks)
    grouped = expected_correos_by_sucursal(tasks, empresa=args.empresa, sucursal=args.sucursal)
    ...
        result = sync_sucursal(client, empresa, sucursal, correos_por_tarea, members, space_id,
                               dry_run=args.dry_run, cods=set(args.cod) if args.cod else None,
                               mapa=mapa)
```

- [ ] **Step 4: Test de que `main` no se olvida del mapa**

El default `mapa=None` hace que olvidarse de pasarlo falle con un mensaje de error en vez de con un fallo silencioso, pero igual conviene fijarlo:

```python
def test_main_le_pasa_el_mapa_a_sync_sucursal(monkeypatch, mock_client):
    llamadas = []
    monkeypatch.setattr("reasignar_auditor.sync_sucursal",
                        lambda *a, **kw: llamadas.append(kw) or {"reasignadas": 0, "errores": 0})
    # ... mismo andamiaje de argv/env que los test_main_* vecinos de este archivo
    main()
    assert all(kw.get("mapa") for kw in llamadas)
```

- [ ] **Step 5: Correr toda la batería**

Run: `python -m pytest tests/ -q`
Expected: PASS. Los 22 tests que llaman `sync_sucursal` sin `mapa` siguen pasando por el default.

- [ ] **Step 6: Commit**

```bash
git add reasignar_auditor.py tests/test_reasignar_auditor.py
git commit -m "feat: reasignar_auditor resuelve folder y lista por el mapa"
```

---

### Task 5: `limpiar_tareas.py` y `delete_folder`

**Esta es la tarea destructiva del plan.** Hoy `limpiar_tareas.py --empresa X` busca el Folder llamado `X` y borra **todas** sus listas. Bajo `PATRIMONIALES` eso borraría las 4 empresas hermanas con sus tareas en cascada, sin vuelta atrás.

**Files:**
- Modify: `clickup_api.py` (agregar `delete_folder` junto a `delete_list`)
- Modify: `limpiar_tareas.py:42-62`
- Test: `tests/test_clickup_api.py`, `tests/test_limpiar_tareas.py` (ya existe: seguir sus fixtures)

**Interfaces:**
- Consumes: `mapa_ubicaciones`, `folder_name_for`, `list_name_for` de Task 1.
- Produces: `ClickUpClient.delete_folder(folder_id: str) -> None`

- [ ] **Step 1: Escribir el test que falla — el destructivo primero**

```python
def test_limpiar_no_toca_las_listas_hermanas_del_folder_agrupado(mock_client, monkeypatch):
    """Borrar BETANZOS SA no puede llevarse puestas a las otras 4 empresas que
    comparten el folder PATRIMONIALES. Es irreversible: tiene que tener un test
    que lo cuide, no solo una revision."""
    mock_client.get_folders.return_value = [{"id": "fp", "name": "PATRIMONIALES"}]
    mock_client.get_lists.return_value = [
        {"id": "l_bet", "name": "BETANZOS SA"},
        {"id": "l_cota", "name": "COTA SA"},
    ]
    monkeypatch.setattr(sys, "argv", ["limpiar_tareas.py", "--empresa", "BETANZOS SA"])
    # ... patchear parse_excel con las filas de BETANZOS SA y COTA SA (area PATRIMONIALES)

    main()

    mock_client.delete_list.assert_called_once_with("l_bet")
    mock_client.delete_folder.assert_not_called()


def test_limpiar_empresa_clasica_sigue_borrando_todas_sus_listas(mock_client, monkeypatch):
    mock_client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "BOX LUQUE"},
                                          {"id": "l2", "name": "BOX ARATIRI"}]
    monkeypatch.setattr(sys, "argv", ["limpiar_tareas.py", "--empresa", "NEOMARKET SA"])
    # ... patchear parse_excel con las dos sucursales de NEOMARKET SA

    main()

    assert sorted(c.args[0] for c in mock_client.delete_list.call_args_list) == ["l1", "l2"]
```

Y en `tests/test_clickup_api.py`, junto al test de `delete_list`:

```python
def test_delete_folder_llama_al_endpoint_de_folder(client):
    with responses.RequestsMock() as rsps:
        rsps.add(responses.DELETE, "https://api.clickup.com/api/v2/folder/f1", json={}, status=200)
        client.delete_folder("f1")
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `python -m pytest tests/test_limpiar_tareas.py tests/test_clickup_api.py -q`
Expected: FAIL — `delete_folder` no existe y `limpiar_tareas` no encuentra el folder `BETANZOS SA`.

- [ ] **Step 3: Implementar `delete_folder`**

En `clickup_api.py`, junto a `delete_list`:

```python
    def delete_folder(self, folder_id: str) -> None:
        """Elimina un Folder. Solo se usa sobre folders ya vacíos: el borrado en
        cascada de listas y tareas se hace explícito con delete_list, para que
        nada se borre sin haber pasado por el filtro de sucursal."""
        self._delete(f"/folder/{folder_id}")
```

- [ ] **Step 4: Implementar `limpiar_tareas.py`**

`limpiar_tareas.py` hoy no lee el Excel. Agregar `--excel` con default `ci_clickup.xlsx`, `from excel_parser import parse_excel` y `from renovar_tareas import CLICKUP_SPACE_NAME, mapa_ubicaciones, folder_name_for, list_name_for`.

Reemplazar el cuerpo del `for empresa in args.empresa:` (líneas 42-62):

```python
        try:
            folder_name = folder_name_for(mapa, empresa)
            target_folders = [f for f in folders if f["name"] == folder_name]

            if not target_folders:
                print(f"No se encontraron folders con ese criterio ({empresa} -> {folder_name}).")
                empresas_ok.append(empresa)
                continue

            # Las listas que el Excel le atribuye a ESTA empresa. Bajo un folder
            # agrupado (PATRIMONIALES) el folder tiene listas de otras empresas:
            # borrar todo lo que cuelga del folder se llevaría puestas a las
            # hermanas, en cascada y sin vuelta atrás.
            sucursales = sorted({t["sucursal"] for t in all_tasks
                                 if t["empresa"] == empresa and t.get("sucursal")})
            listas_propias = {list_name_for(mapa, empresa, s) for s in sucursales}

            for folder in target_folders:
                print(f"\nFolder: {folder['name']}")
                lists = client._get(f"/folder/{folder['id']}/list").get("lists", [])
                for lst in lists:
                    if lst["name"] not in listas_propias:
                        continue
                    if args.sucursal is not None and lst["name"] != list_name_for(mapa, empresa, args.sucursal):
                        continue
                    print(f"  Eliminando lista '{lst['name']}' ({lst['id']}) ...", end=" ")
                    client.delete_list(lst["id"])
                    print("OK")
            empresas_ok.append(empresa)
```

con `all_tasks = parse_excel(args.excel)` y `mapa = mapa_ubicaciones(all_tasks)` arriba del loop.

**Ojo con SINERGIS SA:** ya no está en el Excel, así que `listas_propias` sale vacío y `limpiar_tareas.py --empresa "SINERGIS SA"` no borraría nada. Su baja se hace en Task 7 con los IDs explícitos.

- [ ] **Step 5: Correr toda la batería**

Run: `python -m pytest tests/ -q`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add clickup_api.py limpiar_tareas.py tests/
git commit -m "fix: limpiar_tareas solo borra las listas de la empresa pedida"
```

---

### Task 6: Documentar la regla en `CLAUDE.md`

**Files:**
- Modify: `CLAUDE.md` (sección "Estado actual en ClickUp", después del bloque de jerarquía)

- [ ] **Step 1: Escribir la sección**

Agregar después del diagrama de jerarquía `Folder = {EMPRESA}`:

```markdown
**Excepción: empresas agrupadas por área.** Una empresa cuyas filas del Excel declaran
todas `ÁREA DE CONTROL = PATRIMONIALES` (hoy BETANZOS SA, CASAGRANDE SA, COTA SA,
SANTA MONICA SA y TIEAGRI SA) **no** tiene Folder propio: vive como una List llamada
como la empresa dentro del Folder `PATRIMONIALES`, y su sucursal desaparece del nombre.
El layout Folder/List es solo presentación de ClickUp — `empresa` y `sucursal` siguen
saliendo del Excel en todo el resto del sistema (panel, histórico, claves naturales,
CSV), así que el panel sigue mostrando `BETANZOS SA` / `MATRIZ` y no hubo nada que
migrar en Upstash.

La traducción en las dos direcciones vive en un solo lugar,
`renovar_tareas.mapa_ubicaciones` (`{(empresa, sucursal): (folder, lista)}`), y su
inversa `resolver_ubicacion` — `folder_name_for`/`list_name_for` **leen** ese mapa, no
recalculan la regla. Si se evaluara por separado en cada punta, el cron escribiría en un
lugar y el snapshot leería de otro, y el síntoma sería que las tareas desaparecen del
panel sin ningún error.

⚠️ **Cualquier empresa nueva que declare `ÁREA DE CONTROL = PATRIMONIALES` se agrupa
sola**, sin tocar código — es la forma de dar de alta la 6ta. Una empresa que mezcle esa
área con otras es `ValueError`: una empresa vive en un solo Folder y adivinar cuál es
peor que fallar.

⚠️ `limpiar_tareas.py` borra solo las Lists que el Excel le atribuye a la empresa pedida,
nunca todo lo que cuelga del Folder: bajo `PATRIMONIALES` eso se llevaría puestas a las
4 empresas hermanas, en cascada y sin vuelta atrás.
```

- [ ] **Step 2: Actualizar el comando de `limpiar_tareas.py`**

En la sección "Cómo ejecutar", agregar `--excel ci_clickup.xlsx` a los ejemplos de `limpiar_tareas.py`, que ahora necesita el Excel para saber qué listas son de la empresa.

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: la excepcion PATRIMONIALES y el mapa de ubicaciones"
```

---

### Task 7: Baja de SINERGIS SA del código

Independiente de todo lo anterior: se puede hacer antes o después.

**Files:**
- Modify: `doc_builder.py:17`
- Modify: `.github/workflows/renovar_diario.yml:216-225`
- Modify: `CLAUDE.md` (línea de "Empresas cubiertas")
- Test: `tests/test_qstash_disparos.py` o donde vivan los tests que leen los workflows

- [ ] **Step 1: Escribir el test que falla**

```python
def test_el_workflow_diario_no_menciona_empresas_fuera_del_excel():
    """Un step que corre una empresa que el Excel ya no tiene falla todos los dias
    en silencio (continue-on-error) y deja el job en rojo sin causa visible."""
    from excel_parser import parse_excel
    empresas = {t["empresa"] for t in parse_excel("ci_clickup.xlsx")}
    yml = Path(".github/workflows/renovar_diario.yml").read_text(encoding="utf-8")
    for m in re.finditer(r'--empresa "([^"]+)"', yml):
        assert m.group(1) in empresas, f"{m.group(1)} ya no está en ci_clickup.xlsx"
```

- [ ] **Step 2: Correr y verificar que falla**

Run: `python -m pytest tests/ -q -k workflow_diario`
Expected: FAIL con `SINERGIS SA ya no está en ci_clickup.xlsx`

- [ ] **Step 3: Sacar SINERGIS del código**

- Borrar las líneas 216-226 de `.github/workflows/renovar_diario.yml`: el step completo `Renovar tareas - SINERGIS SA`, desde `- name:` hasta su línea `python renovar_tareas.py ...` inclusive, más la línea en blanco que lo separa del step siguiente.
- En el step final `Fallar el job si alguna empresa fallo` (línea ~246), sacar `steps.sinergis.outcome == 'failure' ||` de la condición `if`. **Un `id` que ya no existe evalúa a vacío y la condición sigue siendo válida YAML, así que olvidarse de esto no rompe nada visible: queda una referencia muerta que el próximo que lea el workflow va a tener que ir a buscar.** Cuidado con el `||` colgando al final de esa línea.
- Borrar `"SINERGIS SA": "GRUPO APOLO",` de `EMPRESA_TO_KEY` en `doc_builder.py:17`.
- En `CLAUDE.md`, sacar `SINERGIS SA` de la línea "Empresas cubiertas" y corregir el conteo (quedan 14).

- [ ] **Step 4: Correr toda la batería**

Run: `python -m pytest tests/ -q`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add doc_builder.py .github/workflows/renovar_diario.yml CLAUDE.md tests/
git commit -m "chore: baja de SINERGIS SA, ya no esta en el Excel"
```

---

### Task 8: Migración en ClickUp (operativa, no es código)

**No arrancar hasta que Tasks 1-7 estén commiteadas y `python -m pytest tests/ -q` pase.** Código y ClickUp se mueven en la misma ventana: con uno solo de los dos aplicado, la corrida de las 00:41 crea Lists paralelas vacías al lado de las que tienen el historial. **Hacerlo de día, no cerca de medianoche hora Paraguay.**

**Files:** ninguno. Scripts de un solo uso van al scratchpad, no al repo.

- [ ] **Step 1: Backup de las dos claves de Upstash**

Aunque el spec midió 0 registros de estas 6 empresas, bajar `panel:historico_no_ejecutadas` y `panel:instancias_archivadas` completas a un archivo local antes de tocar nada. Cuesta un minuto y es lo único que no se puede reconstruir.

- [ ] **Step 2: Crear el Folder `PATRIMONIALES`**

```bash
python -c "import os; from dotenv import dotenv_values; from clickup_api import ClickUpClient; c=dotenv_values('.env'); cl=ClickUpClient(c['CLICKUP_API_KEY']); s=cl.get_space_by_name(c['CLICKUP_TEAM_ID'],'Control Interno'); print(cl.get_or_create_folder(s,'PATRIMONIALES'))"
```

- [ ] **Step 3: Mover las 5 Lists en la UI de ClickUp**

Para cada una de BETANZOS SA, CASAGRANDE SA, COTA SA, SANTA MONICA SA y TIEAGRI SA: clic derecho sobre la List `MATRIZ` → Move → Folder `PATRIMONIALES`.

Mover preserva `list_id`, campos personalizados, checklists, adjuntos, asignados e historial. Recrear la List y re-parentear las subtareas cruzaría de Folder, y lo único medido (`CLAUDE.md`, 2026-09-09) es que los valores de campo viajan **dentro del mismo Folder**.

Los `list_id` actuales, para verificar que son los mismos después de mover:

| Empresa | Folder viejo | `list_id` |
|---|---|---|
| BETANZOS SA | 901710207894 | 901715732130 |
| CASAGRANDE SA | 901710207921 | 901715732129 |
| COTA SA | 901710207929 | 901715732133 |
| SANTA MONICA SA | 901710208116 | 901715732131 |
| TIEAGRI SA | 901710208145 | 901715732132 |

- [ ] **Step 4: Verificar que no se perdió nada — el paso que no se deshace solo**

Sobre una tarea real de la primera List movida, confirmar que conserva `5 RESULTADO`, `6 COMENTARIOS` y el checklist `CRITERIOS`, y que sigue teniendo sus 14 subtareas.

```bash
python -c "import io,sys; sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8'); from dotenv import dotenv_values; from clickup_api import ClickUpClient; c=dotenv_values('.env'); cl=ClickUpClient(c['CLICKUP_API_KEY']); ts=cl.get_all_tasks('901715732130', include_subtasks=True); sub=[t for t in ts if t.get('parent')]; print(len(ts),'tareas,',len(sub),'subtareas'); d=cl.get_task_detail(sub[0]['id']); print([(f['name'], f.get('value')) for f in d['custom_fields']]); print([ (ck['name'], len(ck['items'])) for ck in d.get('checklists',[])])"
```

Expected: 16 tareas / 14 subtareas, los 6 campos personalizados presentes, checklist `CRITERIOS` con sus items.
**Si falta algo: parar acá y revertir moviendo la List de vuelta a su Folder original.** No seguir con las otras 4.

- [ ] **Step 5: Renombrar las 5 Lists**

```bash
python -c "from dotenv import dotenv_values; from clickup_api import ClickUpClient; c=dotenv_values('.env'); cl=ClickUpClient(c['CLICKUP_API_KEY']); [cl.update_list_name(i,n) for i,n in [('901715732130','BETANZOS SA'),('901715732129','CASAGRANDE SA'),('901715732133','COTA SA'),('901715732131','SANTA MONICA SA'),('901715732132','TIEAGRI SA')]]"
```

`update_list_name` preserva el `list_id` y con él todo el historial — mismo criterio que el rename MATRIZ → BOX MATRIZ.

- [ ] **Step 6: Verificar el acceso de los auditores guest**

Run: `python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "BETANZOS SA" --dry-run` (y las otras 4).
Expected: 0 reasignaciones. Si aparecen tareas sin assignee, algún guest tenía acceso a nivel *Folder* en vez de List y lo perdió al mover: compartir la List a mano en la UI y correr el mismo comando sin `--dry-run`.

- [ ] **Step 7: Baja de SINERGIS SA en ClickUp**

Borrar su List (16 tareas en cascada) y después su Folder:

```bash
python -c "from dotenv import dotenv_values; from clickup_api import ClickUpClient; c=dotenv_values('.env'); cl=ClickUpClient(c['CLICKUP_API_KEY']); cl.delete_list('901715732136'); cl.delete_folder('901710208128')"
```

- [ ] **Step 8: Borrar los 5 Folders vacíos**

Confirmar primero que quedaron sin listas, y recién ahí borrarlos:

```bash
python -c "import io,sys; sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8'); from dotenv import dotenv_values; from clickup_api import ClickUpClient; c=dotenv_values('.env'); cl=ClickUpClient(c['CLICKUP_API_KEY']); [print(f, cl.get_lists(f)) for f in ['901710207894','901710207921','901710207929','901710208116','901710208145']]"
```
Expected: `[]` en los cinco. Si alguno no está vacío, **no borrarlo**: quedó una List sin mover.

```bash
python -c "from dotenv import dotenv_values; from clickup_api import ClickUpClient; c=dotenv_values('.env'); cl=ClickUpClient(c['CLICKUP_API_KEY']); [cl.delete_folder(f) for f in ['901710207894','901710207921','901710207929','901710208116','901710208145']]"
```

- [ ] **Step 9: Regenerar el snapshot y verificar el panel**

Run: `python generar_snapshot_panel.py --excel ci_clickup.xlsx`
Expected: sin `[WARN] Folder 'PATRIMONIALES' no reconocido`, y las 5 empresas con 14 instancias cada una, con `empresa` y `sucursal` iguales a las de antes:

```bash
python -c "import io,sys,json,urllib.request; sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8'); from dotenv import dotenv_values; from collections import Counter; c=dotenv_values('.env'); r=urllib.request.Request(c['UPSTASH_REDIS_REST_URL']+'/get/panel:snapshot', headers={'Authorization':'Bearer '+c['UPSTASH_REDIS_REST_TOKEN']}); s=json.loads(json.loads(urllib.request.urlopen(r).read())['result']); cnt=Counter((i['empresa'],i['sucursal']) for i in s['instances']); print([(k,v) for k,v in cnt.items() if k[0] in ('BETANZOS SA','CASAGRANDE SA','COTA SA','SANTA MONICA SA','TIEAGRI SA','SINERGIS SA')])"
```
Expected: las 5 empresas con `('EMPRESA','MATRIZ') 14`, y **SINERGIS SA ausente**.

- [ ] **Step 10: Push y confirmar el cron de la noche**

```bash
git push
```
Al día siguiente, revisar que la corrida de las 00:41 no haya creado ninguna List nueva dentro de `PATRIMONIALES` ni ningún Folder con nombre de empresa agrupada. Si aparece una List duplicada, el push llegó después del cron: borrar la vacía y seguir.

---

## Self-Review

**Cobertura del spec:** sección 1 del spec → Task 1; sección 2 → Task 3; sección 3 (tabla de archivos) → Tasks 2-5 y 7; sección 4 (migración) → Task 8; sección 5 (SINERGIS) → Tasks 7 y 8 steps 7; sección 6 (tests) → los tests de cada task, con el destructivo de `limpiar_tareas` en Task 5; riesgos aceptados → Task 6.

**Consistencia de firmas:** `mapa_ubicaciones(all_tasks)`, `folder_name_for(mapa, empresa)`, `list_name_for(mapa, empresa, sucursal)`, `resolver_ubicacion(mapa, folder, lista)`, `folders_conocidos(mapa)`, `delete_folder(folder_id)` — usadas con esos mismos nombres y ese mismo orden de parámetros en las Tasks 2, 3, 4 y 5.

**Lo que este plan NO hace, a propósito:** no actualiza el campo `1 AREA DE CONTROL` de las 70 subtareas vivas (nadie lo lee; el panel y el CSV toman el área del Excel), y no arregla el `delete_old` muerto de `create_tasks.py` — los dos quedan anotados en el spec como fuera de alcance.
