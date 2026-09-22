from unittest.mock import patch, MagicMock
import pytest

import limpiar_tareas


FILAS_CLASICAS = [
    {"empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE", "area": "Finanzas",
     "cod": 1, "nombre": "X", "sector": "", "frecuencia": "Mensual", "correos": [], "criterios": []},
    {"empresa": "NEOMARKET SA", "sucursal": "BOX MINGA GUAZU", "area": "Finanzas",
     "cod": 1, "nombre": "X", "sector": "", "frecuencia": "Mensual", "correos": [], "criterios": []},
    {"empresa": "DUCHEFF SA", "sucursal": "MATRIZ", "area": "Finanzas",
     "cod": 1, "nombre": "X", "sector": "", "frecuencia": "Mensual", "correos": [], "criterios": []},
    {"empresa": "TRENTINO SA", "sucursal": "CDE", "area": "Finanzas",
     "cod": 1, "nombre": "X", "sector": "", "frecuencia": "Mensual", "correos": [], "criterios": []},
]


def test_main_borra_solo_folder_de_la_empresa_indicada(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "NEOMARKET SA",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [
                {"id": "f_neo", "name": "NEOMARKET SA"},
                {"id": "f_apolo", "name": "APOLO IMPORT SA"},
            ]}
        return {"lists": [{"id": "l1", "name": "BOX SAN JOSE"}, {"id": "l2", "name": "BOX MINGA GUAZU"}]}

    mock_client._get.side_effect = fake_get

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client), \
         patch("limpiar_tareas.parse_excel", return_value=FILAS_CLASICAS):
        limpiar_tareas.main()

    assert mock_client.delete_list.call_count == 2
    mock_client.delete_list.assert_any_call("l1")
    mock_client.delete_list.assert_any_call("l2")
    out = capsys.readouterr().out
    assert "APOLO IMPORT SA" not in out


def test_main_con_sucursal_borra_solo_esa_lista(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "NEOMARKET SA", "--sucursal", "BOX SAN JOSE",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [{"id": "f_neo", "name": "NEOMARKET SA"}]}
        return {"lists": [{"id": "l1", "name": "BOX SAN JOSE"}, {"id": "l2", "name": "BOX MINGA GUAZU"}]}

    mock_client._get.side_effect = fake_get

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client), \
         patch("limpiar_tareas.parse_excel", return_value=FILAS_CLASICAS):
        limpiar_tareas.main()

    mock_client.delete_list.assert_called_once_with("l1")


def test_main_sin_folder_coincidente_no_borra_nada(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "EMPRESA INEXISTENTE",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client._get.return_value = {"folders": [{"id": "f_neo", "name": "NEOMARKET SA"}]}

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client), \
         patch("limpiar_tareas.parse_excel", return_value=FILAS_CLASICAS):
        limpiar_tareas.main()

    mock_client.delete_list.assert_not_called()
    out = capsys.readouterr().out
    assert "No se encontraron folders" in out


def test_main_con_multiples_empresas_borra_cada_una(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "DUCHEFF SA", "TRENTINO SA",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [
                {"id": "f_duch", "name": "DUCHEFF SA"},
                {"id": "f_tren", "name": "TRENTINO SA"},
                {"id": "f_apolo", "name": "APOLO IMPORT SA"},
            ]}
        if path == "/folder/f_duch/list":
            return {"lists": [{"id": "l_duch", "name": "MATRIZ"}]}
        if path == "/folder/f_tren/list":
            return {"lists": [{"id": "l_tren", "name": "CDE"}]}
        raise AssertionError(f"path inesperado: {path}")

    mock_client._get.side_effect = fake_get

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client), \
         patch("limpiar_tareas.parse_excel", return_value=FILAS_CLASICAS):
        limpiar_tareas.main()

    mock_client.delete_list.assert_any_call("l_duch")
    mock_client.delete_list.assert_any_call("l_tren")
    assert mock_client.delete_list.call_count == 2
    out = capsys.readouterr().out
    assert "APOLO IMPORT SA" not in out


def test_main_continua_tras_error_en_una_empresa(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "DUCHEFF SA", "TRENTINO SA",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [
                {"id": "f_duch", "name": "DUCHEFF SA"},
                {"id": "f_tren", "name": "TRENTINO SA"},
            ]}
        if path == "/folder/f_duch/list":
            raise RuntimeError("boom")
        if path == "/folder/f_tren/list":
            return {"lists": [{"id": "l_tren", "name": "CDE"}]}
        raise AssertionError(f"path inesperado: {path}")

    mock_client._get.side_effect = fake_get

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client), \
         patch("limpiar_tareas.parse_excel", return_value=FILAS_CLASICAS):
        with pytest.raises(SystemExit) as exc_info:
            limpiar_tareas.main()

    assert exc_info.value.code == 1
    mock_client.delete_list.assert_called_once_with("l_tren")
    out = capsys.readouterr().out
    assert "[ERROR] 'DUCHEFF SA'" in out


def _fila(empresa, sucursal, area=""):
    return {"empresa": empresa, "sucursal": sucursal, "area": area, "cod": 1,
            "nombre": "X", "sector": "", "frecuencia": "Mensual",
            "correos": [], "criterios": []}


def test_main_no_toca_las_listas_hermanas_del_folder_agrupado(monkeypatch):
    """Borrar BETANZOS SA no puede llevarse puestas a las otras empresas que
    comparten el folder PATRIMONIALES: delete_list borra en cascada todas sus
    tareas y no hay vuelta atras."""
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", ["limpiar_tareas.py", "--empresa", "BETANZOS SA"])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [{"id": "fp", "name": "PATRIMONIALES"}]}
        return {"lists": [{"id": "l_bet", "name": "BETANZOS SA"},
                          {"id": "l_cota", "name": "COTA SA"}]}

    mock_client._get.side_effect = fake_get
    filas = [_fila("BETANZOS SA", "MATRIZ", "PATRIMONIALES"),
             _fila("COTA SA", "MATRIZ", "PATRIMONIALES")]

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client), \
         patch("limpiar_tareas.parse_excel", return_value=filas):
        limpiar_tareas.main()

    mock_client.delete_list.assert_called_once_with("l_bet")
    mock_client.delete_folder.assert_not_called()
