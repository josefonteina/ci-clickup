# -*- coding: utf-8 -*-
"""
Reasigna el auditor responsable de las tareas abiertas de una o varias
sucursales, para cuando los auditores rotan de tienda.

No toca: tareas cerradas (historial), tareas contenedoras (nunca tienen
assignee), watchers, ni ci_clickup.xlsx — la fuente de verdad para futuras
renovaciones se sigue editando a mano.

Uso:
  python reasignar_auditor.py --swaps swaps.xlsx --dry-run
  python reasignar_auditor.py --swaps swaps.xlsx

El archivo de swaps es un Excel con columnas:
  EMPRESA, SUCURSAL, CORREO_ANTERIOR, CORREO_NUEVO
"""

import argparse
import os
import sys
import pandas as pd
from dotenv import load_dotenv

from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()

SWAP_COLUMNS = ["EMPRESA", "SUCURSAL", "CORREO_ANTERIOR", "CORREO_NUEVO"]


def expected_correos_by_sucursal(tasks: list, empresa: str = None, sucursal: str = None) -> dict:
    """Agrupa tasks (de parse_excel) por (empresa, sucursal) -> lista
    ordenada de correos unicos (union de CORREO RESPONSABLE de esas filas).
    Filtra por empresa/sucursal si se pasan."""
    if empresa:
        tasks = [t for t in tasks if t["empresa"] == empresa]
    if sucursal:
        tasks = [t for t in tasks if t["sucursal"] == sucursal]

    grouped = {}
    for t in tasks:
        if not t.get("sucursal"):
            continue
        key = (t["empresa"], t["sucursal"])
        grouped.setdefault(key, set()).update(t.get("correos", []))

    return {key: sorted(correos) for key, correos in sorted(grouped.items())}


def parse_swaps(path: str) -> list[dict]:
    df = pd.read_excel(path, header=0, engine="openpyxl")
    missing_cols = [c for c in SWAP_COLUMNS if c not in df.columns]
    if missing_cols:
        raise ValueError(f"Faltan columnas en el archivo de swaps: {missing_cols}")

    swaps = []
    for _, row in df.iterrows():
        anterior_raw = row.get("CORREO_ANTERIOR")
        correo_anterior = str(anterior_raw).strip() if pd.notna(anterior_raw) else ""
        swaps.append({
            "empresa": str(row["EMPRESA"]).strip(),
            "sucursal": str(row["SUCURSAL"]).strip(),
            "correo_anterior": correo_anterior,
            "correo_nuevo": str(row["CORREO_NUEVO"]).strip(),
        })
    return swaps


def find_folder_id(client, space_id: str, empresa: str) -> str:
    for folder in client.get_folders(space_id):
        if folder["name"] == empresa:
            return folder["id"]
    return None


def find_list_id(client, folder_id: str, sucursal: str) -> str:
    for lst in client.get_lists(folder_id):
        if lst["name"] == sucursal:
            return lst["id"]
    return None


def open_subtareas(client, list_id: str) -> list:
    """Subtareas abiertas de una lista: excluye la contenedora (parent=None)
    y las tareas cerradas."""
    tasks = client.get_all_tasks(list_id, include_subtasks=True)
    return [
        t for t in tasks
        if t["status"]["type"] != "closed" and t.get("parent") is not None
    ]


