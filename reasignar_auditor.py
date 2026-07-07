# -*- coding: utf-8 -*-
"""
Reasigna el auditor responsable de las tareas abiertas de una o varias
sucursales, para cuando los auditores rotan de tienda.

No toca: tareas cerradas (historial), tareas contenedoras (nunca tienen
assignee), watchers, ni ci_clickup.xlsx — la fuente de verdad para futuras
renovaciones se sigue editando a mano.

Uso:
  python reasignar_auditor.py --swaps swaps.xlsx --dry-run
  python reasignar_auditor.py --swaps swaps.xlsx

El archivo de swaps es un Excel con columnas:
  EMPRESA, SUCURSAL, CORREO_ANTERIOR, CORREO_NUEVO
"""

import argparse
import os
import sys
import pandas as pd
from dotenv import load_dotenv

from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()

SWAP_COLUMNS = ["EMPRESA", "SUCURSAL", "CORREO_ANTERIOR", "CORREO_NUEVO"]


def parse_swaps(path: str) -> list[dict]:
    df = pd.read_excel(path, header=0, engine="openpyxl")
    missing_cols = [c for c in SWAP_COLUMNS if c not in df.columns]
    if missing_cols:
        raise ValueError(f"Faltan columnas en el archivo de swaps: {missing_cols}")

    swaps = []
    for _, row in df.iterrows():
        swaps.append({
            "empresa": str(row["EMPRESA"]).strip(),
            "sucursal": str(row["SUCURSAL"]).strip(),
            "correo_anterior": str(row["CORREO_ANTERIOR"]).strip(),
            "correo_nuevo": str(row["CORREO_NUEVO"]).strip(),
        })
    return swaps
