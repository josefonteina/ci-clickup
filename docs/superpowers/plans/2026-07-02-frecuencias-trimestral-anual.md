# Frecuencias Trimestral y Anual Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agregar soporte para las frecuencias `"Trimestral"` y `"Anual"` al motor de periodos de `renovar_tareas.py`, y corregir la documentación desactualizada (código y `CLAUDE.md`) para reflejar las 7 frecuencias reales que el sistema soporta.

**Architecture:** Dos funciones puras existentes, `period_label(frecuencia, period_start)` y `generate_periods(frecuencia, año, until, desde=None)` en `renovar_tareas.py`, ya despachan por `frecuencia` con una rama `if`/`elif` por valor. Se agrega una rama nueva a cada función por cada frecuencia nueva, sin tocar ningún otro archivo — `create_tasks.py`, `doc_builder.py` y `exportar_tareas.py` consumen `frecuencia` de forma genérica.

**Tech Stack:** Python 3, `datetime`/`calendar` de la stdlib, pytest.

## Global Constraints

- Ningún cambio en `excel_parser.py` — `frecuencia` ya se lee como string libre sin validación (spec: "Fuera de alcance").
- Ningún cambio en `create_tasks.py`, `doc_builder.py`, `exportar_tareas.py` (spec: "Fuera de alcance").
- Sin tests de integración contra ClickUp real — convención ya usada en el resto de la suite (spec: "Testing").
- Etiquetas exactas decididas con el usuario: Trimestral → `"1er Trimestre 2026"` / `"2do Trimestre 2026"` / `"3er Trimestre 2026"` / `"4to Trimestre 2026"`; Anual → `"Año 2026"`.
- Rangos de fecha en UTC (`tzinfo=timezone.utc`), mismo patrón que las ramas `"Mensual"`/`"Semestral"` ya existentes.

---

## Task 1: `period_label()` soporta Trimestral y Anual

**Files:**
- Modify: `renovar_tareas.py:115-130` (función `period_label`)
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: nada nuevo — `period_label(frecuencia: str, period_start: datetime) -> str` ya existe y es la firma que se extiende.
- Produces: `period_label("Trimestral", ...)` y `period_label("Anual", ...)` con las etiquetas exactas usadas en las pruebas de este task y reutilizadas en Task 2/3.

- [ ] **Step 1: Agregar el import de `datetime`/`timezone` y las funciones a testear en `tests/test_renovar_tareas.py`**

Reemplazar la línea 1 actual:

```python
from renovar_tareas import checklist_item_text, _es_sin_anomalias, _group_by_list, folder_name_for, list_name_for, CUSTOM_FIELDS_DEF, RESULTADO_FIELD_NAME, build_custom_field_values
```

por:

```python
from datetime import datetime, timezone

from renovar_tareas import checklist_item_text, _es_sin_anomalias, _group_by_list, folder_name_for, list_name_for, CUSTOM_FIELDS_DEF, RESULTADO_FIELD_NAME, build_custom_field_values, period_label, generate_periods
```

- [ ] **Step 2: Escribir los tests que fallan para `period_label` con Trimestral y Anual**

Agregar al final de `tests/test_renovar_tareas.py`:

```python
def test_period_label_trimestral_q1():
    assert period_label("Trimestral", datetime(2026, 2, 15, tzinfo=timezone.utc)) == "1er Trimestre 2026"


def test_period_label_trimestral_q2():
    assert period_label("Trimestral", datetime(2026, 5, 1, tzinfo=timezone.utc)) == "2do Trimestre 2026"


def test_period_label_trimestral_q3():
    assert period_label("Trimestral", datetime(2026, 8, 20, tzinfo=timezone.utc)) == "3er Trimestre 2026"


def test_period_label_trimestral_q4():
    assert period_label("Trimestral", datetime(2026, 11, 30, tzinfo=timezone.utc)) == "4to Trimestre 2026"


def test_period_label_anual():
    assert period_label("Anual", datetime(2026, 6, 1, tzinfo=timezone.utc)) == "Año 2026"
```

