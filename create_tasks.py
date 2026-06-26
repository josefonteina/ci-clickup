import argparse
import asyncio
import calendar
import os
import sys
from datetime import datetime, timezone
from dotenv import load_dotenv

from excel_parser import parse_excel
from doc_builder import build_doc_content
from clickup_api import ClickUpClient
from set_recurring import apply_recurrence, capture_from_browser

load_dotenv()

CUSTOM_FIELDS_DEF = [
    ("TIPO DE TAREA",   "short_text"),
    ("AREA DE CONTROL", "short_text"),
    ("COD. TAREA",      "number"),
    ("FRECUENCIA",      "short_text"),
    ("EVIDENCIA",       "number"),
    ("COMENTARIOS",     "text"),
]

def calc_due_ms(año: int, mes: int, frecuencia: str) -> int:
    """Fecha de vencimiento del primer periodo."""
    if frecuencia == "Diario":
        due = datetime(año, mes, 1, 23, 59, 59, tzinfo=timezone.utc)
    elif frecuencia == "Semestral":
        due = datetime(año, 6, 30, 23, 59, 59, tzinfo=timezone.utc)
    else:  # Mensual
        last_day = calendar.monthrange(año, mes)[1]
        due = datetime(año, mes, last_day, 23, 59, 59, tzinfo=timezone.utc)
    return int(due.timestamp() * 1000)

def build_custom_field_values(task: dict, field_ids: dict) -> list:
    return [
        {"id": field_ids["TIPO DE TAREA"],   "value": task["tipo"]},
        {"id": field_ids["AREA DE CONTROL"], "value": task["area"]},
        {"id": field_ids["COD. TAREA"],      "value": task["cod"]},
        {"id": field_ids["FRECUENCIA"],      "value": task["frecuencia"]},
    ]

def run(empresa: str, año: int, excel_path: str,
        dry_run: bool = False, skip_recurrence: bool = False):
    tasks = parse_excel(excel_path)
    empresa_tasks = [t for t in tasks if t["empresa"] == empresa]
    if not empresa_tasks:
        print(f"No hay tareas para '{empresa}' en el Excel.")
        return

    print(f"\n{'[DRY RUN] ' if dry_run else ''}Empresa: {empresa} | Año: {año} | Tareas: {len(empresa_tasks)}\n")

    if dry_run:
        for t in empresa_tasks:
            print(f"  * Tarea {t['cod']}: {t['nombre']}")
            print(f"    Frecuencia: {t['frecuencia']} | Area: {t['area']}")
            print(f"    Responsables: {', '.join(t['correos'])}")
            print(f"    Criterios: {' / '.join(t['criterios'])}")
            print()
        return

    api_key     = os.environ["CLICKUP_API_KEY"]
    space_id    = os.environ["CLICKUP_SPACE_ID"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
    admin_email = os.environ["CLICKUP_ADMIN_EMAIL"]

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

    start_ms = int(datetime(año, 1, 1, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)

    created      = 0
    errors       = []
    recur_queue  = []   # (task_id, task_name, freq, año) para configurar recurrencia

    for t in empresa_tasks:
        task_name = f"Tarea {t['cod']}: {t['nombre']}"
        print(f"\nCreando '{task_name}'...")

        assignee_ids = [members[e] for e in t["correos"] if e in members]
        missing = [e for e in t["correos"] if e not in members]
        if missing:
            print(f"  [WARN] Correos no encontrados: {missing}")

        due_ms    = calc_due_ms(año, 1, t["frecuencia"])
        cf_values = build_custom_field_values(t, field_ids)

        try:
            description = build_doc_content(t, empresa)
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

            print(f"  [OK] Tarea creada (ID: {task_id})")
            created += 1
            recur_queue.append((task_id, task_name, t["frecuencia"], año))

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

    # --- Configurar recurrencia ------------------------------------
    if not recur_queue:
        return
    if skip_recurrence:
        print("\n[--skip-recurrence] Omitiendo configuracion de recurrencia.")
        print("Ejecuta 'python set_recurring.py' para configurarla manualmente.")
        return

    print(f"\n{'='*50}")
    print("CONFIGURANDO RECURRENCIA")
    print(f"{'='*50}")

    # Intento 1: API key (por si acaso el frontdoor la acepta)
    api_key_val = os.getenv("CLICKUP_API_KEY", "")
    if api_key_val:
        ok, fail, skipped = apply_recurrence(recur_queue, auth_token=api_key_val)
        if fail == 0:
            _print_recur_summary(ok, fail, skipped)
            return

    # Intento 2: Capturar JWT del navegador
    print("\nAbriendo navegador para capturar JWT del frontdoor...")
    auth_token, cookies = asyncio.run(capture_from_browser())

    if auth_token or cookies:
        if auth_token:
            print(f"Token capturado: {auth_token[:60]}...")
        ok, fail, skipped = apply_recurrence(recur_queue, auth_token=auth_token, cookies=cookies)
        if fail == 0:
            _print_recur_summary(ok, fail, skipped)
            return

        # Intento 3: solo cookies
        if cookies and auth_token:
            ok, fail, skipped = apply_recurrence(recur_queue, cookies=cookies)
            if fail == 0:
                _print_recur_summary(ok, fail, skipped)
                return

    # Fallback: input manual
    print("\n[WARN] No se pudo capturar el token automaticamente.")
    print("Para configurar recurrencia manualmente:")
    print("  python set_recurring.py")
    _print_recur_summary(0, len(recur_queue), 0, warning=True)


def _print_recur_summary(ok: int, fail: int, skipped: int, warning: bool = False):
    print(f"\nRecurrencia: {ok} OK  |  {fail} errores  |  {skipped} sin soporte")
    if warning:
        print("  Recurrencia pendiente. Ejecuta 'python set_recurring.py' para completarla.")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Crear tareas de Control Interno en ClickUp")
    parser.add_argument("--empresa",          required=True)
    parser.add_argument("--año",              type=int, required=True)
    parser.add_argument("--excel",            required=True)
    parser.add_argument("--dry-run",          action="store_true")
    parser.add_argument("--skip-recurrence",  action="store_true",
                        help="Omitir la configuracion de recurrencia al final")
    args = parser.parse_args()
    run(args.empresa, args.año, args.excel, args.dry_run, args.skip_recurrence)

if __name__ == "__main__":
    main()
