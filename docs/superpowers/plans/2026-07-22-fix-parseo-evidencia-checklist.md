# Fix Parseo de Evidencia del Checklist CRITERIOS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corregir dos bugs reales en `exportar_tareas.py` que hacen que la columna Evidencia del reporte/panel muestre un valor incorrecto (o vacío) cuando el checklist "CRITERIOS" de ClickUp tiene texto ligeramente distinto al formato esperado.

**Architecture:** Ambos fixes viven en las mismas dos funciones puras de `exportar_tareas.py` (`parse_checklist_item` y `_normalizar_evidencia`), ya cubiertas por tests unitarios en `tests/test_exportar_tareas.py`. No hay cambios de arquitectura ni de otros archivos — `generar_snapshot_panel.py` importa estas mismas funciones, así que se beneficia automáticamente sin tocarlo.

**Tech Stack:** Python 3, `re` (stdlib), `pytest`.

## Global Constraints

- No modificar el comportamiento de los tests existentes de separador de miles (`5.400` → `5400`, `100.000` → `100000`, `-923.616` → `923616`) ni de coma decimal (`27,52 kg` → `27,52`, `1.234,56 kg` → `1234,56`).
- Sin backfill ni migración de datos — el fix aplica solo a las funciones de parseo puro; los datos se leen en vivo de ClickUp en cada corrida.
- No tocar `panel/js/charts.js`, `generar_snapshot_panel.py` ni ningún otro archivo — está fuera de alcance del spec.

---

### Task 1: Tolerar espacio faltante tras "Evidencia:" en `parse_checklist_item`

**Files:**
- Modify: `exportar_tareas.py:37`
- Test: `tests/test_exportar_tareas.py`

**Interfaces:**
- Consumes: nada nuevo — usa el `parse_checklist_item(item_name: str) -> tuple[str, str | None]` ya existente.
- Produces: nada nuevo para otras tareas — este task solo cambia el comportamiento interno de `parse_checklist_item`, que ya es consumida por `task_to_row` (`exportar_tareas.py`) y `checklist_criterios` (`generar_snapshot_panel.py`) sin cambios de firma.

- [ ] **Step 1: Escribir el test que falla**

Agregar al final de `tests/test_exportar_tareas.py` (después de `test_parse_checklist_item_criterio_con_salto_de_linea`, línea 221):

```python
def test_parse_checklist_item_sin_espacio_tras_dos_puntos():
    assert parse_checklist_item("Cantidad de vencidos — Evidencia:11") == (
        "Cantidad de vencidos", "11",
    )
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `python -m pytest tests/test_exportar_tareas.py::test_parse_checklist_item_sin_espacio_tras_dos_puntos -v`
Expected: FAIL — `assert ('Cantidad de vencidos — Evidencia:11', None) == ('Cantidad de vencidos', '11')` (el regex actual no matchea sin el espacio, así que devuelve el string completo como criterio y `None` como evidencia).

- [ ] **Step 3: Implementar el fix mínimo**

En `exportar_tareas.py`, línea 37, cambiar:

```python
    m = re.match(r"^(.*) — Evidencia: (.+)$", item_name, re.DOTALL)
```

por:

```python
    m = re.match(r"^(.*) — Evidencia:\s*(.+)$", item_name, re.DOTALL)
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `python -m pytest tests/test_exportar_tareas.py::test_parse_checklist_item_sin_espacio_tras_dos_puntos -v`
Expected: PASS

- [ ] **Step 5: Correr toda la suite de tests del archivo para confirmar que no rompió nada**

Run: `python -m pytest tests/test_exportar_tareas.py -v`
Expected: todos los tests PASS, incluidos los de separador de miles y coma decimal ya existentes.

- [ ] **Step 6: Commit**

```bash
git add exportar_tareas.py tests/test_exportar_tareas.py
git commit -m "fix: tolerar espacio faltante tras 'Evidencia:' en checklist CRITERIOS"
```

---

### Task 2: Distinguir punto decimal de punto de miles en `_normalizar_evidencia`

**Files:**
- Modify: `exportar_tareas.py:17-25`
- Test: `tests/test_exportar_tareas.py`

**Interfaces:**
- Consumes: nada nuevo — usa la `_normalizar_evidencia(crudo: str) -> str` ya existente, llamada únicamente desde `parse_checklist_item` (mismo archivo, línea 39).
- Produces: nada nuevo para otras tareas.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `tests/test_exportar_tareas.py` (después del test agregado en el Task 1):

