# NEOMARKET SA: rename MATRIZ→BOX MATRIZ y alta de LJ MATRIZ — Plan de Implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrar la sucursal de NEOMARKET SA que el Excel renombró de `MATRIZ` a `BOX MATRIZ` preservando el historial de auditoría en ClickUp, y dar de alta la sucursal nueva `LJ MATRIZ`, dejando ambas al día con los códigos de tarea nuevos sin arrastrar backfill histórico.

**Architecture:** Se agrega un método nuevo (`update_list_name`) al cliente `ClickUpClient` existente, siguiendo el mismo patrón que `update_list_statuses` ya usa (PUT sobre `/list/{id}`). La migración en sí (resolver la List real y renombrarla) es una operación de una sola vez ejecutada con un script ad hoc, no un archivo versionado. Todo lo demás (crear tareas nuevas, corregir asignaciones) usa los scripts ya existentes del proyecto sin modificarlos.

**Tech Stack:** Python 3.11, `requests`, `pytest`, ClickUp API v2. Sin dependencias nuevas.

## Global Constraints

- El rename debe hacerse **antes** de correr `create_tasks.py --sucursal "BOX MATRIZ"` — si se corre antes, `ci_clickup.xlsx` ya no tiene ninguna fila con `sucursal == "MATRIZ"`, así que no pasaría nada útil; si se corre `create_tasks.py` con el nombre viejo todavía activo en Excel, crearía una List `MATRIZ` nueva y vacía por error.
- Los códigos de tarea nuevos (161, 92, 59) se crean con `--desde 2026-08-03` (hoy) — sin backfill histórico desde enero, mismo criterio ya documentado en `CLAUDE.md` para la carga inicial de las 13 empresas nuevas.
- `--dry-run` siempre primero, antes de cualquier corrida real de `create_tasks.py` o `reasignar_auditor.py` contra ClickUp.
- No se modifica ningún archivo fuera de `clickup_api.py`, `tests/test_clickup_api.py` y `CLAUDE.md` — el resto del sistema ya es data-driven por el Excel (confirmado en el spec).
- Referencia: `docs/superpowers/specs/2026-08-03-neomarket-box-matriz-lj-matriz-design.md`.

---

### Task 1: `update_list_name` en `ClickUpClient`

**Files:**
- Modify: `clickup_api.py` (agregar el método junto a `update_list_statuses`, línea ~231)
- Test: `tests/test_clickup_api.py`

**Interfaces:**
- Produces: `ClickUpClient.update_list_name(self, list_id: str, name: str) -> None` — hace `PUT /list/{list_id}` con body `{"name": name}`. Usado por el script de migración del Task 2.

- [ ] **Step 1: Escribir el test que falla**

Agregar al final de `tests/test_clickup_api.py`, siguiendo el mismo estilo que `test_update_task_assignees_sends_add_and_rem` (línea 417):

```python
def test_update_list_name_sends_put_with_name(client):
    with patch('requests.Session.request', return_value=mock_response({})) as mock_req:
        client.update_list_name("list_xyz", "BOX MATRIZ")
    method = mock_req.call_args_list[0][0][0]
    url = mock_req.call_args_list[0][0][1]
    payload = mock_req.call_args_list[0][1]["json"]
    assert method == "PUT"
    assert url == f"{BASE}/list/list_xyz"
    assert payload == {"name": "BOX MATRIZ"}
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `python -m pytest tests/test_clickup_api.py::test_update_list_name_sends_put_with_name -v`
Expected: FAIL con `AttributeError: 'ClickUpClient' object has no attribute 'update_list_name'`

- [ ] **Step 3: Implementar el método**

En `clickup_api.py`, inmediatamente después de `update_list_statuses` (línea 231-232):

```python
    def update_list_name(self, list_id: str, name: str) -> None:
        self._put(f"/list/{list_id}", {"name": name})
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `python -m pytest tests/test_clickup_api.py::test_update_list_name_sends_put_with_name -v`
Expected: PASS

- [ ] **Step 5: Correr toda la suite de `clickup_api` para verificar que no rompió nada**

Run: `python -m pytest tests/test_clickup_api.py -v`
Expected: todos los tests PASS (incluidos los 40+ ya existentes)

