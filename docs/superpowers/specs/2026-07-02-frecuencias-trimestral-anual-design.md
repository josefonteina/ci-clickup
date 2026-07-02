# Agregar frecuencias Trimestral y Anual — Diseño

Fecha: 2026-07-02
Alcance: `renovar_tareas.py`, `CLAUDE.md`, `tests/test_renovar_tareas.py`.

## Contexto

El sistema soporta hoy 5 frecuencias en el motor de periodos (`period_label`/`generate_periods` en `renovar_tareas.py`): **Diario, Semanal, Quincenal, Mensual, Semestral**. `CLAUDE.md` documenta solo 3 (Diario/Mensual/Semestral) — Semanal y Quincenal ya están implementados y probados, pero la documentación quedó desactualizada respecto al código. Faltan agregar **Trimestral** y **Anual**, que hoy no tienen ninguna rama en `period_label` ni en `generate_periods` (una tarea con esa frecuencia generaría una etiqueta vacía y cero periodos).

`frecuencia` es un string libre leído de la columna `FRECUENCIA` del Excel (`excel_parser.py:34`, sin validación de valores permitidos) y se usa únicamente como clave de comparación (`==`) dentro de `period_label`/`generate_periods`. No hay ningún enum ni lista cerrada que actualizar aparte de esas dos funciones.

## Decisión de diseño

Agregar Trimestral y Anual siguiendo exactamente el mismo patrón que las 5 frecuencias existentes: una rama en `period_label` (etiqueta legible) y una rama en `generate_periods` (lista de tuplas `(start, end)` en UTC, filtradas con el helper `overlaps` ya existente). Ningún otro archivo necesita cambios — `create_tasks.py`, `doc_builder.py` y `exportar_tareas.py` consumen `frecuencia` de forma genérica (import de las funciones o lectura directa del Excel), sin ramas propias por frecuencia.

**Etiquetas decididas con el usuario:**
- Trimestral → `"1er Trimestre 2026"`, `"2do Trimestre 2026"`, `"3er Trimestre 2026"`, `"4to Trimestre 2026"`
- Anual → `"Año 2026"`

**Rangos de fecha:**
- Trimestral: 4 trimestres calendario fijos por año (Q1 ene-mar, Q2 abr-jun, Q3 jul-sep, Q4 oct-dic), mismo patrón que la rama `"Semestral"` existente (lista literal de tuplas start/end).
- Anual: 1 solo rango, 1-ene 00:00 a 31-dic 23:59:59 del año — mismo patrón, con un solo elemento en la lista.

Ninguna de las dos necesita lógica de días hábiles/feriados (eso es exclusivo de Diario) ni de `calendar.monthrange` (eso lo usan Quincenal/Mensual para el último día del mes).

## Cambio 1 — `period_label()` (líneas 115-130)

Agregar dos ramas antes del `return ""` final:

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
    if frecuencia == "Trimestral":
        ordinal = {1: "1er", 2: "2do", 3: "3er", 4: "4to"}[(period_start.month - 1) // 3 + 1]
        return f"{ordinal} Trimestre {period_start.year}"
    if frecuencia == "Semestral":
        h = 1 if period_start.month <= 6 else 2
        return f"H{h} {period_start.year}"
    if frecuencia == "Anual":
        return f"Año {period_start.year}"
    return ""
```

## Cambio 2 — `generate_periods()` (líneas 133-207)

Agregar dos ramas `elif`, entre `"Mensual"` y `"Semestral"` (Trimestral) y después de `"Semestral"` (Anual), para mantener el orden de granularidad creciente ya presente en el archivo:

```python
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
```

(La rama `"Semestral"` no cambia de contenido, solo se muestra para ubicar dónde entra Trimestral antes y Anual después.)

## Cambio 3 — Docstring del módulo (líneas 9-12)

Reemplazar la nomenclatura desactualizada:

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

## Cambio 4 — `CLAUDE.md`

Actualizar la sección "Estructura de cada tarea" (línea del bullet **Nombre**) y la tabla de columnas del Excel (fila `FRECUENCIA`) para reflejar las 7 frecuencias soportadas: Diario, Semanal, Quincenal, Mensual, Trimestral, Semestral, Anual — con un ejemplo de etiqueta por cada una, igual al bloque del Cambio 3.

## Testing

Agregar en `tests/test_renovar_tareas.py`, siguiendo el patrón ya existente para Semanal (líneas 87-99) y el resto de frecuencias:

- `period_label`: un caso Trimestral por cada uno de los 4 trimestres (verificar ordinal `1er/2do/3er/4to`) y un caso Anual.
- `generate_periods`: Trimestral genera 4 periodos para un año completo (`desde`=None, `until`=31-dic), con los rangos de fecha correctos (incluyendo el último día de mes de cada trimestre, ej. Q1 termina 31-mar); Anual genera exactamente 1 periodo con rango 1-ene a 31-dic.
- Un caso de `overlaps` parcial para ambas (ej. `desde` a mitad de un trimestre/año sigue incluyendo ese periodo, igual que ya se prueba para Semestral).

Sin tests de integración contra ClickUp real (convención del proyecto, ya usada en el resto de la suite).

## Fuera de alcance

- Cambios en `excel_parser.py` — `frecuencia` ya se lee como string libre sin validación, ningún cambio necesario para que acepte los valores nuevos.
- Cambios en `create_tasks.py`, `doc_builder.py`, `exportar_tareas.py` — no tienen ramas propias por frecuencia, consumen las funciones de `renovar_tareas.py` o leen el Excel de forma genérica.
- Migración de tareas existentes en ClickUp — este cambio solo habilita frecuencias nuevas para filas que se agreguen al Excel; no reclasifica tareas ya creadas.
- Validar que el Excel real (`ci_clickup.xlsx`) ya tenga filas con estas frecuencias — queda a criterio del usuario cuándo agregarlas.
