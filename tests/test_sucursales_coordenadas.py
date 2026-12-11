"""sucursales_coordenadas.json: ubicación en el mapa de cada (empresa, sucursal) del Excel.

El auditor se ubica en el mapa según la sucursal donde reporta la tarea, no por GPS.
"""
import json
from pathlib import Path

import pytest

from excel_parser import parse_excel

RAIZ = Path(__file__).resolve().parent.parent
EXCEL = RAIZ / "ci_clickup.xlsx"
COORDS = RAIZ / "sucursales_coordenadas.json"


def _cargar():
    return json.loads(COORDS.read_text(encoding="utf-8"))


def test_coordenadas_validas_y_en_paraguay():
    vistos = set()
    for r in _cargar():
        clave = (r["empresa"], r["sucursal"])
        assert clave not in vistos, f"Sucursal duplicada: {clave}"
        vistos.add(clave)
        # Caja de Paraguay: lat -19.3..-27.6, lng -54.2..-62.7
        assert -27.7 < r["lat"] < -19.2, clave
        assert -62.7 < r["lng"] < -54.2, clave


@pytest.mark.skipif(not EXCEL.exists(), reason="ci_clickup.xlsx no disponible")
def test_toda_sucursal_del_excel_tiene_coordenadas():
    """Si falla, se agregó (o renombró) una sucursal en el Excel sin cargar su ubicación
    en sucursales_coordenadas.json: el auditor que reporte ahí no aparecería en el mapa."""
    declaradas = {(r["empresa"], r["sucursal"]) for r in _cargar()}
    del_excel = {(f["empresa"], f["sucursal"]) for f in parse_excel(str(EXCEL))}
    assert not (del_excel - declaradas), f"Sin coordenadas: {sorted(del_excel - declaradas)}"
