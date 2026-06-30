# Space por empresa + EVIDENCIA por criterio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrar la creación de tareas de Control Interno de un único Space compartido (`CLICKUP_SPACE_ID`) a un Space por empresa resuelto por nombre, y reemplazar el campo genérico `EVIDENCIA` por un campo `EVIDENCIA {CRITERIO}` por cada criterio real de la tarea.

**Architecture:** Se agrega `ClickUpClient.get_space_by_name(team_id, name)` que busca el Space cuyo nombre coincide exactamente con la columna `EMPRESA` del Excel, reemplazando el uso directo de `os.environ["CLICKUP_SPACE_ID"]` en los tres scripts de entrada (`create_tasks.py`, `renovar_tareas.py`, `limpiar_tareas.py`). En paralelo, `renovar_tareas.py` gana dos funciones puras (`evidencia_field_name`, `_es_sin_anomalias`) que generan el nombre de campo por criterio y excluyen "Sin anomalías"; ambos puntos de creación de campos (`create_tasks.py::run`, `renovar_tareas.py::_setup_infra`) las usan para crear un campo `number` por criterio en vez del campo `EVIDENCIA` único.

**Tech Stack:** Python 3.11, requests, pytest, unittest.mock.

## Global Constraints

- El nombre del Space en ClickUp debe coincidir exactamente (string igual) con la columna `EMPRESA` del Excel — sin normalización ni mapeo manual.
- No auto-crear Spaces vía API si no existen — fallar con `ValueError` explícito.
- No se crea campo `EVIDENCIA {CRITERIO}` para el criterio "Sin anomalías" (comparación case-insensitive, espacios colapsados).
- El Space "CONTROL INTERNO" y sus folders existentes de APOLO no se tocan (no se borran, no se migran).
- `--anio` se sigue escribiendo en ASCII en los scripts (quirk ya documentado en CLAUDE.md) — no aplica a este plan pero no debe romperse.

---

### Task 1: `ClickUpClient.get_space_by_name`

**Files:**
- Modify: `clickup_api.py`
- Test: `tests/test_clickup_api.py`

**Interfaces:**
- Produces: `ClickUpClient.get_space_by_name(self, team_id: str, name: str) -> str` — usado por Task 3, 4 y 5.

- [ ] **Step 1: Write the failing tests**

Agregar al final de `tests/test_clickup_api.py`:

```python
def test_get_space_by_name_returns_id(client):
    spaces_data = {"spaces": [
        {"id": "space_apolo", "name": "APOLO IMPORT SA"},
        {"id": "space_neo", "name": "NEOMARKET SA"},
    ]}
    with patch('requests.Session.request', return_value=mock_response(spaces_data)):
        space_id = client.get_space_by_name("90171024921", "APOLO IMPORT SA")
    assert space_id == "space_apolo"

def test_get_space_by_name_raises_when_not_found(client):
    spaces_data = {"spaces": [{"id": "space_neo", "name": "NEOMARKET SA"}]}
    with patch('requests.Session.request', return_value=mock_response(spaces_data)):
        with pytest.raises(ValueError, match="APOLO IMPORT SA"):
            client.get_space_by_name("90171024921", "APOLO IMPORT SA")
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_clickup_api.py -k get_space_by_name -v`
Expected: FAIL with `AttributeError: 'ClickUpClient' object has no attribute 'get_space_by_name'`

- [ ] **Step 3: Implement `get_space_by_name`**

En `clickup_api.py`, agregar después de `get_members` (línea 39):

```python
    def get_space_by_name(self, team_id: str, name: str) -> str:
        spaces = self._get(f"/team/{team_id}/space?archived=false").get("spaces", [])
        for s in spaces:
            if s["name"] == name:
                return s["id"]
        raise ValueError(
            f"No se encontró un Space llamado '{name}' en el workspace. "
            "Creálo manualmente en ClickUp antes de continuar."
        )
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_clickup_api.py -k get_space_by_name -v`
Expected: 2 passed

- [ ] **Step 5: Run full test suite**

Run: `python -m pytest tests/ -v`
Expected: all pass (18 previas + 2 nuevas = 20)

- [ ] **Step 6: Commit**

```bash
git add clickup_api.py tests/test_clickup_api.py
git commit -m "feat: agregar ClickUpClient.get_space_by_name"
```

---

### Task 2: Helpers `evidencia_field_name` y `_es_sin_anomalias`

