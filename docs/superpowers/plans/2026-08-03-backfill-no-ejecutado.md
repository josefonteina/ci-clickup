# Backfill de status NO EJECUTADO en todas las Lists existentes — Plan de Implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recorrer todas las Lists de todas las empresas en el Space "Control Interno" de ClickUp y aplicarles el status `NO EJECUTADO` donde falte, para que a partir de mañana todas las tareas (no solo las Lists creadas después del 2026-08-01) lo tengan disponible.

**Architecture:** Un único script ad hoc (no versionado) que reusa `ClickUpClient` ya existente: `get_space_by_name` → `get_folders` → `get_lists` → por cada List, GET de sus statuses actuales → si falta `no ejecutado`, `update_list_statuses`.

**Tech Stack:** Python 3.11, `clickup_api.py` ya existente (sin modificar), `.env` ya cargado.

## Global Constraints

- No se modifica ningún archivo del repo (`clickup_api.py` queda intacto) — ver spec, "Decisión de diseño".
- `--dry-run` obligatorio primero, antes de cualquier corrida real.
- Resiliente por List: una List que falle no aborta la corrida completa.
- Referencia: `docs/superpowers/specs/2026-08-03-backfill-no-ejecutado-design.md`.

---

### Task 1: Escribir y ejecutar el backfill contra ClickUp real

**Files:**
- Crear (temporal, en el scratchpad, no en el repo): `backfill_no_ejecutado.py`

**Interfaces:**
- Consumes: `ClickUpClient.get_space_by_name(team_id, name)`, `get_folders(space_id)`, `get_lists(folder_id)`, `update_list_statuses(list_id)` (todos ya existentes en `clickup_api.py`, sin cambios), `CLICKUP_SPACE_NAME` de `renovar_tareas.py`.

- [ ] **Step 1: Escribir el script**

Guardar en el directorio scratchpad de la sesión (no en el repo) como `backfill_no_ejecutado.py`:

```python
import argparse
import os
from dotenv import load_dotenv
from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()

def run(dry_run: bool) -> None:
    client = ClickUpClient(os.environ["CLICKUP_API_KEY"])
    team_id = os.environ["CLICKUP_TEAM_ID"]
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    total_lists = 0
    candidatas = 0
    corregidas = 0
    fallidas = []

    for folder in client.get_folders(space_id):
        empresa = folder["name"]
        try:
            lists = client.get_lists(folder["id"])
        except Exception as e:
            print(f"[ERROR] {empresa}: no se pudieron obtener las listas ({e})")
            fallidas.append(f"{empresa} (todas las listas)")
            continue

        for lst in lists:
            total_lists += 1
            sucursal = lst["name"]
            try:
                detalle = client._get(f"/list/{lst['id']}")
                statuses = {s["status"] for s in detalle.get("statuses", [])}
                if "no ejecutado" in statuses:
                    continue
                candidatas += 1
                if dry_run:
                    print(f"  [DRY-RUN] Le falta NO EJECUTADO: {empresa} / {sucursal} (list_id={lst['id']})")
                else:
                    client.update_list_statuses(lst["id"])
                    corregidas += 1
                    print(f"  [OK] Corregido: {empresa} / {sucursal} (list_id={lst['id']})")
            except Exception as e:
                print(f"  [ERROR] {empresa} / {sucursal}: {e}")
                fallidas.append(f"{empresa} / {sucursal}")

    print(f"\nTotal Lists escaneadas: {total_lists}")
    print(f"Candidatas (sin NO EJECUTADO): {candidatas}")
    if dry_run:
        print("(Ejecutar sin --dry-run para aplicar el fix real)")
    else:
        print(f"Corregidas: {corregidas}")
    if fallidas:
        print(f"[WARN] {len(fallidas)} fallaron: {', '.join(fallidas)}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", dest="dry_run")
    args = parser.parse_args()
    run(dry_run=args.dry_run)
```

- [ ] **Step 2: Correr en modo dry-run**

Run (ajustar la ruta al script según donde se haya guardado, ejecutar desde la raíz del repo para que `clickup_api.py`/`renovar_tareas.py` sean importables):
```bash
python "C:\Users\Apolo\AppData\Local\Temp\claude\...\scratchpad\backfill_no_ejecutado.py" --dry-run
```
Expected: termina con un resumen `Total Lists escaneadas: N`, `Candidatas (sin NO EJECUTADO): M` (M debería ser un número alto — la mayoría de las ~100-150 Lists del sistema, ya que casi todas existían antes del 2026-08-01), y una lista `[DRY-RUN]` línea por línea de empresa/sucursal. Revisar que `BOX MATRIZ` (NEOMARKET SA) aparezca en la lista de candidatas y que `LJ MATRIZ` NO aparezca (ya la tiene, por ser List nueva de hoy).

- [ ] **Step 3: Ejecutar sin dry-run**

Run:
```bash
python "C:\Users\Apolo\AppData\Local\Temp\claude\...\scratchpad\backfill_no_ejecutado.py"
```
Expected: mismo total de candidatas que el Step 2, ahora con `Corregidas: M` (M == candidatas, salvo que alguna haya fallado — revisar la sección `[WARN]` si aparece). Cualquier `[ERROR]` puntual no aborta la corrida completa; anotar qué List falló para reintentar manualmente si aparece alguna.

- [ ] **Step 4: Verificar contra ClickUp real**

Run:
```bash
python -c "
import os
from dotenv import load_dotenv
from clickup_api import ClickUpClient
load_dotenv()
client = ClickUpClient(os.environ['CLICKUP_API_KEY'])
data = client._get('/list/901715375317')  # BOX MATRIZ
print([s['status'] for s in data.get('statuses', [])])
"
```
Expected: la lista impresa incluye `'no ejecutado'` (antes del backfill no lo tenía — ver la conversación previa donde se confirmó que `BOX MATRIZ` carecía de este status y `LJ MATRIZ` sí lo tenía).

- [ ] **Step 5: Borrar el script temporal**

No se commitea — es una operación de una sola vez (ver spec, "Decisión de diseño"). Borrar el archivo del scratchpad una vez verificado el Step 4.

---

## Self-Review

**Spec coverage:** la lógica de recorrido (Space → Folders → Lists → check/fix status), `--dry-run`, resiliencia por List, y no-modificar-`clickup_api.py` están todos cubiertos en el único Task. ✓

**Placeholder scan:** sin TBD/TODO, el script está completo y es ejecutable tal cual (usa únicamente métodos ya existentes de `ClickUpClient`).

**Type/nombre consistency:** `run(dry_run: bool) -> None` es la única función del script, sin dependencias cruzadas entre tasks (task único). Nombres de métodos (`get_space_by_name`, `get_folders`, `get_lists`, `update_list_statuses`) verificados contra `clickup_api.py` tal como existen hoy.