def sync_sucursal(client, empresa: str, sucursal: str, correos_esperados: list,
                   members: dict, space_id: str, dry_run: bool = False) -> dict:
    """Reconcilia una sucursal: reasigna sus subtareas abiertas al/los
    correo(s) esperado(s) del Excel cuando difieren de lo asignado hoy en
    ClickUp, y sincroniza el guest access de la List si hubo cambios."""
    print(f"\n{empresa} / {sucursal}: correo esperado = {correos_esperados or '(ninguno)'}")

    if not correos_esperados:
        print("  [--] Sin CORREO RESPONSABLE definido en el Excel")
        return {"reasignadas": 0, "errores": 0}

    missing = [e for e in correos_esperados if e not in members]
    if missing:
        print(f"  [ERROR] Correos no encontrados en el workspace: {missing}")
        return {"reasignadas": 0, "errores": 1}

    folder_id = find_folder_id(client, space_id, empresa)
    if folder_id is None:
        print(f"  [ERROR] No existe el folder '{empresa}'")
        return {"reasignadas": 0, "errores": 1}

    list_id = find_list_id(client, folder_id, sucursal)
    if list_id is None:
        print(f"  [ERROR] No existe la lista '{sucursal}' en el folder '{empresa}'")
        return {"reasignadas": 0, "errores": 1}

    desired_ids    = [members[e] for e in correos_esperados]
    desired_emails = set(correos_esperados)

    reasignadas = errores = 0
    ids_seen_before = set()

    for task in open_subtareas(client, list_id):
        assignees      = task.get("assignees", [])
        current_emails = {a["email"] for a in assignees}
        current_ids    = [a["id"] for a in assignees]
        ids_seen_before.update(current_ids)

        if current_emails == desired_emails:
            continue

        if dry_run:
            print(f"  [DRY-RUN] {task['name']}")
            reasignadas += 1
            continue

        try:
            client.update_task_assignees(task["id"], add=desired_ids, rem=current_ids)
            print(f"  [OK] {task['name']}")
            reasignadas += 1
        except Exception as e:
            print(f"  [ERROR] {task['name']}: {e}")
            errores += 1

    if reasignadas > 0 and not dry_run:
        for correo, new_id in zip(correos_esperados, desired_ids):
            if client.add_guest_to_list(list_id, new_id):
                print(f"  [OK] List '{sucursal}' compartida con {correo}")
            else:
                print(f"  [ACCIÓN MANUAL] Compartir la List '{sucursal}' con {correo} desde la UI de ClickUp")

        reverse_members = {v: k for k, v in members.items()}
        for old_id in sorted(ids_seen_before - set(desired_ids)):
            correo_old = reverse_members.get(old_id, str(old_id))
            if client.remove_guest_from_list(list_id, old_id):
                print(f"  [OK] Acceso de List revocado para {correo_old} en '{sucursal}'")
            else:
                print(f"  [ACCIÓN MANUAL] Revocar el acceso de {correo_old} a la List '{sucursal}' desde la UI de ClickUp")

    print(f"  Resumen: {reasignadas} reasignadas | {errores} errores.")
    return {"reasignadas": reasignadas, "errores": errores}


def tasks_to_reassign(client, list_id: str, old_id: int) -> list:
    """old_id=None: primera asignación — matchea subtareas abiertas SIN ningún
    asignado (nunca la contenedora, identificada por parent=None). old_id=int:
    rotación normal — matchea subtareas donde old_id ya es assignee."""
    tasks = client.get_all_tasks(list_id, include_subtasks=True)
    matches = []
    for task in tasks:
        if task["status"]["type"] == "closed":
            continue
        if task.get("parent") is None:
            continue
        assignee_ids = [a["id"] for a in task.get("assignees", [])]
        if old_id is None:
            if not assignee_ids:
                matches.append(task)
        elif old_id in assignee_ids:
            matches.append(task)
    return matches


def reassign_task(client, task: dict, old_id: int, new_id: int, dry_run: bool = False) -> bool:
    if dry_run:
        print(f"  [DRY-RUN] {task['name']}")
        return True
    try:
        rem = [old_id] if old_id is not None else []
        client.update_task_assignees(task["id"], add=[new_id], rem=rem)
        print(f"  [OK] {task['name']}")
        return True
    except Exception as e:
        print(f"  [ERROR] {task['name']}: {e}")
        return False