- [ ] **Step 3: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_renovar_tareas.py -k "trimestral or anual" -v`
Expected: 5 tests FAIL — `period_label` devuelve `""` para `"Trimestral"`/`"Anual"` (ninguna rama las reconoce todavía).

- [ ] **Step 4: Implementar las ramas nuevas en `period_label`**

Reemplazar en `renovar_tareas.py:115-130`:

```python
def period_label(frecuencia: str, period_start: datetime) -> str:
    """Etiqueta legible del periodo para incluir en el nombre de la tarea."""
    if frecuencia == "Diario":
        return period_start.strftime("%Y-%m-%d")
    if frecuencia == "Semanal":
        week = period_start.isocalendar()[1]
        return f"Semana {week} {period_start.year}"
    if frecuencia == "Quincenal":
        quincena = "1ra" if period_start.day <= 15 else "2da"
        return f"{quincena} Quincena {MONTHS_ES[period_start.month]} {period_start.year}"
    if frecuencia == "Mensual":
        return f"{MONTHS_ES[period_start.month]} {period_start.year}"
    if frecuencia == "Semestral":
        h = 1 if period_start.month <= 6 else 2
        return f"H{h} {period_start.year}"
    return ""
```

por:

```python
TRIMESTRE_ORDINAL = {1: "1er", 2: "2do", 3: "3er", 4: "4to"}


def period_label(frecuencia: str, period_start: datetime) -> str:
    """Etiqueta legible del periodo para incluir en el nombre de la tarea."""
    if frecuencia == "Diario":
        return period_start.strftime("%Y-%m-%d")
    if frecuencia == "Semanal":
        week = period_start.isocalendar()[1]
        return f"Semana {week} {period_start.year}"
    if frecuencia == "Quincenal":
        quincena = "1ra" if period_start.day <= 15 else "2da"
        return f"{quincena} Quincena {MONTHS_ES[period_start.month]} {period_start.year}"
    if frecuencia == "Mensual":
        return f"{MONTHS_ES[period_start.month]} {period_start.year}"
    if frecuencia == "Trimestral":
        ordinal = TRIMESTRE_ORDINAL[(period_start.month - 1) // 3 + 1]
        return f"{ordinal} Trimestre {period_start.year}"
    if frecuencia == "Semestral":
        h = 1 if period_start.month <= 6 else 2
        return f"H{h} {period_start.year}"
    if frecuencia == "Anual":
        return f"Año {period_start.year}"
    return ""
```

Nota: `TRIMESTRE_ORDINAL` se define como constante a nivel de módulo (junto a `MONTHS_ES`, no dentro de la función) para no reconstruir el dict en cada llamada — mismo estilo que `MONTHS_ES`.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_renovar_tareas.py -k "trimestral or anual" -v`
Expected: 5 tests PASS

- [ ] **Step 6: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: agregar frecuencias Trimestral y Anual a period_label"
```

---

## Task 2: `generate_periods()` soporta Trimestral y Anual

**Files:**
- Modify: `renovar_tareas.py:189-207` (función `generate_periods`, entre las ramas `"Mensual"` y `"Semestral"`, y después de `"Semestral"`)
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: `period_label` de Task 1 (ya importado en el test file). `generate_periods(frecuencia: str, año: int, until: datetime, desde: datetime = None) -> list[tuple[datetime, datetime]]` ya existe y es la firma que se extiende.
- Produces: `generate_periods("Trimestral", ...)` devuelve 4 tuplas `(start, end)` por año; `generate_periods("Anual", ...)` devuelve 1 tupla. Estas listas las consume `create_tasks.py`/`renovar_tareas.py` sin cambios (ya iteran genéricamente sobre el resultado).

- [ ] **Step 1: Escribir los tests que fallan para `generate_periods` con Trimestral y Anual**

Agregar al final de `tests/test_renovar_tareas.py`:

```python
def test_generate_periods_trimestral_full_year():
    until = datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)
    periods = generate_periods("Trimestral", 2026, until)
    assert periods == [
        (datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 3, 31, 23, 59, 59, tzinfo=timezone.utc)),
        (datetime(2026, 4, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 6, 30, 23, 59, 59, tzinfo=timezone.utc)),
        (datetime(2026, 7, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 9, 30, 23, 59, 59, tzinfo=timezone.utc)),
        (datetime(2026, 10, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)),
    ]


