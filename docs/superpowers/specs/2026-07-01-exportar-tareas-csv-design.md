# Export de tareas ClickUp a CSV (reporte gerencial) — Diseño

Fecha: 2026-07-01
Alcance: todas las empresas presentes en `ci_clickup.xlsx` (hoy APOLO IMPORT SA y NEOMARKET SA).

## Contexto y propósito

Se necesita un reporte legible para gerencia/directorio con todo lo cargado en las tareas de ClickUp: resultado de cada auditoría, criterios evaluados y evidencia registrada por criterio, responsables, fechas. Hoy esa información solo existe dentro de ClickUp (campos personalizados + checklist "CRITERIOS" por tarea, ver `docs/superpowers/specs/2026-07-01-neomarket-checklist-criterios-design.md`); no hay ningún export existente en el proyecto.

## Precondición: formato único (checklist)

Desde 2026-07-01, `create_tasks.py`/`renovar_tareas.py` crean los criterios y su evidencia como un checklist por tarea (ver spec referenciada arriba), no como campos de Lista (`CRITERIOS T{cod}`/`EVIDENCIA {criterio}`). Ese cambio no fue condicional por empresa: aplica a cualquier tarea nueva de cualquier empresa, incluida APOLO IMPORT SA (que nunca tuvo el problema de sectores compartidos, pero comparte el mismo código de creación).

Esto deja tareas viejas de APOLO IMPORT SA (creadas antes de 2026-07-01) con los criterios en el formato viejo (campos de Lista), mientras que las tareas nuevas de cualquier empresa usan el checklist. **Este script solo lee el formato checklist.** Es responsabilidad operativa, fuera del alcance de este script, dejar a APOLO IMPORT SA con todas sus tareas en el formato checklist antes de correr el export — limpiando y recreando con `limpiar_tareas.py` + `create_tasks.py`, igual que se hizo para NEOMARKET SA. Si se corre el export sin haber migrado, las tareas viejas de Apolo simplemente no tendrán columnas `Criterio N`/`Evidencia N` pobladas (checklist vacío/inexistente), pero el resto de las columnas sí sale.

## Salida

Un único archivo CSV con **todas las empresas juntas**, distinguidas por la columna `Empresa`. Una fila por tarea/período de ClickUp (cada tarea de ClickUp = una fila).

**Nombre de archivo:** `reporte_ci_{YYYY-MM-DD}.csv` (fecha de generación), en el directorio del proyecto, salvo que se pase `--output`.

**Columnas** (en este orden):

```
Empresa, Sucursal, Sector/Lista, Cod. Tarea, Nombre, Periodo,
Tipo de Tarea, Área de Control, Frecuencia, Resultado, Comentarios,
Responsable(s), Status, Fecha Inicio, Fecha Vencimiento, Fecha Actualización/Cierre,
Criterio 1, Evidencia 1, Criterio 2, Evidencia 2, ..., Criterio N, Evidencia N
```

- `N` es el máximo número de items de checklist que tenga cualquier tarea exportada — se calcula dinámicamente sobre los datos recolectados, no es un valor fijo en el código. Tareas con menos criterios que `N` dejan esas columnas en blanco.
- `Sector/Lista`: nombre de la Lista de ClickUp a la que pertenece la tarea (para NEOMARKET SA es el sector, ej. `SALA VENTA`; para empresas sin sector es `Tarea {cod}: {nombre}`, igual al nombre de la Lista).
- `Responsable(s)`: emails de los asignados de la tarea, separados por coma; vacío si no hay asignados.
- `Status`: el status de ClickUp tal cual (`pendiente` / `en ejecución` / `ejecutado`).
- `Fecha Actualización/Cierre`: `date_closed` si la tarea está cerrada (`date_closed` no nulo), sino `date_updated`. Ambas fechas de ClickUp vienen en epoch-ms; se formatean como `YYYY-MM-DD HH:MM`.
- `Criterio N`: el texto del criterio tal cual aparece en el nombre del item del checklist, sin el sufijo de evidencia (ej. `"Sobrante"`, o `"Sin anomalías"` para ese criterio especial).
- `Evidencia N`: el número que el auditor haya editado en el item del checklist (ej. `3` si el item dice `"Sobrante — Evidencia: 3"`); vacío para el criterio "Sin anomalías" (nunca lleva sufijo de evidencia) o si el item no matchea el patrón esperado (edición manual que rompió el formato — se deja en blanco en vez de fallar).

