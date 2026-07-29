# -*- coding: utf-8 -*-
"""
Elimina todas las listas (y sus tareas/subtareas en cascada) del folder de
una o mas empresas, dentro del Space compartido `Control Interno`. El Folder
es literalmente el nombre de la empresa, así que no hace falta leer el Excel
para saber qué folder le pertenece — es una comparación directa de nombre.

Uso:
  python limpiar_tareas.py --empresa "APOLO IMPORT SA"
  python limpiar_tareas.py --empresa "APOLO IMPORT SA" --sucursal CDE
  python limpiar_tareas.py --empresa "DUCHEFF SA" "TRENTINO SA"
"""

import argparse
import os
import sys
from dotenv import load_dotenv
from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--empresa",  nargs="+", required=True)
    parser.add_argument("--sucursal", default=None)
    args = parser.parse_args()

    api_key  = os.environ["CLICKUP_API_KEY"]
    team_id  = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
    folders  = client._get(f"/space/{space_id}/folder")["folders"]

    empresas_ok = []
    empresas_error = []

    for empresa in args.empresa:
        try:
            target_folders = [f for f in folders if f["name"] == empresa]

            if not target_folders:
                print(f"No se encontraron folders con ese criterio ({empresa}).")
                empresas_ok.append(empresa)
                continue

            for folder in target_folders:
                print(f"\nFolder: {folder['name']}")
                lists = client._get(f"/folder/{folder['id']}/list").get("lists", [])
                for lst in lists:
                    if args.sucursal is not None and lst["name"] != args.sucursal:
                        continue
                    print(f"  Eliminando lista '{lst['name']}' ({lst['id']}) ...", end=" ")
                    client.delete_list(lst["id"])
                    print("OK")
            empresas_ok.append(empresa)
        except Exception as e:
            print(f"[ERROR] '{empresa}': {e}")
            empresas_error.append(empresa)

    print(f"\nEmpresas procesadas ({len(empresas_ok)}): {', '.join(empresas_ok) or '(ninguna)'}")
    if empresas_error:
        print(f"Empresas con error ({len(empresas_error)}): {', '.join(empresas_error)}")

    print("\nLimpieza completa. Corré renovar_tareas.py para recrear las tareas.")

    if empresas_error:
        sys.exit(1)


if __name__ == "__main__":
    main()
