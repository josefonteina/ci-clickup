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


def test_run_resolves_space_by_fixed_constant(monkeypatch):
    from unittest.mock import patch, MagicMock
    from renovar_tareas import CLICKUP_SPACE_NAME

    tarea = {
        "cod": 1, "nombre": "X", "empresa": "APOLO IMPORT SA", "sucursal": None,
        "sector": "", "correos": [], "criterios": [], "tipo": "", "area": "",
        "frecuencia": "Mensual", "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1}

    with patch("create_tasks.parse_excel", return_value=[tarea]), \
         patch("create_tasks.ClickUpClient", return_value=mock_client):
        create_tasks.run("APOLO IMPORT SA", 2026, "dummy.xlsx")

    mock_client.get_space_by_name.assert_called_once_with("team1", CLICKUP_SPACE_NAME)
