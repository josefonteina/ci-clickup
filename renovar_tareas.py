"""
Renovar tareas de Control Interno en ClickUp.

Corre diariamente via Task Scheduler. Para cada tarea definida en el Excel:
- Si ya existe una tarea ABIERTA con ese nombre → no hace nada (la tarea está en curso).
- Si NO existe tarea abierta → la crea para el período actual (fue completada o falta).

Así, cuando alguien completa una tarea, al día siguiente aparece automáticamente la nueva.
No requiere configuración manual en ClickUp. Funciona para cualquier cantidad de tareas.
"""

import argparse
import calendar
import os
from datetime import datetime, timezone
from dotenv import load_dotenv

from excel_parser import parse_excel
from doc_builder import build_doc_content
from clickup_api import ClickUpClient

load_dotenv()

CUSTOM_FIELDS_DEF = [
    ("TIPO DE TAREA",   "short_text"),
    ("ÁREA DE CONTROL", "short_text"),
    ("COD. TAREA",      "number"),
    ("FRECUENCIA",      "short_text"),
    ("EVIDENCIA",       "number"),
    ("COMENTARIOS",     "text"),
]

def current_period(frecuencia: str):
    """Retorna (start_ms, due_ms) para el período actual según frecuencia."""
    now = datetime.now(timezone.utc)

    if frecuencia == "Diario":
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        end   = now.replace(hour=23, minute=59, second=59, microsecond=0)

    elif frecuencia == "Semestral":
        if now.month <= 6:
            start = datetime(now.year, 1, 1, tzinfo=timezone.utc)
            end   = datetime(now.year, 6, 30, 23, 59, 59, tzinfo=timezone.utc)
        else:
            start = datetime(now.year, 7, 1, tzinfo=timezone.utc)
            end   = datetime(now.year, 12, 31, 23, 59, 59, tzinfo=timezone.utc)

    else:  # Mensual y cualquier otro
        start    = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        last_day = calendar.monthrange(now.year, now.month)[1]
        end      = now.replace(day=last_day, hour=23, minute=59, second=59, microsecond=0)

    return int(start.timestamp() * 1000), int(end.timestamp() * 1000)

def build_custom_field_values(task: dict, field_ids: dict) -> list:
    return [
        {"id": field_ids["TIPO DE TAREA"],   "value": task["tipo"]},
        {"id": field_ids["ÁREA DE CONTROL"], "value": task["area"]},
        {"id": field_ids["COD. TAREA"],      "value": task["cod"]},
        {"id": field_ids["FRECUENCIA"],      "value": task["frecuencia"]},
    ]

def run(empresa: str, año: int, excel_path: str):
    api_key     = os.environ["CLICKUP_API_KEY"]
    space_id    = os.environ["CLICKUP_SPACE_ID"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
    admin_email = os.environ["CLICKUP_ADMIN_EMAIL"]

    client = ClickUpClient(api_key)

    members  = client.get_members(team_id)
    admin_id = members.get(admin_email)
    if not admin_id:
        raise ValueError(f"Admin '{admin_email}' no encontrado en el workspace.")

    folder_id = client.get_or_create_folder(space_id, empresa)
    list_id   = client.create_list(folder_id, f"CONTROLES {año}")

    field_ids = {}
    for field_name, field_type in CUSTOM_FIELDS_DEF:
        field_ids[field_name] = client.create_custom_field(list_id, field_name, field_type)

    # Nombres de tareas actualmente abiertas (PENDIENTE o EN PROCESO)
    open_tasks = client.get_open_tasks(list_id)
    open_names = {t["name"] for t in open_tasks}

    tasks = parse_excel(excel_path)
    empresa_tasks = [t for t in tasks if t["empresa"] == empresa]

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    print(f"\n[{now_str}] Empresa: {empresa} | Lista: CONTROLES {año} | Definiciones: {len(empresa_tasks)}\n")

    created = skipped = errors = 0
    for t in empresa_tasks:
        task_name = f"Tarea {t['cod']}: {t['nombre']}"

        if task_name in open_names:
            print(f"  [--] '{task_name}' ya está abierta, sin cambios.")
            skipped += 1
            continue

        # No hay tarea abierta → crear para el período actual
        start_ms, due_ms = current_period(t["frecuencia"])
        assignee_ids = [members[e] for e in t["correos"] if e in members]
        missing = [e for e in t["correos"] if e not in members]
        if missing:
            print(f"  [WARN] Correos no encontrados: {missing}")

        cf_values   = build_custom_field_values(t, field_ids)
        description = build_doc_content(t, empresa)

        try:
            task_id = client.create_task(
                list_id=list_id,
                name=task_name,
                assignee_ids=assignee_ids,
                start_ms=start_ms,
                due_ms=due_ms,
                private=True,
                custom_fields=cf_values,
                description=description,
            )
            client.add_watcher(task_id, admin_id)
            checklist_id = client.create_checklist(task_id, "CRITERIOS")
            for criterio in t["criterios"]:
                client.add_checklist_item(task_id, checklist_id, criterio)

            print(f"  [OK] '{task_name}' creada (ID: {task_id})")
            created += 1

        except Exception as e:
            print(f"  [ERROR] '{task_name}': {e}")
            errors += 1

    print(f"\nResumen: {created} creadas | {skipped} activas sin cambios | {errors} errores.\n")

def main():
    parser = argparse.ArgumentParser(description="Renovar tareas de Control Interno")
    parser.add_argument("--empresa", required=True)
    parser.add_argument("--año",    type=int, required=True)
    parser.add_argument("--excel",  required=True)
    args = parser.parse_args()
    run(args.empresa, args.año, args.excel)

if __name__ == "__main__":
    main()
