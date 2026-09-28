# -*- coding: utf-8 -*-
"""
Setup inicial de Control Interno para una empresa en ClickUp.

Crea el folder (nombre de la empresa), una lista por sucursal, una tarea
contenedora por sector (o por definicion de tarea si no hay sector) dentro
de cada lista, los campos personalizados y las subtareas de cada periodo
(dia/mes/semestre) desde 01/01/año hasta hoy.

Uso:
  # Vista previa sin tocar ClickUp
  python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --dry-run

  # Ejecucion real (crea/reutiliza el folder de la empresa y sus listas)
  python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx

  # Solo una sucursal
  python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --sucursal CDE

  # Varias empresas en una sola corrida
  python create_tasks.py --empresa "APOLO IMPORT SA" "DUCHEFF SA" --anio 2026 --excel ci_clickup.xlsx --dry-run

  # Todas las empresas del Excel menos las excluidas
  python create_tasks.py --todas --excluir "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --dry-run
"""

import argparse
import os
import sys
from datetime import datetime, timezone
from dotenv import load_dotenv

from excel_parser import parse_excel
from clickup_api import ClickUpClient
from renovar_tareas import (
    CLICKUP_SPACE_NAME,
    CUSTOM_FIELDS_DEF,
    _group_by_list,
    mapa_ubicaciones,
    verificar_sin_subfolders,
    folder_name_for,
    list_name_for,
    container_name_for,
    get_or_create_container,
    RESULTADO_FIELD_NAME,
    RESULTADO_OPTIONS,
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


def _responsables_for_sucursal(suc_tasks: list) -> list:
    correos = set()
    for t in suc_tasks:
        correos.update(t.get("correos", []))
    return sorted(correos)


def _share_list_with_responsables(client, list_id: str, sucursal: str,
                                   correos: list, members: dict) -> None:
    for correo in correos:
        guest_id = members.get(correo)
        if guest_id is None:
            print(f"  [WARN] Responsable '{correo}' no encontrado en el workspace — no se pudo compartir la List.")
            continue
        if client.add_guest_to_list(list_id, guest_id):
            print(f"  [OK] List '{sucursal}' compartida con {correo}")
        else:
            print(f"  [ACCIÓN MANUAL] Compartir la List '{sucursal}' con {correo} desde la UI de ClickUp")


def dry_run(empresa: str, año: int, excel_path: str,
            sucursal: str = None, desde: datetime = None):
    tasks = parse_excel(excel_path)
    mapa = mapa_ubicaciones(tasks)
    empresa_tasks = [t for t in tasks if t["empresa"] == empresa]
    if not empresa_tasks:
        print(f"No hay tareas para '{empresa}' en el Excel.")
        return

    sucursales = _get_sucursales(empresa, excel_path)
    target = [s for s in sucursales if s == sucursal] if sucursal else sucursales

    now = datetime.now(timezone.utc)
    total_periodos = 0

    folder_name = folder_name_for(mapa, empresa)
    print(f"\n[DRY RUN] Folder: {folder_name}\n")

    for s in target:
        s_tasks = [t for t in empresa_tasks if t["sucursal"] == s]
        groups  = _group_by_list(s_tasks)
        print(f"  Lista: {list_name_for(mapa, empresa, s)} | {len(groups)} tareas contenedoras a crear\n")

        for group in groups:
            container_label = container_name_for(group)
            print(f"    Contenedora: {container_label}")
            for t in group:
                base_name = f"Tarea {t['cod']}: {t['nombre']}"
                if t["frecuencia"] == "S/necesidad":
                    print(f"      {base_name}")
                    print(f"      Frecuencia : S/necesidad — no genera periodos fijos.")
                    print(f"      (se crea una instancia la primera vez; una nueva cada vez que la anterior se cierra)")
                    print(f"      Criterios  : {len(t['criterios'])} ({', '.join(t['criterios'][:3])}{'...' if len(t['criterios']) > 3 else ''})")
                    print(f"      Responsables: {', '.join(t['correos'])}")
                    print()
                    continue
                periods   = generate_periods(t["frecuencia"], año, now, desde=desde)
                labels    = [period_label(t["frecuencia"], ps) for ps, _ in periods]

                total_periodos += len(periods)
                print(f"      {base_name}")
                print(f"      Frecuencia : {t['frecuencia']} | Periodos a crear: {len(periods)}")
                preview = labels[:6]
                suffix  = f" ... (+{len(labels)-6} mas)" if len(labels) > 6 else ""
                print(f"      Periodos   : {', '.join(preview)}{suffix}")
                print(f"      Criterios  : {len(t['criterios'])} ({', '.join(t['criterios'][:3])}{'...' if len(t['criterios']) > 3 else ''})")
                print(f"      Responsables: {', '.join(t['correos'])}")
                print()

    print(f"  Total tareas a crear: {total_periodos}")
    print("  (Ejecutar sin --dry-run para crear en ClickUp)")
    return total_periodos


def run(empresa: str, año: int, excel_path: str,
        sucursal: str = None, desde: datetime = None,
        delete_old: bool = True):
    api_key     = os.environ["CLICKUP_API_KEY"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
    admin_email    = os.environ["CLICKUP_ADMIN_EMAIL"]
    watcher_emails = [e.strip() for e in os.environ.get("CLICKUP_WATCHER_EMAILS", admin_email).split(",") if e.strip()]

    client   = ClickUpClient(api_key)
    members  = client.get_members(team_id)
    admin_id = members.get(admin_email)
    if not admin_id:
        raise ValueError(f"Admin '{admin_email}' no encontrado en el workspace.")

    watcher_ids = []
    for email in watcher_emails:
        uid = members.get(email)
        if uid:
            watcher_ids.append(uid)
        else:
            print(f"[WARN] Watcher '{email}' no encontrado en el workspace — omitido.")
    if not watcher_ids:
        watcher_ids = [admin_id]

    all_tasks     = parse_excel(excel_path)
    mapa          = mapa_ubicaciones(all_tasks)
    empresa_tasks = [t for t in all_tasks if t["empresa"] == empresa]

    sucursales = _get_sucursales(empresa, excel_path)
    target     = [s for s in sucursales if s == sucursal] if sucursal else sucursales

    space_id    = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
    folder_name = folder_name_for(mapa, empresa)
    print(f"\nObteniendo/creando folder '{folder_name}'...")
    verificar_sin_subfolders(client.get_folders(space_id), mapa)
    folder_id = client.get_or_create_folder(space_id, folder_name)

    for s in target:
        suc_tasks = [t for t in empresa_tasks if t["sucursal"] == s]
        nombre_lista = list_name_for(mapa, empresa, s)
        print(f"\n  Obteniendo/creando lista '{nombre_lista}'...")
        list_id = client.create_list(folder_id, nombre_lista)
        _share_list_with_responsables(client, list_id, nombre_lista,
                                       _responsables_for_sucursal(suc_tasks), members)

        print("  Creando campos personalizados...")
        field_ids = {}
        for fname, ftype in CUSTOM_FIELDS_DEF:
            field_ids[fname] = client.create_custom_field(list_id, fname, ftype)

        print(f"  Creando campo '{RESULTADO_FIELD_NAME}'...")
        resultado_id = client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)

        print("  Creando/actualizando vista 'Vista CI'...")
        client.create_list_view(list_id, custom_field_ids=[resultado_id])

        # Se pide UNA sola vez por lista y se reutiliza para todos los grupos/tareas de
        # esa lista — evita disparar el rate limit de la API de ClickUp (ver docstring
        # de renovar_tareas.run()).
        all_list_tasks = client.get_all_tasks(list_id, include_subtasks=True)
        top_level_tasks = [task for task in all_list_tasks if task.get("parent") is None]

        for group in _group_by_list(suc_tasks):
            container_name = container_name_for(group)
            print(f"\n    Obteniendo/creando tarea contenedora '{container_name}'...")
            container_id = get_or_create_container(client, list_id, container_name,
                                                    existing_tasks=top_level_tasks)

            for tarea_def in group:
                print("    Creando subtareas por periodo...")
                renovar_run(
                    tarea_def=tarea_def,
                    año=año,
                    desde=desde,
                    client=client,
                    members=members,
                    admin_id=admin_id,
                    list_id=list_id,
                    container_id=container_id,
                    field_ids=field_ids,
                    watcher_ids=watcher_ids,
                    assign=True,
                    all_list_tasks=all_list_tasks,
                )


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Setup inicial de Control Interno en ClickUp")
    empresa_group = parser.add_mutually_exclusive_group(required=True)
    empresa_group.add_argument("--empresa", nargs="+", default=None,
                        help="Una o mas empresas (nombre exacto del Excel)")
    empresa_group.add_argument("--todas", action="store_true",
                        help="Procesar todas las empresas del Excel (usar con --excluir para omitir alguna)")
    parser.add_argument("--excluir",    nargs="+", default=[],
                        help="Empresas a omitir cuando se usa --todas")
    parser.add_argument("--anio",       type=int, required=True, dest="año")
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

    if args.excluir and not args.todas:
        print("[WARN] --excluir no tiene efecto sin --todas — se ignora.")

    all_tasks = parse_excel(args.excel)
    empresas_en_excel = {t["empresa"] for t in all_tasks if t.get("empresa")}

    if args.todas:
        excluidas = set(args.excluir)
        for nombre in args.excluir:
            if nombre not in empresas_en_excel:
                print(f"[WARN] --excluir '{nombre}' no coincide con ninguna empresa del Excel — ignorado.")
        empresas = sorted(empresas_en_excel - excluidas)
    else:
        empresas = args.empresa

    empresas_ok = []
    empresas_error = []
    total_periodos = 0

    for empresa in empresas:
        print(f"\n{'=' * 60}\nEmpresa: {empresa}\n{'=' * 60}")
        if empresa not in empresas_en_excel:
            print(f"[ERROR] '{empresa}': no existe ninguna tarea para esa empresa en el Excel.")
            empresas_error.append(empresa)
            continue
        try:
            if args.dry_run:
                total_periodos += dry_run(empresa, args.año, args.excel,
                                           sucursal=args.sucursal, desde=desde) or 0
            else:
                run(empresa, args.año, args.excel,
                    sucursal=args.sucursal, desde=desde,
                    delete_old=not args.keep_old)
            empresas_ok.append(empresa)
        except Exception as e:
            print(f"[ERROR] '{empresa}': {e}")
            empresas_error.append(empresa)

    print(f"\n{'=' * 60}\nResumen\n{'=' * 60}")
    print(f"Empresas OK ({len(empresas_ok)}): {', '.join(empresas_ok) or '(ninguna)'}")
    if empresas_error:
        print(f"Empresas con error ({len(empresas_error)}): {', '.join(empresas_error)}")
    if args.dry_run:
        print(f"Total de periodos a crear (todas las empresas): {total_periodos}")

    if empresas_error:
        sys.exit(1)


if __name__ == "__main__":
    main()
