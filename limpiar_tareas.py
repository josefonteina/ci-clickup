# -*- coding: utf-8 -*-
"""
Elimina las listas (y sus tareas/subtareas en cascada) que el Excel le atribuye
a una o mas empresas, dentro del Space compartido `Control Interno`.

Borra SOLO las listas de la empresa pedida, nunca todo lo que cuelga del Folder:
bajo un Folder agrupado (PATRIMONIALES) conviven las listas de varias empresas, y
borrar el folder entero se llevaria puestas a las hermanas en cascada, sin vuelta
atras. Por eso hace falta leer el Excel: es lo unico que dice que lista es de quien.
Tampoco borra Folders — un folder vacio se borra a mano con delete_folder.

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
from excel_parser import parse_excel
from renovar_tareas import (
    CLICKUP_SPACE_NAME, mapa_ubicaciones, folder_name_for, list_name_for,
    verificar_sin_subfolders,
)

load_dotenv()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--empresa",  nargs="+", required=True)
    parser.add_argument("--sucursal", default=None)
    parser.add_argument("--excel",    default="ci_clickup.xlsx")
    args = parser.parse_args()

    all_tasks = parse_excel(args.excel)
    mapa      = mapa_ubicaciones(all_tasks)

    api_key  = os.environ["CLICKUP_API_KEY"]
    team_id  = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
    folders  = client._get(f"/space/{space_id}/folder")["folders"]
    verificar_sin_subfolders(folders, mapa)

    empresas_ok = []
    empresas_error = []

    for empresa in args.empresa:
        try:
            folder_name    = folder_name_for(mapa, empresa)
            target_folders = [f for f in folders if f["name"] == folder_name]

            if not target_folders:
                print(f"No se encontraron folders con ese criterio ({empresa} -> {folder_name}).")
                empresas_ok.append(empresa)
                continue

            # Las listas que el Excel le atribuye a ESTA empresa. Bajo un folder
            # agrupado el folder tiene listas de otras empresas: sin este filtro
            # se borrarian tambien, en cascada y sin vuelta atras.
            sucursales = sorted({t["sucursal"] for t in all_tasks
                                 if t["empresa"] == empresa and t.get("sucursal")})
            listas_propias = {list_name_for(mapa, empresa, s) for s in sucursales}
            if args.sucursal is not None:
                listas_propias &= {list_name_for(mapa, empresa, args.sucursal)}

            for folder in target_folders:
                print(f"\nFolder: {folder['name']}")
                lists = client._get(f"/folder/{folder['id']}/list").get("lists", [])
                for lst in lists:
                    if lst["name"] not in listas_propias:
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