**Files:**
- Modify: `renovar_tareas.py`
- Test: `tests/test_renovar_tareas.py` (nuevo)

**Interfaces:**
- Consumes: nada nuevo.
- Produces: `evidencia_field_name(criterio: str) -> str` y `_es_sin_anomalias(criterio: str) -> bool`, usadas por Task 3 y 4.

- [ ] **Step 1: Write the failing tests**

Crear `tests/test_renovar_tareas.py`:

```python
from renovar_tareas import evidencia_field_name, _es_sin_anomalias


def test_evidencia_field_name_simple_criterio():
    assert evidencia_field_name("Faltante") == "EVIDENCIA FALTANTE"


def test_evidencia_field_name_collapses_newline():
    criterio = "Diferencia entre Declaración vs sistema\nMonto Gs."
    assert evidencia_field_name(criterio) == "EVIDENCIA DIFERENCIA ENTRE DECLARACIÓN VS SISTEMA MONTO GS."


def test_evidencia_field_name_collapses_multiple_spaces():
    assert evidencia_field_name("Sobrante   de   caja") == "EVIDENCIA SOBRANTE DE CAJA"


def test_es_sin_anomalias_exact_match():
    assert _es_sin_anomalias("Sin anomalías") is True


def test_es_sin_anomalias_case_insensitive():
    assert _es_sin_anomalias("SIN ANOMALÍAS") is True


def test_es_sin_anomalias_with_padding_whitespace():
    assert _es_sin_anomalias("  sin anomalías  ") is True


def test_es_sin_anomalias_false_for_other_criterio():
    assert _es_sin_anomalias("Faltante") is False
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: FAIL with `ImportError: cannot import name 'evidencia_field_name' from 'renovar_tareas'`

- [ ] **Step 3: Implement the helpers and remove EVIDENCIA from CUSTOM_FIELDS_DEF**

En `renovar_tareas.py`, reemplazar el bloque `CUSTOM_FIELDS_DEF` (líneas 43-50):

```python
CUSTOM_FIELDS_DEF = [
    ("TIPO DE TAREA",   "short_text"),
    ("AREA DE CONTROL", "short_text"),
    ("COD. TAREA",      "number"),
    ("FRECUENCIA",      "short_text"),
    ("COMENTARIOS",     "text"),
]
```

Y agregar, justo después de `criterios_field_name` (después de la línea 57):

```python
def evidencia_field_name(criterio: str) -> str:
    normalizado = " ".join(criterio.upper().split())
    return f"EVIDENCIA {normalizado}"


def _es_sin_anomalias(criterio: str) -> bool:
    return " ".join(criterio.strip().lower().split()) == "sin anomalías"
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: 7 passed

- [ ] **Step 5: Run full test suite**

Run: `python -m pytest tests/ -v`
Expected: all pass (no se rompe nada por quitar EVIDENCIA de CUSTOM_FIELDS_DEF, ningún test referencia esa clave todavía)

- [ ] **Step 6: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: agregar evidencia_field_name y quitar EVIDENCIA generico de CUSTOM_FIELDS_DEF"
```

---

### Task 3: Wire-up en `renovar_tareas.py` (`_setup_infra` y `main`)

**Files:**
- Modify: `renovar_tareas.py:268-343`

**Interfaces:**
- Consumes: `ClickUpClient.get_space_by_name` (Task 1), `evidencia_field_name`/`_es_sin_anomalias` (Task 2), `client.create_custom_field(list_id, name, field_type) -> str` (ya existente en `clickup_api.py`).
- Produces: `_setup_infra(...) -> tuple[str, dict, dict]` (list_id, field_ids, evidencia_field_ids) — cambia su firma de retorno; usado solo dentro de `main()` de este mismo archivo.

- [ ] **Step 1: Actualizar `_setup_infra` para crear los campos EVIDENCIA por criterio**

Reemplazar la función completa (líneas 268-281):

```python
def _setup_infra(client, space_id, empresa, año, sucursal, tarea_def):
    """Devuelve (list_id, field_ids, evidencia_field_ids) para UNA definición de tarea, creando si no existe."""
    folder_name = f"PANEL {empresa} - {sucursal}"
    folder_id   = client.get_or_create_folder(space_id, folder_name)
    list_name   = f"Tarea {tarea_def['cod']}: {tarea_def['nombre']}"
    list_id     = client.create_list(folder_id, list_name)
    field_ids   = {}
    for fname, ftype in CUSTOM_FIELDS_DEF:
        field_ids[fname] = client.create_custom_field(list_id, fname, ftype)
    if tarea_def.get("criterios"):
        client.create_labels_field(list_id, criterios_field_name(tarea_def["cod"]), tarea_def["criterios"])
    evidencia_field_ids = {}
    for criterio in tarea_def.get("criterios", []):
        if _es_sin_anomalias(criterio):
            continue
        evidencia_field_ids[criterio] = client.create_custom_field(
            list_id, evidencia_field_name(criterio), "number"
        )
    client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)
    client.create_list_view(list_id)
    return list_id, field_ids, evidencia_field_ids
