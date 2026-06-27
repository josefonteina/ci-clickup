# CI ClickUp — Control Interno en ClickUp

Sistema Python que lee un Excel y crea tareas de auditoría en ClickUp con campos personalizados, checklists de criterios, descripción con metodología y asignación de responsables.

## Arquitectura

```
excel_parser.py   → lee ci_clickup.xlsx, retorna list[dict] (incluye campo sucursal)
doc_builder.py    → construye markdown de descripción por empresa
clickup_api.py    → cliente REST ClickUp API v2
create_tasks.py   → setup inicial: crea folder, listas por tarea, campos y tareas
renovar_tareas.py → renovación diaria: crea períodos nuevos (Task Scheduler)
feriados.json     → feriados nacionales Paraguay 2026-2027
tests/            → pytest, 18 tests (7+7+4)
```

## Cómo ejecutar

```bash
# Vista previa sin tocar ClickUp
python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx --dry-run

# Ejecución real (crea las 3 sucursales)
python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx

# Solo una sucursal
python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx --sucursal CDE

# Conservar listas viejas (no elimina CONTROLES YYYY si existe)
python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx --keep-old

# Renovación diaria (corre todas las sucursales automáticamente)
python renovar_tareas.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx

# Tests
python -m pytest tests/ -v
```

## Variables de entorno (.env)

```
CLICKUP_API_KEY=...
CLICKUP_SPACE_ID=90176162847       # Espacio "Control Interno"
CLICKUP_TEAM_ID=90171024921
CLICKUP_ADMIN_EMAIL=controlinternoauditorcampo9@apolo.com.py
CLICKUP_WATCHER_EMAILS=controlinternoauditorcampo9@apolo.com.py,gtecontrolinterno@apolo.com.py
```

El archivo `.env` está en gitignore. Nunca commitear la API key.

## Estado actual en ClickUp (APOLO IMPORT SA)

- Folders por sucursal (recreados 2026-06-26, desde 2026-06-22):
  - `PANEL APOLO IMPORT SA - CDE` → listas Tarea 51, 61, 73, 74, 71
  - `PANEL APOLO IMPORT SA - MATRIZ` → listas Tarea 2, 29
  - `PANEL APOLO IMPORT SA - VILLA ELISA` → listas Tarea 51, 61, 73, 74, 71
- Cada lista = una definición de tarea; cada tarea en la lista = un período
- Statuses: **PENDIENTE** (open) → **EN EJECUCIÓN** (custom) → **EJECUTADO** (closed)

## Estructura de cada tarea

- **Nombre**: `Tarea {cod}: {nombre} - {periodo}` donde periodo es:
  - Diario → `2026-06-26`
  - Mensual → `Junio 2026`
  - Semestral → `H1 2026`
- **Campos personalizados**: TIPO DE TAREA, ÁREA DE CONTROL, COD. TAREA, FRECUENCIA, EVIDENCIA (number), COMENTARIOS (text), CRITERIOS T{cod} (labels/multi-select), RESULTADO (dropdown: SIN ANOMALÍAS / CON ANOMALÍAS)
- **Descripción**: Metodología + Premisas + Evidencia requerida (extraídos del Excel)
- **Asignados**: por correo desde columna `CORREO RESPONSABLE` del Excel
- **Watchers**: todos los emails en `CLICKUP_WATCHER_EMAILS` (separados por coma); si la var no existe, cae a `CLICKUP_ADMIN_EMAIL`
- **Privada**: sí — cada responsable solo ve sus tareas; el admin ve todas
- **Start date / Due date**: inicio y fin del período correspondiente

## Modelo de períodos (sin recurrencia nativa de ClickUp)

En vez de usar recurrencia de ClickUp (que salta al mes equivocado si se cierra tarde),
el sistema crea **una tarea por período**. El Task Scheduler corre `renovar_tareas.py`
cada día hábil y crea los períodos nuevos que hayan llegado a su fecha de inicio.

- Las tareas pasadas vencidas quedan en rojo (due date superada) — visibilidad de atrasos.
- Idempotente: nunca duplica; detecta por nombre exacto (abierta o cerrada).
- Diario: omite domingos y feriados nacionales de Paraguay (`feriados.json`).

## Task Scheduler (Windows)

`renovar_diario.bat` corre `renovar_tareas.py` cada día. Configurado con:

```
schtasks /create /tn "CI_ClickUp_Renovar" /tr "ruta\renovar_diario.bat"
         /sc daily /st 07:00 /ru SYSTEM
```

Log en: `renovar_diario.log` (mismo directorio).

## Agregar una nueva sucursal a una empresa existente

