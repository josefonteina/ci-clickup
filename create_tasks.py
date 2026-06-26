# -*- coding: utf-8 -*-
"""
Setup inicial de Control Interno para una empresa en ClickUp.

Crea el folder, las listas por sucursal (PANEL YYYY - SUCURSAL),
los campos personalizados y todas las tareas de cada periodo
(dia/mes/semestre) desde 01/01/año hasta hoy.

Opcionalmente elimina listas anteriores antes de crear las nuevas.

Uso:
  # Vista previa sin tocar ClickUp
  python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx --dry-run

  # Ejecucion real (elimina CONTROLES 2026 y crea PANEL 2026 - SUCURSAL)
  python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx

  # Solo una sucursal
  python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx --sucursal CDE
"""

import argparse
import os
import sys
from datetime import datetime, timezone
from dotenv import load_dotenv

from excel_parser import parse_excel
from clickup_api import ClickUpClient
from renovar_tareas import (
    CUSTOM_FIELDS_DEF,
    generate_periods,
    period_label,
    run as renovar_run,
)

load_dotenv()


def _get_sucursales(empresa: str, excel_path: str) -> list[str]:
    tasks = parse_excel(excel_path)
    return sorted(set(
        t["sucursal"] for t in tasks
        if t["empresa"] == empresa and t.get("sucursal")
    ))


def dry_run(empresa: str, año: int, excel_path: str,
            sucursal: str = None, desde: datetime = None):
    tasks = parse_excel(excel_path)
    empresa_tasks = [t for t in tasks if t["empresa"] == empresa]
    if not empresa_tasks:
        print(f"No hay tareas para '{empresa}' en el Excel.")
        return

    sucursales = _get_sucursales(empresa, excel_path)
    target = [sucursal] if sucursal else sucursales

    now = datetime.now(timezone.utc)
    total_periodos = 0

    for s in target:
        s_tasks = [t for t in empresa_tasks if t["sucursal"] == s]
        list_label = f"PANEL {año} - {s}"
        print(f"\n[DRY RUN] {list_label} | Definiciones: {len(s_tasks)}\n")

        for t in s_tasks:
            base_name = f"Tarea {t['cod']}: {t['nombre']}"
            periods   = generate_periods(t["frecuencia"], año, now, desde=desde)
            labels    = [period_label(t["frecuencia"], ps) for ps, _ in periods]

            total_periodos += len(periods)
            print(f"  * {base_name}")
            print(f"    Frecuencia : {t['frecuencia']} | Periodos a crear: {len(periods)}")
            preview = labels[:6]
            suffix  = f" ... (+{len(labels)-6} mas)" if len(labels) > 6 else ""
            print(f"    Periodos   : {', '.join(preview)}{suffix}")
            print(f"    Responsables: {', '.join(t['correos'])}")
            print()

    print(f"  Total tareas a crear: {total_periodos}")
    print("  (Ejecutar sin --dry-run para crear en ClickUp)")


def run(empresa: str, año: int, excel_path: str,
        sucursal: str = None, desde: datetime = None,
        delete_old: bool = True):
    api_key     = os.environ["CLICKUP_API_KEY"]
    space_id    = os.environ["CLICKUP_SPACE_ID"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
    admin_email = os.environ["CLICKUP_ADMIN_EMAIL"]

    client   = ClickUpClient(api_key)
    members  = client.get_members(team_id)
    admin_id = members.get(admin_email)
    if not admin_id:
        raise ValueError(f"Admin '{admin_email}' no encontrado en el workspace.")

    print(f"Obteniendo/creando folder '{empresa}'...")
    folder_id = client.get_or_create_folder(space_id, empresa)

    # Eliminar lista anterior CONTROLES si existe
    if delete_old:
        old_name = f"CONTROLES {año}"
        existing = client._get(f"/folder/{folder_id}/list").get("lists", [])
        for lst in existing:
            if lst["name"] == old_name:
                print(f"[DEL] Eliminando lista antigua '{old_name}' (ID: {lst['id']})...")
                client.delete_list(lst["id"])
                print(f"[DEL] Lista eliminada.")

    sucursales = _get_sucursales(empresa, excel_path)
    target     = [sucursal] if sucursal else sucursales

    for s in target:
        list_name = f"PANEL {año} - {s}"
        print(f"\nCreando lista '{list_name}'...")
        list_id = client.create_list(folder_id, list_name)

        print("  Creando campos personalizados...")
        field_ids = {}
        for fname, ftype in CUSTOM_FIELDS_DEF:
            field_ids[fname] = client.create_custom_field(list_id, fname, ftype)

        print("  Creando tareas por periodo...")
        renovar_run(
            empresa=empresa,
            año=año,
            excel_path=excel_path,
            sucursal=s,
            desde=desde,
            client=client,
            members=members,
            admin_id=admin_id,
            list_id=list_id,
            field_ids=field_ids,
        )


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Setup inicial de Control Interno en ClickUp")
    parser.add_argument("--empresa",    required=True)
    parser.add_argument("--año",        type=int, required=True)
    parser.add_argument("--excel",      required=True)
    parser.add_argument("--sucursal",   default=None,
                        help="Procesar solo esta sucursal (default: todas)")
    parser.add_argument("--dry-run",    action="store_true")
    parser.add_argument("--desde",      default=None,
                        help="Fecha de inicio YYYY-MM-DD (default: 01/01/año)")
    parser.add_argument("--keep-old",   action="store_true",
                        help="No eliminar listas antiguas CONTROLES YYYY")
    args = parser.parse_args()

    desde = (datetime.strptime(args.desde, "%Y-%m-%d").replace(tzinfo=timezone.utc)
             if args.desde else None)

    if args.dry_run:
        dry_run(args.empresa, args.año, args.excel,
                sucursal=args.sucursal, desde=desde)
    else:
        run(args.empresa, args.año, args.excel,
            sucursal=args.sucursal, desde=desde,
            delete_old=not args.keep_old)


if __name__ == "__main__":
    main()
