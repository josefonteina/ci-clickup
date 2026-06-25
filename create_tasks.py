import argparse
import os
from datetime import datetime, timezone
from dotenv import load_dotenv

from excel_parser import parse_excel
from doc_builder import build_doc_content
from clickup_api import ClickUpClient

load_dotenv()

FREQUENCY_TO_RECUR = {
    "Diario":    {"period": 1, "type": "day"},
    "Mensual":   {"period": 1, "type": "month"},
    "Semestral": {"period": 6, "type": "month"},
}

CUSTOM_FIELDS_DEF = [
    ("TIPO DE TAREA",   "short_text"),
    ("ÁREA DE CONTROL", "short_text"),
    ("COD. TAREA",      "number"),
    ("FRECUENCIA",      "short_text"),
    ("EVIDENCIA",       "number"),
    ("COMENTARIOS",     "text"),
]

def build_custom_field_values(task: dict, field_ids: dict) -> list:
    return [
        {"id": field_ids["TIPO DE TAREA"],   "value": task["tipo"]},
        {"id": field_ids["ÁREA DE CONTROL"], "value": task["area"]},
        {"id": field_ids["COD. TAREA"],      "value": task["cod"]},
        {"id": field_ids["FRECUENCIA"],      "value": task["frecuencia"]},
    ]

def run(empresa: str, año: int, excel_path: str, dry_run: bool = False):
    tasks = parse_excel(excel_path)
    empresa_tasks = [t for t in tasks if t["empresa"] == empresa]
    if not empresa_tasks:
        print(f"No hay tareas para la empresa '{empresa}' en el Excel.")
        return

    print(f"\n{'[DRY RUN] ' if dry_run else ''}Empresa: {empresa} | Año: {año} | Tareas: {len(empresa_tasks)}\n")

    if dry_run:
        for t in empresa_tasks:
            print(f"  * Tarea {t['cod']}: {t['nombre']}")
            print(f"    Area: {t['area']} | Tipo: {t['tipo']} | Frecuencia: {t['frecuencia']}")
            print(f"    Responsables: {', '.join(t['correos'])}")
            print(f"    Criterios: {' / '.join(t['criterios'])}")
            print()
        return

    api_key     = os.environ["CLICKUP_API_KEY"]
    space_id    = os.environ["CLICKUP_SPACE_ID"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
    admin_email = os.environ["CLICKUP_ADMIN_EMAIL"]

    start_ms = int(datetime(año, 1, 1, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)

    client = ClickUpClient(api_key)

    print("Obteniendo miembros del workspace...")
    members = client.get_members(team_id)
    admin_id = members.get(admin_email)
    if not admin_id:
        raise ValueError(f"Admin '{admin_email}' no encontrado en el workspace.")

    print(f"Creando folder '{empresa}'...")
    folder_id = client.get_or_create_folder(space_id, empresa)

    list_name = f"CONTROLES {año}"
    print(f"Creando lista '{list_name}'...")
    list_id = client.create_list(folder_id, list_name)

    print("Creando campos personalizados...")
    field_ids = {}
    for field_name, field_type in CUSTOM_FIELDS_DEF:
        fid = client.create_custom_field(list_id, field_name, field_type)
        field_ids[field_name] = fid
        print(f"  Campo creado: {field_name} ({field_type})")

    created = 0
    errors = []
    for t in empresa_tasks:
        task_name = f"Tarea {t['cod']}: {t['nombre']}"
        print(f"\nCreando '{task_name}'...")

        assignee_ids = [members[e] for e in t["correos"] if e in members]
        missing = [e for e in t["correos"] if e not in members]
        if missing:
            print(f"  [WARN] Correos no encontrados: {missing}")

        recur = FREQUENCY_TO_RECUR.get(t["frecuencia"], {"period": 1, "type": "month"})
        cf_values = build_custom_field_values(t, field_ids)

        try:
            task_id = client.create_task(
                list_id=list_id,
                name=task_name,
                assignee_ids=assignee_ids,
                start_ms=start_ms,
                recur=recur,
                private=True,
                custom_fields=cf_values,
            )

            client.add_watcher(task_id, admin_id)

            checklist_id = client.create_checklist(task_id, "CRITERIOS")
            for criterio in t["criterios"]:
                client.add_checklist_item(task_id, checklist_id, criterio)

            doc_content = build_doc_content(t, empresa)
            doc_id = client.create_doc(team_id, folder_id, task_name)
            client.create_doc_page(doc_id, task_name, doc_content)

            print(f"  [OK] Tarea creada (ID: {task_id})")
            created += 1

        except Exception as e:
            msg = f"ERROR en '{task_name}': {e}"
            print(f"  [ERROR] {msg}")
            errors.append(msg)

    print(f"\n{'='*50}")
    print(f"Resumen: {created}/{len(empresa_tasks)} tareas creadas.")
    if errors:
        print("Errores:")
        for err in errors:
            print(f"  - {err}")

def main():
    parser = argparse.ArgumentParser(description="Crear tareas de Control Interno en ClickUp")
    parser.add_argument("--empresa", required=True)
    parser.add_argument("--año", type=int, required=True)
    parser.add_argument("--excel", required=True)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    run(args.empresa, args.año, args.excel, args.dry_run)

if __name__ == "__main__":
    main()