No se incluye una columna de "cumplido"/tildado por criterio — el checklist item también tiene un estado de check, pero no se exporta (el campo `RESULTADO` a nivel tarea ya resume si hubo o no anomalías).

## Recorrido y fuente de datos

Por cada empresa única en `ci_clickup.xlsx` (vía `parse_excel`, igual que el resto de los scripts):

1. Resolver el Space por nombre (`ClickUpClient.get_space_by_name`, ya existe).
2. Listar los Folders del Space (`get_folders(space_id)` — nuevo método).
3. Por cada Folder, listar sus Listas (`get_lists(folder_id)` — nuevo método).
4. Por cada Lista, listar sus tareas (`get_all_tasks(list_id)`, ya existe — trae id/nombre, abiertas y cerradas).
5. Por cada tarea, traer el detalle completo (`get_task_detail(task_id)` — nuevo método, `GET /task/{id}`) para obtener `custom_fields`, `checklists`, `assignees`, `status`, `date_created`, `date_updated`, `date_closed`, `start_date`, `due_date` en un solo llamado. Se usa el detalle individual (no el listado bulk) porque es el único endpoint verificado que devuelve el checklist completo por tarea.

### Volumen y rate limiting

Con ambas empresas activas hoy, el total de tareas históricas ronda algunos miles (NEOMARKET SA sola generó 428 períodos solo para 2026 en el dry-run de la migración anterior). Cada tarea implica un `GET /task/{id}` individual, así que el script puede tardar varios minutos — aceptable para un reporte que se corre manualmente, no en el cron diario. Si la API devuelve 429 (rate limit), el cliente reintenta con backoff exponencial (1s, 2s, 4s, hasta 3 intentos) antes de abortar esa tarea puntual con un `[WARN]` en la consola (no aborta todo el export por una tarea).

## Componentes

### `clickup_api.py` (extender)

Tres métodos nuevos en `ClickUpClient`, siguiendo el estilo ya existente (paginación donde aplica, reintento simple):

```python
def get_folders(self, space_id: str) -> list:
    return self._get(f"/space/{space_id}/folder")["folders"]

def get_lists(self, folder_id: str) -> list:
    return self._get(f"/folder/{folder_id}/list").get("lists", [])

def get_task_detail(self, task_id: str) -> dict:
    return self._get(f"/task/{task_id}")
```

`get_or_create_folder` y `create_list` ya hacen internamente el mismo `GET` — se refactorizan para llamar a estos dos métodos nuevos en vez de duplicar el `self._get(...)`.

El reintento con backoff para 429 se agrega en `_get` (afecta a todos los métodos GET del cliente, no solo a los nuevos): si la respuesta es 429, espera y reintenta hasta 3 veces antes de propagar el error.

### `exportar_tareas.py` (nuevo)

Script standalone, mismo patrón que `create_tasks.py`/`renovar_tareas.py`/`limpiar_tareas.py`.

**Helpers puros** (testeables sin ClickUp real):