def test_generate_periods_trimestral_partial_overlap_keeps_active_quarter():
    desde = datetime(2026, 5, 15, tzinfo=timezone.utc)
    until = datetime(2026, 5, 15, 23, 59, 59, tzinfo=timezone.utc)
    periods = generate_periods("Trimestral", 2026, until, desde=desde)
    assert periods == [
        (datetime(2026, 4, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 6, 30, 23, 59, 59, tzinfo=timezone.utc)),
    ]


def test_generate_periods_anual_full_year():
    until = datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)
    periods = generate_periods("Anual", 2026, until)
    assert periods == [
        (datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)),
    ]


def test_generate_periods_anual_partial_overlap_keeps_year():
    desde = datetime(2026, 6, 1, tzinfo=timezone.utc)
    until = datetime(2026, 6, 1, 23, 59, 59, tzinfo=timezone.utc)
    periods = generate_periods("Anual", 2026, until, desde=desde)
    assert periods == [
        (datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)),
    ]
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_renovar_tareas.py -k "generate_periods" -v`
Expected: 4 tests FAIL — `generate_periods` devuelve `[]` para `"Trimestral"`/`"Anual"` (ninguna rama las reconoce todavía).

- [ ] **Step 3: Implementar las ramas nuevas en `generate_periods`**

En `renovar_tareas.py`, insertar la rama `"Trimestral"` entre la rama `"Mensual"` (termina en la línea actual 195, `periods.append((start, end))`) y la rama `"Semestral"` (línea actual 197), e insertar la rama `"Anual"` después del cierre de la rama `"Semestral"` (línea actual 205) y antes de `return periods` (línea actual 207):

```python
    elif frecuencia == "Mensual":
        for month in range(1, 13):
            start = datetime(año, month, 1, 0, 0, 0, tzinfo=timezone.utc)
            last_day = calendar.monthrange(año, month)[1]
            end = datetime(año, month, last_day, 23, 59, 59, tzinfo=timezone.utc)
            if overlaps(start, end):
                periods.append((start, end))

    elif frecuencia == "Trimestral":
        for q_start_month in (1, 4, 7, 10):
            q_end_month = q_start_month + 2
            last_day = calendar.monthrange(año, q_end_month)[1]
            start = datetime(año, q_start_month, 1, 0, 0, 0, tzinfo=timezone.utc)
            end   = datetime(año, q_end_month, last_day, 23, 59, 59, tzinfo=timezone.utc)
            if overlaps(start, end):
                periods.append((start, end))

    elif frecuencia == "Semestral":
        for start, end in [
            (datetime(año, 1, 1, tzinfo=timezone.utc),
             datetime(año, 6, 30, 23, 59, 59, tzinfo=timezone.utc)),
            (datetime(año, 7, 1, tzinfo=timezone.utc),
             datetime(año, 12, 31, 23, 59, 59, tzinfo=timezone.utc)),
        ]:
            if overlaps(start, end):
                periods.append((start, end))

    elif frecuencia == "Anual":
        start = datetime(año, 1, 1, 0, 0, 0, tzinfo=timezone.utc)
        end   = datetime(año, 12, 31, 23, 59, 59, tzinfo=timezone.utc)
        if overlaps(start, end):
            periods.append((start, end))

    return periods
```

(La rama `"Mensual"` y la rama `"Semestral"` no cambian de contenido — se muestran completas solo para ubicar exactamente dónde entran las dos ramas nuevas.)

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_renovar_tareas.py -k "generate_periods" -v`
Expected: 4 tests PASS

- [ ] **Step 5: Correr toda la suite para verificar que no se rompió nada existente**