1. Agregar filas en `ci_clickup.xlsx` con `EMPRESA` = empresa existente y `SUCURSAL` = nombre nuevo.
2. Ejecutar (solo crea la nueva lista, no toca las existentes gracias a `--sucursal`):
   ```bash
   python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx --sucursal "NUEVA SUC" --keep-old
   ```

## Agregar una nueva empresa

1. Agregar filas en `ci_clickup.xlsx` con `EMPRESA` = nombre de la empresa nueva y `SUCURSAL` = nombre de sucursal.
2. En `doc_builder.py`, agregar el mapeo en `EMPRESA_TO_KEY` y el marcador en `KNOWN_MARKERS`:
   ```python
   EMPRESA_TO_KEY = {
       "APOLO IMPORT SA": "GRUPO APOLO",
       "NUEVA EMPRESA SRL": "NUEVA EMPRESA",   # agregar aquí
   }
   KNOWN_MARKERS = ["GRUPO APOLO", "LOS JARDINES", "BOX", "NUEVA EMPRESA"]
   ```
3. En el Excel, las columnas de texto multi-empresa (Metodología, Premisas, Evidencia) deben seguir el formato:
   ```
   GRUPO APOLO: <contenido>
   NUEVA EMPRESA: <contenido>
   ```
4. Ejecutar:
   ```bash
   python create_tasks.py --empresa "NUEVA EMPRESA SRL" --año 2026 --excel ci_clickup.xlsx
   ```
   Se crea automáticamente folders `PANEL {EMPRESA} - {SUCURSAL}` con listas `Tarea {cod}: {nombre}` por cada tarea.

## Usuarios pendientes de invitar a ClickUp

Estos correos no están en el workspace y sus tareas quedaron sin asignar. Invitarlos desde **Settings → Members → Invite**, luego re-ejecutar el script (las tareas existentes no se duplican, pero tampoco se actualizan los assignees):

- `controlinternoauditorcampo1@apolo.com.py`
- `controlinternoauditorcampo2@apolo.com.py`
- `controlinternoauditorcampo5@apolo.com.py`

## Quirks conocidos de la API ClickUp v2

- `create_list`: payload solo con `statuses`, NO incluir `status` (conflicto → 400)
- `create_custom_field`: respuesta es `{"field": {"id": "..."}}`, no `{"id": "..."}`
- `add_checklist_item`: endpoint es `/checklist/{id}/checklist_item` (sin prefijo `/task/{id}`)
- Docs API (`/workspaces/{id}/docs`): devuelve 404 en este plan — la metodología va en la descripción de la tarea
- `add_watcher`: usa PUT a `/task/{id}` con body `{"watchers": {"add": [user_id]}}`
- `delete_list`: `DELETE /list/{list_id}` — elimina la lista y todas sus tareas en cascada
- `create_list`: el POST ignora completamente el payload `statuses` — los statuses correctos se aplican con un PUT inmediato después de crear (`update_list_statuses`); `"override_statuses": True` solo funciona en PUT, no en POST
- `DELETE/PUT /list/{id}/field/{fid}`: devuelve **405 siempre** — no hay endpoint para renombrar ni eliminar campos customizados vía API v2; la única forma es eliminar la lista completa y recrearla
- Campos de Space (`GET /space/{id}/field`) tampoco tienen endpoint de eliminación funcional en nuestro plan

## Notificaciones ClickUp (comportamiento por defecto)

- **Asignación de tarea** → email inmediato al responsable
- **Cambio de status** → solo in-app, NO email (el usuario debe habilitarlo en Settings → Notifications)
- **@mención en comentario** → email inmediato
- **Due date próxima** → email (configurable por usuario)
- Las tareas existentes NO actualizan watchers/assignees al re-ejecutar el script — solo las nuevas los reciben

## Columnas del Excel (`ci_clickup.xlsx`)

| Columna | Uso |
|---------|-----|
| COD. TAREA | ID numérico de la tarea |
| CONTROLES ESPECÍFICOS | Nombre de la tarea |
| TIPO DE TAREA | Campo personalizado |
| ÁREA DE CONTROL | Campo personalizado |
| FRECUENCIA | Diario / Mensual / Semestral |
| EMPRESA | Filtro por empresa |
| SUCURSAL | Filtro por sucursal (MATRIZ / CDE / VILLA ELISA) |
| CORREO RESPONSABLE | Uno o varios, separados por coma |
| CRITERIO 0..6 | Ítems del checklist CRITERIOS |
| METODOLOGÍA ACTUALIZADA 2026 | Descripción: sección Metodología |
| PREMISAS | Descripción: sección Premisas |
| EVIDENCIA | Descripción: sección Evidencia requerida |
