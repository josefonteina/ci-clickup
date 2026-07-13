# -*- coding: utf-8 -*-
"""
Genera el checklist de a quién compartir cada List (sucursal) de ClickUp,
para la limpieza manual de permisos: sacar el acceso a nivel de Folder que
hoy tienen todos los auditores guest, y compartir cada List individualmente
solo con su responsable vigente según el Excel.

No toca ClickUp — es de solo lectura sobre el Excel.

Uso:
  python checklist_permisos.py --excel ci_clickup.xlsx
  python checklist_permisos.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
"""

import argparse
import sys

from excel_parser import parse_excel


def build_checklist(tasks: list, empresa: str = None) -> dict:
    """Agrupa por (empresa, sucursal) -> lista ordenada de correos únicos."""
    if empresa:
        tasks = [t for t in tasks if t["empresa"] == empresa]

    grouped = {}
    for t in tasks:
        if not t.get("sucursal"):
            continue
        key = (t["empresa"], t["sucursal"])
        grouped.setdefault(key, set()).update(t.get("correos", []))

    return {key: sorted(correos) for key, correos in sorted(grouped.items())}


def print_checklist(checklist: dict) -> None:
    print("\nChecklist de permisos por List (sucursal):\n")
    for (empresa, sucursal), correos in checklist.items():
        correos_str = ", ".join(correos) if correos else "(sin responsable en el Excel)"
        print(f"  [{empresa}] List '{sucursal}' -> compartir solo con: {correos_str}")
    print(f"\nTotal: {len(checklist)} sucursales.")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(
        description="Genera el checklist de a quién compartir cada List (sucursal) de ClickUp"
    )
    parser.add_argument("--excel", required=True)
    parser.add_argument("--empresa", default=None)
    args = parser.parse_args()

    tasks = parse_excel(args.excel)
    checklist = build_checklist(tasks, empresa=args.empresa)
    print_checklist(checklist)


if __name__ == "__main__":
    main()