Run: `python -m pytest tests/ -v`
Expected: todos los tests PASS (incluye los 9 tests preexistentes de `test_renovar_tareas.py` más los 9 nuevos de Task 1 y Task 2, y el resto de `tests/`).

- [ ] **Step 6: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: agregar frecuencias Trimestral y Anual a generate_periods"
```

---

## Task 3: Corregir documentación desactualizada (docstring + CLAUDE.md)

**Files:**
- Modify: `renovar_tareas.py:9-12` (docstring del módulo)
- Modify: `CLAUDE.md:75-78` (bullet "Nombre" en "Estructura de cada tarea")
- Modify: `CLAUDE.md:226` (fila `FRECUENCIA` en la tabla de columnas del Excel)

**Interfaces:**
- Consumes: las etiquetas exactas producidas por `period_label` en Task 1 (Trimestral, Semanal, Quincenal, Anual) para que los ejemplos de documentación sean correctos y verificables.
- Produces: nada consumido por otro código — solo texto.

- [ ] **Step 1: Corregir el docstring de `renovar_tareas.py`**

Reemplazar en `renovar_tareas.py:9-12`:

```
Nomenclatura de nombres:
  Diario   -> "Tarea 61: Verificacion cierres - 2026-06-26"
  Mensual  -> "Tarea 2:  Conciliacion Banco    - Enero 2026"
  Semestral-> "Tarea 71: Inventario facturas   - H1 2026"
```

por:

```
Nomenclatura de nombres:
  Diario     -> "Tarea 61: Verificacion cierres - 2026-06-26"
  Semanal    -> "Tarea 30: Arqueo caja          - Semana 27 2026"
  Quincenal  -> "Tarea 40: Revision stock        - 1ra Quincena Julio 2026"
  Mensual    -> "Tarea 2:  Conciliacion Banco    - Junio 2026"
  Trimestral -> "Tarea 80: Revision presupuesto  - 3er Trimestre 2026"
  Semestral  -> "Tarea 71: Inventario facturas   - H1 2026"
  Anual      -> "Tarea 90: Auditoria general     - Año 2026"
```

- [ ] **Step 2: Corregir la lista de ejemplos de periodo en `CLAUDE.md`**

Reemplazar en `CLAUDE.md:75-78`:

```markdown
- **Nombre**: `Tarea {cod}: {nombre} - {periodo}` donde periodo es:
  - Diario → `2026-06-26`
  - Mensual → `Junio 2026`
  - Semestral → `H1 2026`
```

por:

```markdown
- **Nombre**: `Tarea {cod}: {nombre} - {periodo}` donde periodo es:
  - Diario → `2026-06-26`
  - Semanal → `Semana 27 2026`
  - Quincenal → `1ra Quincena Julio 2026`
  - Mensual → `Junio 2026`
  - Trimestral → `3er Trimestre 2026`
  - Semestral → `H1 2026`
  - Anual → `Año 2026`
```

- [ ] **Step 3: Corregir la tabla de columnas del Excel en `CLAUDE.md`**

Reemplazar en `CLAUDE.md:226`:

```
| FRECUENCIA | Diario / Mensual / Semestral |
```

por:

```
| FRECUENCIA | Diario / Semanal / Quincenal / Mensual / Trimestral / Semestral / Anual |
```

- [ ] **Step 4: Verificar que la suite completa sigue pasando (cambio es solo documentación, pero confirma que no se rompió nada al tocar el docstring)**

Run: `python -m pytest tests/ -v`
Expected: todos los tests PASS

- [ ] **Step 5: Commit**

```bash
git add renovar_tareas.py CLAUDE.md
git commit -m "docs: corregir nomenclatura de frecuencias en docstring y CLAUDE.md"
```

---

## Fuera de alcance (heredado del spec)

- Cambios en `excel_parser.py`, `create_tasks.py`, `doc_builder.py`, `exportar_tareas.py`.
- Migración de tareas existentes en ClickUp — este plan solo habilita frecuencias nuevas para filas que se agreguen al Excel a futuro.
- Agregar filas con estas frecuencias a `ci_clickup.xlsx` — queda a criterio del usuario.