def sync_list_guest_access(client, list_id: str, sucursal: str,
                            correo_anterior: str, correo_nuevo: str,
                            old_id: int, new_id: int, dry_run: bool = False) -> None:
    """Comparte la List con el auditor nuevo y revoca el acceso del anterior.
    old_id=None (primera asignación, sin auditor previo): solo comparte, no
    intenta revocar nada. Si la API de guest-sharing no está disponible (plan
    no Enterprise), no aborta: imprime la instrucción manual equivalente."""
    if dry_run:
        if old_id is None:
            print(f"  [DRY-RUN] Compartir List '{sucursal}' con {correo_nuevo} (sin auditor anterior)")
        else:
            print(f"  [DRY-RUN] Compartir List '{sucursal}' con {correo_nuevo} y revocar acceso de {correo_anterior}")
        return

    if client.add_guest_to_list(list_id, new_id):
        print(f"  [OK] List '{sucursal}' compartida con {correo_nuevo}")
    else:
        print(f"  [ACCIÓN MANUAL] Compartir la List '{sucursal}' con {correo_nuevo} desde la UI de ClickUp")

    if old_id is None:
        return

    if client.remove_guest_from_list(list_id, old_id):
        print(f"  [OK] Acceso de List revocado para {correo_anterior} en '{sucursal}' (verificar que no quede acceso heredado de Folder)")
    else:
        print(f"  [ACCIÓN MANUAL] Revocar el acceso de {correo_anterior} a la List '{sucursal}' desde la UI de ClickUp")


def process_swap(swap: dict, client, space_id: str, members: dict, dry_run: bool = False) -> dict:
    empresa         = swap["empresa"]
    sucursal        = swap["sucursal"]
    correo_anterior = swap["correo_anterior"]
    correo_nuevo    = swap["correo_nuevo"]

    print(f"\n{empresa} / {sucursal}: {correo_anterior or '(sin asignar)'} -> {correo_nuevo}")

    folder_id = find_folder_id(client, space_id, empresa)
    if folder_id is None:
        print(f"  [ERROR] No existe el folder '{empresa}'")
        return {"reasignadas": 0, "errores": 1}

    list_id = find_list_id(client, folder_id, sucursal)
    if list_id is None:
        print(f"  [ERROR] No existe la lista '{sucursal}' en el folder '{empresa}'")
        return {"reasignadas": 0, "errores": 1}

    correos_a_validar = [e for e in (correo_anterior, correo_nuevo) if e]
    missing = [e for e in correos_a_validar if e not in members]
    if missing:
        print(f"  [ERROR] Correos no encontrados en el workspace: {missing}")
        return {"reasignadas": 0, "errores": 1}

    if correo_anterior and correo_anterior == correo_nuevo:
        print("  [--] Sin cambios (correo anterior == correo nuevo)")
        return {"reasignadas": 0, "errores": 0}

    old_id = members[correo_anterior] if correo_anterior else None
    new_id = members[correo_nuevo]

    sync_list_guest_access(client, list_id, sucursal, correo_anterior, correo_nuevo,
                            old_id, new_id, dry_run=dry_run)

    tasks = tasks_to_reassign(client, list_id, old_id)
    if not tasks:
        print("  [--] 0 tareas abiertas con ese auditor")
        return {"reasignadas": 0, "errores": 0}

    reasignadas = errores = 0
    for task in tasks:
        if reassign_task(client, task, old_id, new_id, dry_run=dry_run):
            reasignadas += 1
        else:
            errores += 1

    print(f"  Resumen: {reasignadas} reasignadas | {errores} errores.")
    return {"reasignadas": reasignadas, "errores": errores}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Reasignar auditor responsable por sucursal")
    parser.add_argument("--swaps", required=True,
                        help="Excel con columnas EMPRESA, SUCURSAL, CORREO_ANTERIOR, CORREO_NUEVO")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    members  = client.get_members(team_id)
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    swaps = parse_swaps(args.swaps)

    total_reasignadas = total_errores = 0
    for swap in swaps:
        result = process_swap(swap, client, space_id, members, dry_run=args.dry_run)
        total_reasignadas += result["reasignadas"]
        total_errores += result["errores"]

    print(f"\nTotal: {total_reasignadas} reasignadas | {total_errores} errores.")


if __name__ == "__main__":
    main()
