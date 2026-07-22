# Fix: parseo de evidencia del checklist CRITERIOS

## Contexto

Dos bugs detectados en datos reales de ClickUp que hacen que la columna
Evidencia (`exportar_tareas.py`, y por extensión `generar_snapshot_panel.py`
y el panel web) no muestre el valor correcto cargado por el auditor:

1. **Tarea 131, BOX LUQUE:** el ítem quedó como
   `"Cantidad de vencidos — Evidencia:11"` (sin espacio después de los dos
   puntos). El regex de `parse_checklist_item` exige un espacio literal
   (`r"^(.*) — Evidencia: (.+)$"`), así que no matchea nada: el ítem entero
   queda como criterio y la evidencia se pierde (queda vacía).

2. **Tarea 100, BOX MOG (2026-07-21):** el ítem es
   `"Incumplimiento de procedimiento — Evidencia: 157.2 sobrante venta en neg"`.
   `_normalizar_evidencia` extrae correctamente el número ignorando el texto
   suelto ("157.2"), pero como no hay coma en el string, asume que el único
   punto es separador de miles y lo borra → `"1572"` en vez de `"157,2"`.

Ambos confirmados leyendo directamente el checklist real vía la API de
ClickUp (no son casos hipotéticos).

## Fix 1 — espacio opcional tras "Evidencia:"

En `exportar_tareas.py`, `parse_checklist_item`:

```python
m = re.match(r"^(.*) — Evidencia:\s*(.+)$", item_name, re.DOTALL)
```

(antes: `r"^(.*) — Evidencia: (.+)$"`). Acepta cero o más espacios entre los
dos puntos y el valor, sin cambiar ningún otro comportamiento del parseo.

## Fix 2 — distinguir punto decimal de punto de miles

En `_normalizar_evidencia`, cuando el string no tiene coma y tiene exactamente
un punto, decidir por la cantidad de dígitos que siguen al punto:

- **Exactamente 3 dígitos** (`"5.400"`, `"100.000"`) → sigue siendo
  separador de miles, comportamiento actual sin cambios (cubierto por tests
  existentes: `test_parse_checklist_item_with_thousands_separator`,
  `test_parse_checklist_item_with_larger_thousands_separator`,
  `test_parse_checklist_item_negative_evidencia_becomes_absolute`).
- **1 o 2 dígitos** (`"157.2"`, `"27.5"`) → es un decimal; el punto se
  convierte en coma (`"157,2"`).

Múltiples puntos (ej. `"1.234.567"`) siguen tratándose como miles sin
cambios — no hay caso real de esto en los datos, y no forma parte de este fix.

Pseudocódigo del cambio:

```python
def _normalizar_evidencia(crudo: str) -> str:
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

## Alcance: sin backfill

`exportar_tareas.py` y `generar_snapshot_panel.py` leen el texto del
checklist directo desde la API de ClickUp en cada corrida — no persisten un
valor ya parseado en ningún lado propio. Corrigiendo el parser, la próxima
corrida (export manual o el snapshot cron cada 3hs) ya refleja el valor
correcto para las tareas históricas afectadas, sin necesidad de tocar datos
existentes ni de re-procesar nada.

## Tests

Agregar a `tests/test_exportar_tareas.py`:

- `parse_checklist_item("Cantidad de vencidos — Evidencia:11")` →
  `("Cantidad de vencidos", "11")` (sin espacio tras los dos puntos).
- `parse_checklist_item("Incumplimiento de procedimiento — Evidencia: 157.2 sobrante venta en neg")`
  → `("Incumplimiento de procedimiento", "157,2")` (decimal de 1 dígito con
  texto libre después).
- Caso de 2 dígitos decimales, ej. `"Evidencia: 27.5"` → `"27,5"`.

Los tests existentes de separador de miles (`5.400`, `100.000`, `-923.616`)
y de coma decimal (`27,52 kg`, `1.234,56 kg`) no cambian y deben seguir
pasando sin modificación.

## Fuera de alcance

- No se toca `panel/js/charts.js` (`formatEvidencia`) ni ningún otro código
  del frontend — ya muestra coma decimal correctamente una vez que el valor
  numérico que recibe es el correcto.
- No se agrega manejo especial para strings con más de un punto, ni para
  formatos que no aparecieron en los datos reales revisados.
