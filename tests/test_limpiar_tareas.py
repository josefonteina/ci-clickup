from unittest.mock import patch, MagicMock

import limpiar_tareas


def _excel_dos_empresas():
    return [
        {"empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE", "sector": "SALA VENTA", "cod": 55, "nombre": "Arqueo"},
        {"empresa": "APOLO IMPORT SA", "sucursal": "CDE", "sector": "", "cod": 1, "nombre": "Conciliacion"},
    ]


def test_folders_for_empresa_without_sector_uses_empresa_prefix():
    with patch("limpiar_tareas.parse_excel", return_value=_excel_dos_empresas()):
        names = limpiar_tareas.folders_for_empresa("dummy.xlsx", "APOLO IMPORT SA")
    assert names == {"PANEL APOLO IMPORT SA - CDE"}


def test_folders_for_empresa_with_sector_excludes_other_empresa():
    with patch("limpiar_tareas.parse_excel", return_value=_excel_dos_empresas()):
        names = limpiar_tareas.folders_for_empresa("dummy.xlsx", "NEOMARKET SA")
    assert names == {"PANEL BOX SAN JOSE"}
    assert "PANEL APOLO IMPORT SA - CDE" not in names


def test_main_sin_sucursal_no_borra_folders_de_otra_empresa(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "NEOMARKET SA", "--excel", "dummy.xlsx",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [
                {"id": "f_neo", "name": "PANEL BOX SAN JOSE"},
                {"id": "f_apolo", "name": "PANEL APOLO IMPORT SA - CDE"},
            ]}
        return {"lists": [{"id": "l1", "name": "SALA VENTA"}]}

    mock_client._get.side_effect = fake_get

    with patch("limpiar_tareas.parse_excel", return_value=_excel_dos_empresas()), \
         patch("limpiar_tareas.ClickUpClient", return_value=mock_client):
        limpiar_tareas.main()

    mock_client.delete_list.assert_called_once_with("l1")
    out = capsys.readouterr().out
    assert "PANEL APOLO IMPORT SA - CDE" not in out