```python
def test_parse_checklist_item_punto_decimal_un_digito():
    assert parse_checklist_item(
        "Incumplimiento de procedimiento — Evidencia: 157.2 sobrante venta en neg"
    ) == ("Incumplimiento de procedimiento", "157,2")


def test_parse_checklist_item_punto_decimal_dos_digitos():
    assert parse_checklist_item("Sobrante — Evidencia: 27.5") == ("Sobrante", "27,5")
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_exportar_tareas.py::test_parse_checklist_item_punto_decimal_un_digito tests/test_exportar_tareas.py::test_parse_checklist_item_punto_decimal_dos_digitos -v`
Expected: FAIL — el primero da `("Incumplimiento de procedimiento", "1572")` en vez de `"157,2"`; el segundo da `("Sobrante", "275")` en vez de `"27,5"` (el punto se borra asumiendo separador de miles).

- [ ] **Step 3: Implementar el fix mínimo**

En `exportar_tareas.py`, reemplazar la función completa (líneas 17-25):

```python
def _normalizar_evidencia(crudo: str) -> str:
    """Limpia el sufijo de evidencia a formato numérico paraguayo (punto = miles,
    coma = decimal), descartando letras/unidades/espacios que un auditor haya
    cargado por error (ej. "27,52 kg" -> "27,52", no "2752"). Un punto único
    sin coma se interpreta como separador de miles solo si le siguen exactamente
    3 dígitos (ej. "5.400" -> "5400"); si le siguen 1 o 2 dígitos es decimal
    (ej. "157.2" -> "157,2"), ya que un auditor puede escribir el decimal con
    punto en vez de coma."""
    limpio = re.sub(r"[^0-9,.-]", "", crudo).lstrip("-")
    if "," in limpio:
        entero, _, decimal = limpio.rpartition(",")
        return f"{entero.replace('.', '')},{decimal}"
    if limpio.count(".") == 1:
        entero, decimal = limpio.split(".")
        if len(decimal) != 3:
            return f"{entero},{decimal}"
    return limpio.replace(".", "")
```

- [ ] **Step 4: Correr los tests nuevos y verificar que pasan**

Run: `python -m pytest tests/test_exportar_tareas.py::test_parse_checklist_item_punto_decimal_un_digito tests/test_exportar_tareas.py::test_parse_checklist_item_punto_decimal_dos_digitos -v`
Expected: PASS

- [ ] **Step 5: Correr toda la suite de tests del proyecto para confirmar que no rompió nada**

Run: `python -m pytest tests/ -v`
Expected: todos los tests PASS, incluidos `test_parse_checklist_item_with_thousands_separator`, `test_parse_checklist_item_with_larger_thousands_separator`, `test_parse_checklist_item_negative_evidencia_becomes_absolute`, `test_parse_checklist_item_strips_letters_and_units_but_keeps_decimal` y `test_parse_checklist_item_thousands_and_decimal_combined`.

- [ ] **Step 6: Commit**

```bash
git add exportar_tareas.py tests/test_exportar_tareas.py
git commit -m "fix: interpretar punto decimal de 1-2 digitos como coma en evidencia"
```

---

### Task 3: Verificación manual end-to-end contra las dos tareas reales

**Files:**
- Ninguno (solo verificación, sin cambios de código).

**Interfaces:**
- Consumes: `python exportar_tareas.py --excel ci_clickup.xlsx --output <tmp>.csv` (script CLI ya existente, sin cambios de firma).
- Produces: nada — task de verificación final.

- [ ] **Step 1: Correr el export real apuntando a un archivo temporal**

Run: `python exportar_tareas.py --excel ci_clickup.xlsx --output reporte_verificacion_fix_evidencia.csv`
Expected: el script termina sin `[WARN]` para BOX LUQUE ni BOX MOG, y crea `reporte_verificacion_fix_evidencia.csv`.

- [ ] **Step 2: Confirmar los dos valores corregidos en el CSV**

Abrir `reporte_verificacion_fix_evidencia.csv` (o filtrar con `pandas`/`grep`) y verificar:
- Fila de Tarea 131, BOX LUQUE, período `2da Quincena Julio 2026`: columna `Evidencia 1` (o la que corresponda al criterio "Cantidad de vencidos") = `11`.
- Fila de Tarea 100, BOX MOG, período `2026-07-21`: columna de evidencia del criterio "Incumplimiento de procedimiento" = `157,2`.

- [ ] **Step 3: Borrar el CSV de verificación**

Run: `rm reporte_verificacion_fix_evidencia.csv` (Bash) o `Remove-Item reporte_verificacion_fix_evidencia.csv` (PowerShell) — es un archivo de datos de auditoría temporal, no se versiona ni se conserva.

No hay commit en este task — es solo verificación.
