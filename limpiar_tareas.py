# -*- coding: utf-8 -*-
"""
Elimina todas las listas (y sus tareas en cascada) de los folders de una
empresa, en el Space de ClickUp de esa empresa (resuelto por nombre).
Matchea folders nombrados `PANEL {SUCURSAL}` (empresas con SECTOR en el
Excel) o `PANEL {EMPRESA} - {SUCURSAL}` (sin SECTOR, ej. APOLO IMPORT SA).

Uso:
  python limpiar_tareas.py --empresa "APOLO IMPORT SA"
  python limpiar_tareas.py --empresa "APOLO IMPORT SA" --sucursal CDE
"""

import argparse
import os
from dotenv import load_dotenv
from clickup_api import ClickUpClient

load_dotenv()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--empresa",  required=True)
    parser.add_argument("--sucursal", default=None)
    args = parser.parse_args()

    api_key  = os.environ["CLICKUP_API_KEY"]
    team_id  = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    space_id = client.get_space_by_name(team_id, args.empresa)
    folders  = client._get(f"/space/{space_id}/folder")["folders"]

    def _matches_sucursal(folder_name: str, sucursal: str) -> bool:
        return folder_name == f"PANEL {sucursal}" or folder_name.endswith(f"- {sucursal}")

    target_folders = [
        f for f in folders
        if args.sucursal is None or _matches_sucursal(f["name"], args.sucursal)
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