- [ ] **Step 6: Commit**

```bash
git add clickup_api.py tests/test_clickup_api.py
git commit -m "feat: agregar update_list_name para renombrar Lists existentes"
```

---

### Task 2: Renombrar la List `MATRIZ` a `BOX MATRIZ` en ClickUp real

**Files:**
- Crear (temporal, en el scratchpad, no en el repo): `rename_matriz_neomarket.py`

**Interfaces:**
- Consumes: `ClickUpClient.update_list_name(list_id, name)` (Task 1), `ClickUpClient.get_space_by_name(team_id, name)`, `ClickUpClient.get_folders(space_id)`, `ClickUpClient.get_lists(folder_id)` (ya existentes), `CLICKUP_SPACE_NAME` de `renovar_tareas.py`.
- Produces: la List de ClickUp que hoy se llama `MATRIZ` bajo el Folder `NEOMARKET SA` pasa a llamarse `BOX MATRIZ`, mismo `list_id`. Las tareas 2, 65 y 91 (y todo su historial de checklists/evidencia/comentarios) quedan intactas.

- [ ] **Step 1: Confirmar en el Excel real que la sucursal vieja ya no aparece**

Run:
```bash
python -c "
from excel_parser import parse_excel
tasks = parse_excel('ci_clickup.xlsx')
neo = [t for t in tasks if t['empresa'] == 'NEOMARKET SA']
print('MATRIZ (debe ser 0):', len([t for t in neo if t['sucursal'] == 'MATRIZ']))
print('BOX MATRIZ:', len([t for t in neo if t['sucursal'] == 'BOX MATRIZ']))
print('LJ MATRIZ:', len([t for t in neo if t['sucursal'] == 'LJ MATRIZ']))
"
```
Expected: `MATRIZ (debe ser 0): 0`, `BOX MATRIZ: 6`, `LJ MATRIZ: 2` — si `MATRIZ` no da 0, DETENERSE (el Excel no está en el estado esperado, no continuar con el rename).

- [ ] **Step 2: Escribir el script de migración**

Guardar en el directorio scratchpad de la sesión (no en el repo) como `rename_matriz_neomarket.py`:

```python
import os
from dotenv import load_dotenv
from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()

client = ClickUpClient(os.environ["CLICKUP_API_KEY"])
team_id = os.environ["CLICKUP_TEAM_ID"]

space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
folder = next(f for f in client.get_folders(space_id) if f["name"] == "NEOMARKET SA")
lst = next(l for l in client.get_lists(folder["id"]) if l["name"] == "MATRIZ")

print(f"List encontrada: id={lst['id']} name={lst['name']}")
print("Renombrando a 'BOX MATRIZ'...")
client.update_list_name(lst["id"], "BOX MATRIZ")

renombrada = next(l for l in client.get_lists(folder["id"]) if l["id"] == lst["id"])
assert renombrada["name"] == "BOX MATRIZ", f"Rename no se aplico: {renombrada}"
print(f"OK — List {lst['id']} ahora se llama '{renombrada['name']}'.")
```

- [ ] **Step 3: Ejecutar el script contra ClickUp real**

Correrlo desde la raíz del repo (necesita `clickup_api.py` y `renovar_tareas.py` en el `PYTHONPATH`, y el `.env` con las credenciales):

Run (ajustar la ruta al script según donde se haya guardado):
```bash
python "C:\Users\Apolo\AppData\Local\Temp\claude\...\scratchpad\rename_matriz_neomarket.py"
```
Expected: imprime `List encontrada: id=<algún id> name=MATRIZ`, luego `OK — List <id> ahora se llama 'BOX MATRIZ'.` Si el script tira `StopIteration`, no existe ninguna List llamada `MATRIZ` bajo `NEOMARKET SA` — DETENERSE e investigar manualmente en ClickUp antes de seguir (puede ya haber sido renombrada, o el nombre real difiere del esperado).

- [ ] **Step 4: Verificar manualmente en la UI de ClickUp**

Abrir el Folder "NEOMARKET SA" en el Space "Control Interno" y confirmar: existe una List llamada "BOX MATRIZ" (ya no "MATRIZ"), y las tareas contenedoras/subtareas de los códigos 2, 65 y 91 siguen ahí con su checklist y comentarios intactos.

