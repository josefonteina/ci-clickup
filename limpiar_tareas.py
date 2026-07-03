# -*- coding: utf-8 -*-
"""
Elimina todas las listas (y sus tareas en cascada) de los folders de una
empresa, dentro del Space compartido `CI CONTROL INTERNO`.
Matchea folders nombrados `PANEL {SUCURSAL}` (empresas con SECTOR en el
Excel) o `PANEL {EMPRESA} - {SUCURSAL}` (sin SECTOR, ej. APOLO IMPORT SA),
filtrados primero por los folders que le pertenecen a `--empresa` (el Space
es compartido por varias empresas, así que este filtro es obligatorio antes
de aplicar `--sucursal` para no borrar folders de otra empresa).

Uso:
  python limpiar_tareas.py --empresa "APOLO IMPORT SA" --excel ci_clickup.xlsx
  python limpiar_tareas.py --empresa "APOLO IMPORT SA" --excel ci_clickup.xlsx --sucursal CDE
"""

import argparse
import os
from dotenv import load_dotenv
from clickup_api import ClickUpClient
from excel_parser import parse_excel
from renovar_tareas import folder_name_for, CLICKUP_SPACE_NAME

load_dotenv()


def folders_for_empresa(excel_path: str, empresa: str) -> set:
    """Nombres de folder que pertenecen a esta empresa, segun el Excel."""
    tasks = parse_excel(excel_path)
    empresa_tasks = [t for t in tasks if t["empresa"] == empresa]
    sucursales = sorted(set(t["sucursal"] for t in empresa_tasks if t.get("sucursal")))
    names = set()
    for sucursal in sucursales:
        suc_tasks = [t for t in empresa_tasks if t["sucursal"] == sucursal]
        names.add(folder_name_for(empresa, sucursal, suc_tasks))
    return names


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--empresa",  required=True)
    parser.add_argument("--excel",    required=True)
    parser.add_argument("--sucursal", default=None)
    args = parser.parse_args()

    api_key  = os.environ["CLICKUP_API_KEY"]
    team_id  = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
    folders  = client._get(f"/space/{space_id}/folder")["folders"]

    empresa_folder_names = folders_for_empresa(args.excel, args.empresa)

    def _matches_sucursal(folder_name: str, sucursal: str) -> bool:
        return folder_name == f"PANEL {sucursal}" or folder_name.endswith(f"- {sucursal}")

    target_folders = [
        f for f in folders
        if f["name"] in empresa_folder_names
        and (args.sucursal is None or _matches_sucursal(f["name"], args.sucursal))
    ]

    if not target_folders:
        print("No se encontraron folders con ese criterio.")
        return

    for folder in target_folders:
        print(f"\nFolder: {folder['name']}")
        lists = client._get(f"/folder/{folder['id']}/list").get("lists", [])
        for lst in lists:
            print(f"  Eliminando lista '{lst['name']}' ({lst['id']}) ...", end=" ")
            client.delete_list(lst["id"])
            print("OK")

    print("\nLimpieza completa. Corré renovar_tareas.py para recrear las tareas.")


if __name__ == "__main__":
    main()
