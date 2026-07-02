from unittest.mock import patch

import create_tasks


def _tarea_bajo_demanda():
    return {
        "cod": 82, "nombre": "Revision especial", "tipo": "CAMPO", "area": "Finanzas",
        "frecuencia": "S/necesidad", "empresa": "APOLO IMPORT SA", "sucursal": "MATRIZ",
        "sector": "", "correos": ["auditor@apolo.com.py"], "criterios": ["Sobrante", "Faltante"],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }


def test_dry_run_s_necesidad_no_genera_periodos(capsys):
    with patch("create_tasks.parse_excel", return_value=[_tarea_bajo_demanda()]):
        create_tasks.dry_run("APOLO IMPORT SA", 2026, "dummy.xlsx")
    out = capsys.readouterr().out
    assert "S/necesidad — no genera periodos fijos." in out
    assert "Periodos a crear: 0" not in out
    assert "Total tareas a crear: 0" in out