- [ ] **Step 5: Borrar el script temporal**

No se commitea — es una operación de una sola vez (ver "Decisiones de diseño" del spec). Borrar el archivo del scratchpad una vez verificado el Step 4.

---

### Task 3: Completar BOX MATRIZ con los códigos de tarea nuevos (161, 92, 59)

**Files:** ninguno (uso de `create_tasks.py` ya existente, sin modificar)

**Interfaces:**
- Consumes: Task 2 completado (la List ya se llama `BOX MATRIZ`).

- [ ] **Step 1: Dry-run**

Run:
```bash
python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --sucursal "BOX MATRIZ" --keep-old --desde 2026-08-03 --dry-run
```
Expected: la salida lista los 6 códigos de la sucursal (2, 65, 91, 161, 92, 59). Revisar que los períodos a crear correspondan solo a los 3 códigos nuevos (161, 92, 59) arrancando en su período vigente de hoy (2026-08-03) — los códigos 2, 65 y 91 pueden aparecer con 0 o pocos períodos nuevos si el cron diario ya los tiene al día (`create_tasks.py --dry-run` no distingue "ya existe" de "hay que crear", así que confirmar contra ClickUp real si el número no es el esperado).

- [ ] **Step 2: Ejecutar sin dry-run**

Run:
```bash
python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --sucursal "BOX MATRIZ" --keep-old --desde 2026-08-03
```
Expected: termina con `Empresas OK (1): NEOMARKET SA`, sin `[ERROR]`. Confirmar en la UI de ClickUp que las tareas contenedoras/subtareas de los códigos 161, 92 y 59 aparecen en la List `BOX MATRIZ` bajo su sector correspondiente (`ADMINISTRACION` para 161 y 92, ya existente por el código 2; `ADMINISTRACION` también para 59).

---

### Task 4: Crear la sucursal nueva LJ MATRIZ de punta a punta

**Files:** ninguno (uso de `create_tasks.py` ya existente, sin modificar)

**Interfaces:**
- Consumes: ninguna dependencia de tareas anteriores (List completamente nueva).

- [ ] **Step 1: Dry-run**

Run:
```bash
python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --sucursal "LJ MATRIZ" --keep-old --desde 2026-08-03 --dry-run
```
Expected: lista los 2 códigos (92, 59) bajo una única contenedora (`ADMINISTRACION`), con periodos a crear arrancando en 2026-08-03 — para el código 92 (Semanal) debería ser 1 periodo (la semana en curso), para el código 59 (Mensual) 1 periodo (agosto 2026).

- [ ] **Step 2: Ejecutar sin dry-run**

Run:
```bash
python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --sucursal "LJ MATRIZ" --keep-old --desde 2026-08-03
```
Expected: termina con `Empresas OK (1): NEOMARKET SA`, sin `[ERROR]`. Si algún responsable no tenía acceso previo a ninguna List de NEOMARKET SA, la salida puede incluir `[ACCIÓN MANUAL] Compartir la List 'LJ MATRIZ' con <correo> desde la UI de ClickUp` — anotar para resolver manualmente si aparece. Confirmar en la UI de ClickUp: List nueva `LJ MATRIZ` bajo el Folder `NEOMARKET SA`, con la contenedora `ADMINISTRACION` y las 2 subtareas.

---

### Task 5: Corregir asignaciones y guest access con `reasignar_auditor.py`

**Files:** ninguno (uso de `reasignar_auditor.py` ya existente, sin modificar)

**Interfaces:**
- Consumes: Task 3 y Task 4 completados.

- [ ] **Step 1: Dry-run acotado a NEOMARKET SA**

Run:
```bash
python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA" --dry-run
```
Expected: revisar la salida — cualquier sucursal donde el assignee actual en ClickUp no coincida con `CORREO RESPONSABLE` del Excel aparece listada (esperable al menos para `LJ MATRIZ`, cuyas subtareas recién creadas pueden haber quedado con `assignees: []` si el guest todavía no tenía esa List compartida).

- [ ] **Step 2: Ejecutar sin dry-run**

