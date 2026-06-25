# CI ClickUp — Control Interno en ClickUp

Sistema Python que lee un Excel y crea tareas de auditoría en ClickUp con campos personalizados, checklists de criterios, descripción con metodología y asignación de responsables.

## Arquitectura

```
excel_parser.py   → lee ci_clickup.xlsx, retorna list[dict]
doc_builder.py    → construye markdown de descripción por empresa
clickup_api.py    → cliente REST ClickUp API v2
create_tasks.py   → orquestador CLI (punto de entrada)
tests/            → pytest, 16 tests (4+7+5)
```

## Cómo ejecutar

```bash
# Vista previa sin tocar ClickUp
python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx --dry-run

# Ejecución real
python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx

# Tests
python -m pytest tests/ -v
```

## Variables de entorno (.env)

```
CLICKUP_API_KEY=...
CLICKUP_SPACE_ID=90176162847       # Espacio "Control Interno"
CLICKUP_TEAM_ID=90171024921
CLICKUP_ADMIN_EMAIL=controlinternoauditorcampo9@apolo.com.py
```

El archivo `.env` está en gitignore. Nunca commitear la API key.

## Estado actual en ClickUp (APOLO IMPORT SA)

- Folder: `APOLO IMPORT SA` (ID: 90179533224)
- Lista: `CONTROLES 2026` (ID: 901714772443)
- Tareas creadas: 7 (códigos 2, 29, 51, 61, 71, 73, 74)
- Statuses: PENDIENTE → EN PROCESO → COMPLETADA

## Estructura de cada tarea

- **Campos personalizados**: TIPO DE TAREA, ÁREA DE CONTROL, COD. TAREA, FRECUENCIA, EVIDENCIA (number), COMENTARIOS (text)
- **Checklist "CRITERIOS"**: ítems específicos por tarea (del Excel)
- **Descripción**: Metodología + Premisas + Evidencia requerida (extraídos del Excel, sección GRUPO APOLO)
- **Asignados**: por correo desde columna `CORREO RESPONSABLE` del Excel
- **Watcher**: siempre el admin (`CLICKUP_ADMIN_EMAIL`)
- **Privada**: sí — cada responsable solo ve sus tareas; el admin ve todas
- **Recurrencia**: Diario / Mensual / Semestral desde 01/01/YYYY

## Agregar una nueva empresa

1. Agregar filas en `ci_clickup.xlsx` con la columna `EMPRESA` = nombre de la empresa nueva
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
   Se crea automáticamente un folder nuevo en el espacio y una lista `CONTROLES 2026`.

## Usuarios pendientes de invitar a ClickUp

Estos correos no están en el workspace y sus tareas quedaron sin asignar. Invitarlos desde **Settings → Members → Invite**, luego re-ejecutar el script (las tareas existentes no se duplican, pero tampoco se actualizan los assignees — ver nota abajo):

- `controlinternoauditorcampo1@apolo.com.py`
- `controlinternoauditorcampo2@apolo.com.py`
- `controlinternoauditorcampo5@apolo.com.py`

> **Nota**: el script tiene lógica get-or-create para folders, listas y campos, pero NO para tareas (siempre crea nuevas). Si se necesita re-asignar usuarios a tareas existentes, hacerlo manualmente en ClickUp o pedir que se agregue lógica de update.

## PENDIENTE — Recurrencia automática de tareas

**Estado**: no resuelto. Las 7 tareas existen en ClickUp con `start_date=01/01/2026` y `due_date` según frecuencia, pero sin recurrencia configurada.

**Lo investigado**:
- La API pública v2 de ClickUp no expone endpoint de recurrencia (campo `recur` en task creation es ignorado silenciosamente).
- El endpoint privado descubierto por intercepción de red (Playwright) es:
  ```
  PUT https://frontdoor-prod-us-west-2-3.clickup.com/scheduling/v2/task/{task_id}/recur
  ```
- Payload capturado (MONTHLY, último día de mes):
  ```json
  {
    "rrule": "DTSTART:20260131T000000Z\nRRULE:FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=-1",
    "periodically": false, "simple_settings": true, "ignore_weekends": false,
    "hours": 20, "minutes": 59, "create_new_task": false, "recur_data": null,
    "month_setting": "last", "last_recur_output": 1769817599000,
    "status_type": 1, "recur_new_status": "pendiente",
    "recur_new_status_id": "p90176162847_uQQYhAkm",
    "recur_on_schedule": false, "reschedule_on_due_date_change": true,
    "timezone": "America/Asuncion"
  }
  ```
- Para DAILY: `RRULE:FREQ=DAILY;INTERVAL=1`, sin `month_setting`, `DTSTART:20260101T000000Z`.
- Script `set_recurring.py` usa Playwright + `page.evaluate(fetch(...))` para ejecutar el PUT con la sesión autenticada del navegador. **Falló**: el fetch desde `app.clickup.com` hacia `frontdoor-prod-*.clickup.com` es rechazado (CORS o auth token no propagado).

**Próximo paso**: probar capturando el header `Authorization` del request interceptado y usarlo directamente con `requests` (sin navegador). Alternativamente, explorar si hay otro mecanismo de autenticación (cookie de sesión, token en localStorage).

**IDs de las 7 tareas actuales**:
| Tarea | ID | Frecuencia |
|-------|----|-----------|
| Tarea 2 | 86e21epzp | Mensual |
| Tarea 29 | 86e21eq3n | Mensual |
| Tarea 51 | 86e21eq88 | Mensual |
| Tarea 61 | 86e21eqcd | Diario |
| Tarea 73 | 86e21eqfb | Diario |
| Tarea 74 | 86e21eqj1 | Mensual |
| Tarea 71 | 86e21eqnc | Mensual |

---

## Quirks conocidos de la API ClickUp v2

- `create_list`: payload solo con `statuses`, NO incluir `status` (conflicto → 400)
- `create_custom_field`: respuesta es `{"field": {"id": "..."}}`, no `{"id": "..."}`
- `add_checklist_item`: endpoint es `/checklist/{id}/checklist_item` (sin prefijo `/task/{id}`)
- Docs API (`/workspaces/{id}/docs`): devuelve 404 en este plan — la metodología va en la descripción de la tarea
- `add_watcher`: usa PUT a `/task/{id}` con body `{"watchers": {"add": [user_id]}}`

## Columnas del Excel (`ci_clickup.xlsx`)

| Columna | Uso |
|---------|-----|
| COD. TAREA | ID numérico de la tarea |
| CONTROLES ESPECÍFICOS | Nombre de la tarea |
| TIPO DE TAREA | Campo personalizado |
| ÁREA DE CONTROL | Campo personalizado |
| FRECUENCIA | Diario / Mensual / Semestral |
| EMPRESA | Filtro por empresa |
| CORREO RESPONSABLE | Uno o varios, separados por coma |
| CRITERIO 0..6 | Ítems del checklist CRITERIOS |
| METODOLOGÍA ACTUALIZADA 2026 | Descripción: sección Metodología |
| PREMISAS | Descripción: sección Premisas |
| EVIDENCIA | Descripción: sección Evidencia requerida |
