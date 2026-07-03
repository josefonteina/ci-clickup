# -*- coding: utf-8 -*-
"""
Elimina todas las listas (y sus tareas/subtareas en cascada) del folder de
una empresa, dentro del Space compartido `CI CONTROL INTERNO`. El Folder es
literalmente el nombre de la empresa, así que no hace falta leer el Excel
para saber qué folder le pertenece — es una comparación directa de nombre.

Uso:
  python limpiar_tareas.py --empresa "APOLO IMPORT SA"
  python limpiar_tareas.py --empresa "APOLO IMPORT SA" --sucursal CDE
"""

import argparse
import os
from dotenv import load_dotenv
from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--empresa",  required=True)
    parser.add_argument("--sucursal", default=None)
    args = parser.parse_args()

    api_key  = os.environ["CLICKUP_API_KEY"]
    team_id  = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
    folders  = client._get(f"/space/{space_id}/folder")["folders"]

    target_folders = [f for f in folders if f["name"] == args.empresa]

    if not target_folders:
        print("No se encontraron folders con ese criterio.")
        return

    for folder in target_folders:
        print(f"\nFolder: {folder['name']}")
        lists = client._get(f"/folder/{folder['id']}/list").get("lists", [])
        for lst in lists:
            if args.sucursal is not None and lst["name"] != args.sucursal:
                continue
            print(f"  Eliminando lista '{lst['name']}' ({lst['id']}) ...", end=" ")
            client.delete_list(lst["id"])
            print("OK")

    print("\nLimpieza completa. Corré renovar_tareas.py para recrear las tareas.")


if __name__ == "__main__":
    main()