Run:
```bash
python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
```
Expected: termina sin `[ERROR]` no manejado. Si imprime `[ACCIÓN MANUAL]` para compartir/revocar alguna List, anotar la List y el correo exacto y resolverlo a mano en la UI de ClickUp antes de dar la migración por terminada.

- [ ] **Step 3: Verificación final en ClickUp**

Abrir `BOX MATRIZ` y `LJ MATRIZ` en la UI y confirmar que todas las subtareas (viejas y nuevas) tienen un asignado — ninguna debería quedar con `assignees: []`.

---

### Task 6: Documentar el cambio en `CLAUDE.md`

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Agregar una sección nueva**

Agregar después de la sección "### Incorporación de las 13 empresas nuevas (2026-07-31)" (o en un lugar equivalente cerca de esa, dentro de la sección "GitHub Actions" o como sub-sección propia si se prefiere separarla), con este contenido:

```markdown
### Rename de sucursal NEOMARKET SA: MATRIZ → BOX MATRIZ y alta de LJ MATRIZ (2026-08-03)

El Excel renombró la sucursal `MATRIZ` de NEOMARKET SA a `BOX MATRIZ` (mismos códigos 2, 65, 91 más 3 nuevos: 161, 92, 59) y agregó `LJ MATRIZ` como sucursal nueva (cod 92, 59), siguiendo el mismo patrón que las demás sucursales `LJ ...` ya existentes.

Ningún script tiene nombres de sucursal hardcodeados — todo se resuelve desde la columna `SUCURSAL` del Excel. El único problema real fue del lado de ClickUp: no existe ningún mecanismo para renombrar una List vía API v2 (`DELETE`/`PUT /list/{id}/field/{fid}` son los únicos "sin equivalente" documentados más arriba; renombrar la List en sí sí es soportado, solo no había ningún wrapper para hacerlo). Se agregó `ClickUpClient.update_list_name(list_id, name)` (`clickup_api.py`, análogo a `update_list_statuses`) y se usó una sola vez, vía script ad hoc no versionado, para renombrar la List `MATRIZ` existente a `BOX MATRIZ` preservando el mismo `list_id` y todo su historial de auditoría (checklists, evidencia, comentarios de las tareas 2, 65 y 91) — la alternativa de dejar que `create_tasks.py` creara una `BOX MATRIZ` vacía habría partido ese historial en dos Lists para siempre.

Los códigos de tarea nuevos (161, 92, 59 en BOX MATRIZ; 92, 59 en LJ MATRIZ) se crearon con `--desde 2026-08-03` (mismo día de la migración) para no arrastrar backfill histórico desde enero — mismo criterio que la carga inicial de las 13 empresas nuevas. `update_list_name` queda disponible en `clickup_api.py` como precedente reutilizable para cualquier futuro rename de sucursal.
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar rename MATRIZ->BOX MATRIZ y alta de LJ MATRIZ en NEOMARKET SA"
```

---

## Self-Review

**Spec coverage:**
- Rename de List preservando historial → Task 2. ✓
- Método `update_list_name` en `clickup_api.py` con test → Task 1. ✓
- Completar códigos nuevos en BOX MATRIZ sin backfill → Task 3. ✓
- Alta de LJ MATRIZ sin backfill → Task 4. ✓
- `reasignar_auditor.py` como paso final → Task 5. ✓
- Actualización de `CLAUDE.md` → Task 6. ✓
- Pregunta sobre `NO EJECUTADO` y `archivar_no_ejecutadas.py` → ya resuelta en el spec (no requiere ningún cambio de código, solo se documentó la explicación); no genera tarea propia porque no hay nada que implementar.

**Placeholder scan:** sin TBD/TODO, todos los comandos y código están completos y son ejecutables tal cual.

**Type/nombre consistency:** `update_list_name(list_id: str, name: str) -> None` se define igual en Task 1 y se usa igual en el script del Task 2. `CLICKUP_SPACE_NAME` importado de `renovar_tareas.py` (ya existe, confirmado en el spec). Nombres de sucursal (`"BOX MATRIZ"`, `"LJ MATRIZ"`) y de empresa (`"NEOMARKET SA"`) consistentes en todos los comandos de Task 3, 4 y 5.