```python
def parse_checklist_item(item_name: str) -> tuple[str, str | None]:
    """Inverso de checklist_item_text. Devuelve (criterio, evidencia_o_None)."""
    m = re.match(r"^(.*) — Evidencia: (\d+)$", item_name)
    if m:
        return m.group(1), m.group(2)
    return item_name, None

def sucursal_from_folder_name(folder_name: str, empresa: str) -> str:
    """Inverso de folder_name_for. 'PANEL {EMPRESA} - {SUC}' o 'PANEL {SUC}' -> {SUC}."""
    prefix_con_empresa = f"PANEL {empresa} - "
    if folder_name.startswith(prefix_con_empresa):
        return folder_name[len(prefix_con_empresa):]
    if folder_name.startswith("PANEL "):
        return folder_name[len("PANEL "):]
    return folder_name

def parse_task_name(name: str) -> tuple[str, str, str]:
    """'Tarea {cod}: {nombre} - {periodo}' -> (cod, nombre, periodo)."""
    prefix, periodo = name.rsplit(" - ", 1)
    cod_str, nombre = prefix.removeprefix("Tarea ").split(": ", 1)
    return cod_str, nombre, periodo
```

**Función principal** `export(excel_path: str, output_path: str = None) -> str` (devuelve la ruta escrita):
1. `parse_excel(excel_path)` → lista de tarea_defs → set de empresas únicas.
2. Por cada empresa: recorrido descrito arriba, acumulando una lista de dicts (una por tarea de ClickUp).
3. Por cada tarea, construir el dict de la fila: columnas fijas desde `custom_fields`/`assignees`/`status`/fechas (usando los helpers para derivar sucursal/cod/nombre/periodo), y expandir el checklist `"CRITERIOS"` (si existe) a pares `Criterio N`/`Evidencia N` usando `parse_checklist_item`.
4. Calcular `N` = máximo de items de checklist entre todas las filas recolectadas.
5. Armar un `DataFrame` de pandas con las columnas fijas + `Criterio 1..N`/`Evidencia 1..N`, y escribir con `to_csv(output_path, index=False, encoding='utf-8-sig')` (BOM UTF-8 para que Excel en Windows abra bien los acentos).

**CLI:**

```bash
python exportar_tareas.py --excel ci_clickup.xlsx
python exportar_tareas.py --excel ci_clickup.xlsx --output reporte_ci_2026-07-01.csv
```

`--output` es opcional; default `reporte_ci_{fecha_de_hoy}.csv` en el directorio de trabajo.

## Testing

- `tests/test_exportar_tareas.py` (nuevo): tests unitarios para los 3 helpers puros:
  - `parse_checklist_item`: criterio con sufijo de evidencia (ej. `"Sobrante — Evidencia: 3"` → `("Sobrante", "3")`); "Sin anomalías" sin sufijo → `("Sin anomalías", None)`; texto que no matchea el patrón (edición manual rota) → texto completo, `None`.
  - `sucursal_from_folder_name`: con prefijo de empresa (`"PANEL APOLO IMPORT SA - CDE"` → `"CDE"`), sin prefijo de empresa (`"PANEL BOX MINGA GUAZU"` → `"BOX MINGA GUAZU"`).
  - `parse_task_name`: caso normal (`"Tarea 55: Arqueo en riñoneras - Semana 26 2026"` → `("55", "Arqueo en riñoneras", "Semana 26 2026")`); nombre de tarea que contiene un guión propio en el medio (ej. `"Tarea 2: Conciliación Banco-Efectivo - Enero 2026"` → confirmar que `rsplit(" - ", 1)` toma el último separador y no rompe con el guión interno).
- Sin tests de integración contra ClickUp real (misma convención del proyecto) — la validación final es manual, corriendo el script contra ambas empresas y revisando el CSV generado.

## Fuera de alcance

- Soporte para el formato viejo (`CRITERIOS T{cod}`/`EVIDENCIA {criterio}` como campos de Lista) — se asume que todas las tareas exportadas usan el checklist nuevo (ver "Precondición" arriba).
- Migrar APOLO IMPORT SA al checklist — es un prerequisito operativo (`limpiar_tareas.py` + `create_tasks.py`), no parte de este script.
- Salida en `.xlsx` o un archivo por empresa — se descartó a favor de un único CSV con columna `Empresa`.
- Automatización en el cron diario — este es un reporte manual, se corre a demanda.
- Columna de estado tildado/no-tildado por criterio.
