# Vista CI — Columnas personalizadas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que la "Vista CI" de cada lista muestre las columnas Resultado, Criterio y Evidencia además de las ya presentes (Persona asignada, Fecha límite, Fecha actualización), y que esto aplique tanto a listas nuevas como a listas ya existentes re-ejecutando con `--keep-old`.

**Architecture:** Se modifica `create_list_view` en `clickup_api.py` para aceptar IDs de campos personalizados e incluirlos en el payload de columnas. Si la vista "Vista CI" ya existe se actualiza vía `PUT /view/{id}`; si no existe se crea con `POST`. En `create_tasks.py` se capturan los IDs de RESULTADO y CRITERIOS (antes se descartaban) y se pasan a `create_list_view`.

**Tech Stack:** Python 3.11, requests, pytest, unittest.mock, ClickUp API v2.

## Global Constraints

- No introducir nuevas dependencias externas.
- Todos los métodos del cliente deben seguir el patrón idempotente ya establecido.
- Los tests usan `patch('requests.Session.request', ...)` y el helper `mock_response` definido en `tests/test_clickup_api.py`.
- El campo de columna para custom fields en ClickUp API v2 usa `{"field": "custom_fields", "field_id": "<uuid>", "hidden": false}`. Si la API responde 400, el fallback es `{"field": "<uuid>", "hidden": false}` (documentado en el spec).

---

### Task 1: Actualizar `create_list_view` en `clickup_api.py`

**Files:**
- Modify: `clickup_api.py:169-190`
- Test: `tests/test_clickup_api.py`

**Interfaces:**
- Produce: `create_list_view(self, list_id: str, custom_field_ids: list = None) -> str`
  - Si la vista "Vista CI" no existe → POST, retorna el nuevo ID.
  - Si ya existe → PUT para actualizarla, retorna el ID existente.
  - `custom_field_ids`: lista de UUIDs de campos personalizados a mostrar (puede ser `None` o vacía).

---

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `tests/test_clickup_api.py`:

```python
def test_create_list_view_creates_when_not_exists(client):
    no_views = {"views": []}
    created_view = {"view": {"id": "view_abc"}}
    with patch('requests.Session.request', side_effect=[
        mock_response(no_views),
        mock_response(created_view),
    ]):
        view_id = client.create_list_view("list_xyz")
    assert view_id == "view_abc"


def test_create_list_view_updates_existing_instead_of_skipping(client):
    existing_views = {"views": [{"id": "view_abc", "name": "Vista CI"}]}
    put_response = {"id": "view_abc"}
    with patch('requests.Session.request', side_effect=[
        mock_response(existing_views),
        mock_response(put_response),
    ]) as mock_req:
        view_id = client.create_list_view("list_xyz")
    assert view_id == "view_abc"
    calls = mock_req.call_args_list
    assert calls[1][0][0] == "PUT"
    assert "/view/view_abc" in calls[1][0][1]


def test_create_list_view_includes_custom_fields_in_payload(client):
    no_views = {"views": []}
    created_view = {"view": {"id": "view_abc"}}
    with patch('requests.Session.request', side_effect=[
        mock_response(no_views),
        mock_response(created_view),
    ]) as mock_req:
        client.create_list_view("list_xyz", custom_field_ids=["fid_1", "fid_2"])
    post_payload = mock_req.call_args_list[1][1]["json"]
    custom_cols = [
        f for f in post_payload["columns"]["fields"]
        if f.get("field_id")
    ]
    assert len(custom_cols) == 2
    assert {"field": "custom_fields", "field_id": "fid_1", "hidden": False} in custom_cols
    assert {"field": "custom_fields", "field_id": "fid_2", "hidden": False} in custom_cols


def test_create_list_view_without_custom_fields_omits_custom_cols(client):
    no_views = {"views": []}
    created_view = {"view": {"id": "view_abc"}}
    with patch('requests.Session.request', side_effect=[
        mock_response(no_views),
        mock_response(created_view),
    ]) as mock_req:
        client.create_list_view("list_xyz")
    post_payload = mock_req.call_args_list[1][1]["json"]
    custom_cols = [
        f for f in post_payload["columns"]["fields"]
        if f.get("field_id")
    ]
    assert custom_cols == []
```

- [ ] **Step 2: Correr los tests — verificar que fallan**

```
python -m pytest tests/test_clickup_api.py::test_create_list_view_creates_when_not_exists tests/test_clickup_api.py::test_create_list_view_updates_existing_instead_of_skipping tests/test_clickup_api.py::test_create_list_view_includes_custom_fields_in_payload tests/test_clickup_api.py::test_create_list_view_without_custom_fields_omits_custom_cols -v
```

Esperado: los 4 tests FAIL (el primero puede pasar, los otros 3 fallan).