```

- [ ] **Step 2: Actualizar `main()` para resolver el Space por nombre y la nueva firma de `_setup_infra`**

En `main()`, reemplazar:

```python
    api_key     = os.environ["CLICKUP_API_KEY"]
    space_id    = os.environ["CLICKUP_SPACE_ID"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
```

por:

```python
    api_key     = os.environ["CLICKUP_API_KEY"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
```

Y más abajo, inmediatamente antes de la línea `for sucursal in target:` (justo después de `target = [args.sucursal] if args.sucursal else all_sucursales`), agregar la resolución del space:

```python
    space_id = client.get_space_by_name(team_id, args.empresa)
```

Y dentro del loop, reemplazar la llamada a `_setup_infra`:

```python
        for tarea_def in suc_tasks:
            list_id, field_ids, evidencia_field_ids = _setup_infra(client, space_id, args.empresa, args.año, sucursal, tarea_def)
```

- [ ] **Step 3: Verificar que el archivo importa y compila**

Run: `python -c "import renovar_tareas"`
Expected: sin errores

- [ ] **Step 4: Run full test suite**

Run: `python -m pytest tests/ -v`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add renovar_tareas.py
git commit -m "feat: resolver Space por nombre de empresa y crear EVIDENCIA por criterio en renovar_tareas"
```

---

### Task 4: Wire-up en `create_tasks.py`

**Files:**
- Modify: `create_tasks.py:90-163`

**Interfaces:**
- Consumes: `ClickUpClient.get_space_by_name` (Task 1), `evidencia_field_name`/`_es_sin_anomalias` (Task 2, importados de `renovar_tareas`).
- Produces: nada consumido por otras tasks (es el script de entrada principal).

- [ ] **Step 1: Importar los helpers nuevos**

En el bloque de imports de `create_tasks.py` (líneas 30-38), agregar `evidencia_field_name` y `_es_sin_anomalias` al import existente de `renovar_tareas`:

```python
from renovar_tareas import (
    CUSTOM_FIELDS_DEF,
    criterios_field_name,
    evidencia_field_name,
    _es_sin_anomalias,
    RESULTADO_FIELD_NAME,
    RESULTADO_OPTIONS,
    generate_periods,
    period_label,
    run as renovar_run,
)
```

- [ ] **Step 2: Reemplazar la resolución de `space_id` por `get_space_by_name`**

En `run()`, reemplazar (líneas 93-95):

```python
    api_key     = os.environ["CLICKUP_API_KEY"]
    space_id    = os.environ["CLICKUP_SPACE_ID"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
```

por:

```python
    api_key     = os.environ["CLICKUP_API_KEY"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
```

Y más abajo, inmediatamente antes de la línea `for s in target:` (justo después de `target = [sucursal] if sucursal else sucursales`), agregar:

```python
    space_id = client.get_space_by_name(team_id, empresa)
```

- [ ] **Step 3: Crear los campos EVIDENCIA por criterio y corregir `vista_fields`**

Reemplazar el bloque (líneas 137-150):

```python
            criterio_id = None
            if tarea_def.get("criterios"):
                fname = criterios_field_name(tarea_def["cod"])
                print(f"  Creando campo '{fname}' ({len(tarea_def['criterios'])} criterios)...")
                criterio_id, _ = client.create_labels_field(list_id, fname, tarea_def["criterios"])
            print(f"  Creando campo '{RESULTADO_FIELD_NAME}'...")
            resultado_id = client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)

            vista_fields = [field_ids["EVIDENCIA"], resultado_id]
            if criterio_id:
                vista_fields.append(criterio_id)

            print("  Creando/actualizando vista 'Vista CI'...")
            client.create_list_view(list_id, custom_field_ids=vista_fields)
```

por:

```python
            criterio_id = None
            if tarea_def.get("criterios"):
                fname = criterios_field_name(tarea_def["cod"])
                print(f"  Creando campo '{fname}' ({len(tarea_def['criterios'])} criterios)...")
                criterio_id, _ = client.create_labels_field(list_id, fname, tarea_def["criterios"])

            evidencia_field_ids = {}
            for criterio in tarea_def.get("criterios", []):
                if _es_sin_anomalias(criterio):
                    continue
                fname = evidencia_field_name(criterio)
                print(f"  Creando campo '{fname}'...")
                evidencia_field_ids[criterio] = client.create_custom_field(list_id, fname, "number")

            print(f"  Creando campo '{RESULTADO_FIELD_NAME}'...")
            resultado_id = client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)

            vista_fields = list(evidencia_field_ids.values()) + [resultado_id]
            if criterio_id:
                vista_fields.append(criterio_id)

            print("  Creando/actualizando vista 'Vista CI'...")
            client.create_list_view(list_id, custom_field_ids=vista_fields)
```

- [ ] **Step 4: Verificar que el archivo importa y compila**

Run: `python -c "import create_tasks"`
Expected: sin errores

- [ ] **Step 5: Probar con `--dry-run` (no toca ClickUp)**

Run: `python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --dry-run`
Expected: imprime el resumen de listas/periodos a crear, sin error (dry_run no usa `get_space_by_name`).

- [ ] **Step 6: Run full test suite**

Run: `python -m pytest tests/ -v`
Expected: all pass

- [ ] **Step 7: Commit**

```bash
git add create_tasks.py
git commit -m "feat: resolver Space por nombre de empresa y crear EVIDENCIA por criterio en create_tasks"
```

---

### Task 5: Wire-up en `limpiar_tareas.py`

**Files:**
- Modify: `limpiar_tareas.py`

**Interfaces:**
- Consumes: `ClickUpClient.get_space_by_name` (Task 1).

- [ ] **Step 1: Reemplazar la lectura directa de `CLICKUP_SPACE_ID` por la resolución dinámica**

Reemplazar el bloque (líneas 25-29):

```python
    api_key  = os.environ["CLICKUP_API_KEY"]
    space_id = os.environ["CLICKUP_SPACE_ID"]

    client  = ClickUpClient(api_key)
    folders = client._get(f"/space/{space_id}/folder")["folders"]
```

por:

```python
    api_key  = os.environ["CLICKUP_API_KEY"]
    team_id  = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    space_id = client.get_space_by_name(team_id, args.empresa)
    folders  = client._get(f"/space/{space_id}/folder")["folders"]
```

- [ ] **Step 2: Verificar que el archivo importa y compila**

Run: `python -c "import limpiar_tareas"`
Expected: sin errores

- [ ] **Step 3: Run full test suite**

Run: `python -m pytest tests/ -v`
Expected: all pass

- [ ] **Step 4: Commit**

```bash
git add limpiar_tareas.py
git commit -m "feat: resolver Space por nombre de empresa en limpiar_tareas"
```

---

### Task 6: Limpieza de configuración (`CLICKUP_SPACE_ID` obsoleto) y documentación

**Files:**
- Modify: `.env` (local, no versionado)
- Modify: `.env.example`
- Modify: `.github/workflows/renovar_diario.yml`
- Modify: `CLAUDE.md`

**Interfaces:** ninguna (solo configuración y documentación).

- [ ] **Step 1: Quitar `CLICKUP_SPACE_ID` de `.env.example`**

Reemplazar el contenido completo de `.env.example` (actualmente):

```
CLICKUP_API_KEY=pk_xxxxxxxxxxxxx
CLICKUP_SPACE_ID=90176162847
CLICKUP_TEAM_ID=90171024921
CLICKUP_ADMIN_EMAIL=controlinternoauditorcampo9@apolo.com.py
CLICKUP_WATCHER_EMAILS=controlinternoauditorcampo9@apolo.com.py,gtecontrolinterno@apolo.com.py
```

por:

```
CLICKUP_API_KEY=pk_xxxxxxxxxxxxx
CLICKUP_TEAM_ID=90171024921
CLICKUP_ADMIN_EMAIL=controlinternoauditorcampo9@apolo.com.py
CLICKUP_WATCHER_EMAILS=controlinternoauditorcampo9@apolo.com.py,gtecontrolinterno@apolo.com.py
```

- [ ] **Step 2: Quitar la línea `CLICKUP_SPACE_ID` del `.env` local**

Editar `.env` (no se commitea, está en `.gitignore`) quitando la línea `CLICKUP_SPACE_ID=...`, dejando `CLICKUP_API_KEY`, `CLICKUP_TEAM_ID`, `CLICKUP_ADMIN_EMAIL`, `CLICKUP_WATCHER_EMAILS`.

- [ ] **Step 3: Quitar `CLICKUP_SPACE_ID` del workflow de GitHub Actions**

En `.github/workflows/renovar_diario.yml`, quitar la línea:

```yaml
          CLICKUP_SPACE_ID: ${{ secrets.CLICKUP_SPACE_ID }}
```

del bloque `env:` del step "Renovar tareas" (queda `CLICKUP_API_KEY`, `CLICKUP_TEAM_ID`, `CLICKUP_ADMIN_EMAIL`, `CLICKUP_WATCHER_EMAILS`).

- [ ] **Step 4: Actualizar `CLAUDE.md`**

- En la sección "Variables de entorno (.env)", quitar la línea `CLICKUP_SPACE_ID=90176162847       # Espacio "Control Interno"`.
- En la tabla de "Secrets requeridos en GitHub", quitar la fila `| \`CLICKUP_SPACE_ID\` | \`90176162847\` |`.
- En "Estado actual en ClickUp (APOLO IMPORT SA)", actualizar la nota de folders para reflejar que las listas nuevas se crean en el Space `APOLO IMPORT SA` (`90176219637`), y que el Space `CONTROL INTERNO` (`90176162847`) queda como archivo histórico de los folders creados hasta 2026-06-26.
- Agregar una entrada nueva a "Quirks conocidos de la API ClickUp v2": `GET /team/{team_id}/space` se usa para resolver el Space por nombre de empresa — el nombre del Space debe coincidir exactamente con la columna EMPRESA del Excel; si no existe, el script falla con ValueError en vez de crearlo.

- [ ] **Step 5: Avisar al usuario que borre el secret `CLICKUP_SPACE_ID` en GitHub**

Esto es una acción manual fuera del repo (Settings → Secrets → Actions en GitHub) — no se automatiza en este plan. Dejarlo como nota en el mensaje final al usuario, no como step de código.

- [ ] **Step 6: Commit**

```bash
git add .env.example .github/workflows/renovar_diario.yml CLAUDE.md
git commit -m "docs: quitar CLICKUP_SPACE_ID obsoleto de config y documentacion"
```

(`.env` no se incluye en el commit por estar en `.gitignore`.)

---

### Task 7: Validación end-to-end con `--dry-run` y revisión manual en ClickUp

**Files:** ninguno (validación manual).

- [ ] **Step 1: Confirmar que el dry-run sigue funcionando**

Run: `python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --dry-run`
Expected: lista las 12 definiciones de tarea de APOLO con sus periodos, sin tocar ClickUp.

- [ ] **Step 2: Ejecutar una corrida real para una sola sucursal y verificar en ClickUp**

Run: `python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --sucursal CDE`

Verificar manualmente en la UI de ClickUp:
- El folder `PANEL APOLO IMPORT SA - CDE` se creó dentro del Space `APOLO IMPORT SA` (no en `CONTROL INTERNO`).
- En la lista `Tarea 51: Verificación de Arqueos de Tesoreria`, existen los campos `EVIDENCIA DISCREPANACIAS ENTRE REPORTES`, `EVIDENCIA SOBRANTE`, `EVIDENCIA FALTANTE`, `EVIDENCIA INCUMPLIMIENTO DE PROCEDIMIENTOS` — y **no** existe un campo `EVIDENCIA` genérico ni uno para "Sin anomalías".

- [ ] **Step 3: Ejecutar el resto de sucursales de APOLO**

Run: `python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --sucursal MATRIZ`
Run: `python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --sucursal "VILLA ELISA"`

- [ ] **Step 4: Ejecutar NEOMARKET SA**

Run: `python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx`

Verificar que las carpetas se crean en el Space `NEOMARKET SA` (`90176217379`).

- [ ] **Step 5: Confirmar que el Space "CONTROL INTERNO" no fue tocado**

En la UI de ClickUp, confirmar que los folders `PANEL APOLO IMPORT SA - *` dentro de `CONTROL INTERNO` siguen existiendo sin cambios.

No commit en este task — es solo validación manual contra ClickUp real.
