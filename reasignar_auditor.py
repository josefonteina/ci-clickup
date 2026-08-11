# -*- coding: utf-8 -*-
"""
Reasigna el auditor responsable de las tareas abiertas de una o varias
sucursales, comparando directamente contra ci_clickup.xlsx: si el auditor
asignado hoy en ClickUp no coincide con el CORREO RESPONSABLE del Excel para
esa sucursal, lo reasigna.

No toca: tareas cerradas (EJECUTADO) ni archivadas (NO EJECUTADO) -- ambas
son historial y no van a ejecutarse en ese periodo --, tareas contenedoras
(nunca tienen assignee), watchers, ni ci_clickup.xlsx — es de solo lectura
sobre el Excel.

Uso:
  python reasignar_auditor.py --excel ci_clickup.xlsx --dry-run
  python reasignar_auditor.py --excel ci_clickup.xlsx
  python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
  python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA" --sucursal "BOX ABASTO"
"""

import argparse
import os
import sys
from dotenv import load_dotenv

from excel_parser import parse_excel
from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()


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
    """Subtareas abiertas de una lista: excluye la contenedora (parent=None),
    las tareas cerradas (EJECUTADO, type "closed") y las archivadas por
    archivar_no_ejecutadas.py (NO EJECUTADO, type "done" -- no es "closed"
    porque ClickUp solo permite un status closed por lista, ver clickup_api.py,
    pero tampoco debe reasignarse: ya no se va a ejecutar en ese periodo)."""
    tasks = client.get_all_tasks(list_id, include_subtasks=True)
    return [
        t for t in tasks
        if t["status"]["type"] not in ("closed", "done") and t.get("parent") is not None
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

    desired_ids = [members[e] for e in correos_esperados]

    reasignadas = errores = 0
    ids_seen_before = set()

    for task in open_subtareas(client, list_id):
        assignees   = task.get("assignees", [])
        current_ids = [a["id"] for a in assignees]
        ids_seen_before.update(current_ids)

        if set(current_ids) == set(desired_ids):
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


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(
        description="Reasignar auditor responsable por sucursal, sincronizado con ci_clickup.xlsx"
    )
    parser.add_argument("--excel",    required=True)
    parser.add_argument("--empresa",  default=None)
    parser.add_argument("--sucursal", default=None)
    parser.add_argument("--dry-run",  action="store_true")
    args = parser.parse_args()

    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    members  = client.get_members(team_id)
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    tasks   = parse_excel(args.excel)
    grouped = expected_correos_by_sucursal(tasks, empresa=args.empresa, sucursal=args.sucursal)

    total_reasignadas = total_errores = 0
    for (empresa, sucursal), correos in grouped.items():
        result = sync_sucursal(client, empresa, sucursal, correos, members, space_id, dry_run=args.dry_run)
        total_reasignadas += result["reasignadas"]
        total_errores += result["errores"]

    print(f"\nTotal: {total_reasignadas} reasignadas | {total_errores} errores.")


if __name__ == "__main__":
    main()