- [ ] **Step 3: Reemplazar `create_list_view` en `clickup_api.py`**

Reemplazar el método completo (líneas 169-190) con:

```python
def create_list_view(self, list_id: str, custom_field_ids: list = None) -> str:
    """Creates or updates 'Vista CI' list view. Idempotent: updates if exists."""
    built_in = [
        {"field": "priority",     "hidden": True},
        {"field": "startDate",    "hidden": True},
        {"field": "tag",          "hidden": True},
        {"field": "timeEstimate", "hidden": True},
        {"field": "assignee",     "hidden": False},
        {"field": "dueDate",      "hidden": False},
        {"field": "dateUpdated",  "hidden": False},
    ]
    custom = [
        {"field": "custom_fields", "field_id": fid, "hidden": False}
        for fid in (custom_field_ids or [])
    ]
    payload = {
        "name": "Vista CI",
        "type": "list",
        "columns": {"fields": built_in + custom},
    }
    views = self._get(f"/list/{list_id}/view").get("views", [])
    for v in views:
        if v["name"] == "Vista CI":
            self._put(f"/view/{v['id']}", payload)
            return v["id"]
    return self._post(f"/list/{list_id}/view", payload)["view"]["id"]
```

- [ ] **Step 4: Correr los 4 tests — verificar que pasan**

```
python -m pytest tests/test_clickup_api.py::test_create_list_view_creates_when_not_exists tests/test_clickup_api.py::test_create_list_view_updates_existing_instead_of_skipping tests/test_clickup_api.py::test_create_list_view_includes_custom_fields_in_payload tests/test_clickup_api.py::test_create_list_view_without_custom_fields_omits_custom_cols -v
```

Esperado: los 4 PASS.

- [ ] **Step 5: Correr la suite completa — sin regresiones**

```
python -m pytest tests/ -v
```

Esperado: todos los tests existentes siguen en PASS.

- [ ] **Step 6: Commit**

```bash
git add clickup_api.py tests/test_clickup_api.py
git commit -m "feat: create_list_view acepta custom_field_ids y actualiza vistas existentes"
```

---

### Task 2: Capturar IDs de RESULTADO y CRITERIOS en `create_tasks.py`

**Files:**
- Modify: `create_tasks.py:137-145`

**Interfaces:**
- Consumes: `create_list_view(list_id, custom_field_ids: list)` definido en Task 1.
- Consumes: `create_labels_field(list_id, name, options) -> (str, dict)` — retorna `(field_id, opts_map)`.
- Consumes: `create_dropdown_field(list_id, name, options) -> str` — retorna `field_id`.
- Consumes: `field_ids["EVIDENCIA"]` — ID del campo EVIDENCIA, ya capturado en el loop de `CUSTOM_FIELDS_DEF`.

---

- [ ] **Step 1: Localizar el bloque a modificar en `create_tasks.py`**

El bloque actual (aproximadamente líneas 137-145):

```python
            if tarea_def.get("criterios"):
                fname = criterios_field_name(tarea_def["cod"])
                print(f"  Creando campo '{fname}' ({len(tarea_def['criterios'])} criterios)...")
                client.create_labels_field(list_id, fname, tarea_def["criterios"])
            print(f"  Creando campo '{RESULTADO_FIELD_NAME}'...")
            client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)

            print("  Creando vista 'Vista CI'...")
            client.create_list_view(list_id)
```

- [ ] **Step 2: Reemplazar el bloque con la versión que captura IDs**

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

- [ ] **Step 3: Correr la suite de tests — sin regresiones**

```
python -m pytest tests/ -v
```

Esperado: todos los tests en PASS (no hay tests unitarios de `create_tasks.py` ya que es el script de orquestación).

- [ ] **Step 4: Verificar en dry-run que el script aún funciona**

```
python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --dry-run
```

Esperado: salida de preview sin errores, mismo formato que antes.

- [ ] **Step 5: Commit**

```bash
git add create_tasks.py
git commit -m "feat: pasar IDs de RESULTADO, CRITERIO y EVIDENCIA a create_list_view"
```

---

## Aplicar a listas existentes

Una vez ambos tasks completos, ejecutar sobre cada empresa con `--keep-old` para actualizar las vistas sin recrear listas ni tareas:

```bash
python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --keep-old
```

Esperado en la salida: `Creando/actualizando vista 'Vista CI'...` por cada lista, sin errores.

> **Nota:** Si alguna lista retorna 400 en el PUT de la vista, es el riesgo documentado en el spec — ajustar el formato de columna custom de `{"field": "custom_fields", "field_id": ...}` a `{"field": "<uuid>", "hidden": false}` en `clickup_api.py:create_list_view`.
